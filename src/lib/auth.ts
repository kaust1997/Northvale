import crypto from "node:crypto";
import { one, q } from "./db";

const SESSION_COOKIE = "nv_session";
const SESSION_DAYS = 14;
const ADMIN_HOURS = 8;

export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  // ":" separator: "$" would be mangled by .env variable expansion.
  return `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
}

export function verifyPassword(pw: string, stored: string): boolean {
  const [alg, saltHex, hashHex] = stored.split(/[:$]/);
  if (!saltHex || !hashHex) return false;
  if (alg !== "scrypt") return false;
  const hash = crypto.scryptSync(pw, Buffer.from(saltHex, "hex"), 64, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(hash, Buffer.from(hashHex, "hex"));
}

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

/** Too many failed attempts in 15 minutes locks the key out. */
export async function rateLimited(key: string): Promise<boolean> {
  const r = await one<{ n: number }>("SELECT count(*)::int AS n FROM login_attempts WHERE key=$1 AND NOT ok AND at > now() - interval '15 minutes'", [key]);
  return (r?.n ?? 0) >= 5;
}
export const recordAttempt = (key: string, ok: boolean) => q("INSERT INTO login_attempts (key, ok) VALUES ($1,$2)", [key, ok]);

async function jar() { return (await import("next/headers")).cookies(); }

export async function createSession(opts: { customerId?: string; admin?: boolean }) {
  const token = crypto.randomBytes(32).toString("base64url");
  const hours = opts.admin ? ADMIN_HOURS : SESSION_DAYS * 24;
  await q("INSERT INTO sessions (token_hash, customer_id, is_admin, expires_at) VALUES ($1,$2,$3, now() + ($4 || ' hours')::interval)", [
    sha(token), opts.customerId ?? null, !!opts.admin, String(hours),
  ]);
  (await jar()).set(opts.admin ? `${SESSION_COOKIE}_admin` : SESSION_COOKIE, token, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: hours * 3600,
  });
}

export async function currentCustomer() {
  const t = (await jar()).get(SESSION_COOKIE)?.value;
  if (!t) return null;
  return one<{ id: string; email: string; name: string; marketing_consent: boolean }>(
    "SELECT c.id, c.email, c.name, c.marketing_consent FROM sessions s JOIN customers c ON c.id=s.customer_id WHERE s.token_hash=$1 AND s.expires_at > now()",
    [sha(t)],
  );
}

export async function isAdmin(): Promise<boolean> {
  const t = (await jar()).get(`${SESSION_COOKIE}_admin`)?.value;
  if (!t) return false;
  return !!(await one("SELECT 1 FROM sessions WHERE token_hash=$1 AND is_admin AND expires_at > now()", [sha(t)]));
}

export async function logout() {
  const j = await jar();
  for (const name of [SESSION_COOKIE, `${SESSION_COOKIE}_admin`]) {
    const t = j.get(name)?.value;
    if (t) await q("DELETE FROM sessions WHERE token_hash=$1", [sha(t)]);
    j.delete(name);
  }
}

// ---- TOTP (RFC 6238) for owner MFA ----
function base32Decode(s: string): Buffer {
  const alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of s.replace(/=+$/, "").toUpperCase()) {
    const v = alpha.indexOf(ch);
    if (v < 0) continue;
    bits += v.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

export function totp(secretB32: string, at = Date.now(), step = 30): string {
  const counter = Math.floor(at / 1000 / step);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", base32Decode(secretB32)).update(buf).digest();
  const o = h[h.length - 1] & 0xf;
  const code = (h.readUInt32BE(o) & 0x7fffffff) % 1_000_000;
  return code.toString().padStart(6, "0");
}

export function verifyTotp(secretB32: string, code: string): boolean {
  const now = Date.now();
  return [-30_000, 0, 30_000].some((d) => totp(secretB32, now + d) === code.trim());
}
