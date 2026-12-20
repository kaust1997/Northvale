/**
 * Owner credentials. Either from environment variables (ADMIN_PASSWORD_HASH + ADMIN_TOTP_SECRET) or
 * created once through /admin/setup and stored in the database (TOTP secret encrypted with APP_SECRET).
 */
import crypto from "node:crypto";
import { one, q } from "./db";

const key = () => {
  const s = process.env.APP_SECRET;
  if (!s || s.length < 16) throw new Error("APP_SECRET is not set (Render generates it automatically)");
  return crypto.createHash("sha256").update(s).digest();
};

export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1:${iv.toString("hex")}:${c.getAuthTag().toString("hex")}:${data.toString("hex")}`;
}

export function decrypt(enc: string): string {
  const [v, iv, tag, data] = enc.split(":");
  if (v !== "v1") throw new Error("unknown format");
  const d = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "hex"));
  d.setAuthTag(Buffer.from(tag, "hex"));
  return Buffer.concat([d.update(Buffer.from(data, "hex")), d.final()]).toString("utf8");
}

export async function ownerCredentials(): Promise<{ passwordHash: string; totpSecret: string } | null> {
  if (process.env.ADMIN_PASSWORD_HASH && process.env.ADMIN_TOTP_SECRET)
    return { passwordHash: process.env.ADMIN_PASSWORD_HASH, totpSecret: process.env.ADMIN_TOTP_SECRET };
  const row = await one<{ password_hash: string; totp_secret: string }>("SELECT password_hash, totp_secret FROM owner_credentials WHERE id=1 AND active");
  return row ? { passwordHash: row.password_hash, totpSecret: decrypt(row.totp_secret) } : null;
}

export const ownerIsSetUp = async () => !!(await ownerCredentials());

export function newTotpSecret(): string {
  const alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  return Array.from(crypto.randomBytes(20), (b) => alpha[b % 32]).join("");
}

/** Constant-time comparison of the one-time setup code. */
export function setupTokenValid(given: string): boolean {
  const expected = process.env.SETUP_TOKEN ?? "";
  if (expected.length < 16) return false;
  const a = crypto.createHash("sha256").update(given.trim()).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export async function savePending(passwordHash: string, secret: string) {
  await q(`INSERT INTO owner_credentials (id, password_hash, totp_secret, active) VALUES (1,$1,$2,false)
           ON CONFLICT (id) DO UPDATE SET password_hash=$1, totp_secret=$2, created_at=now() WHERE NOT owner_credentials.active`, [passwordHash, encrypt(secret)]);
}

export async function pendingSecret(): Promise<string | null> {
  const row = await one<{ totp_secret: string }>("SELECT totp_secret FROM owner_credentials WHERE id=1 AND NOT active AND created_at > now() - interval '30 minutes'");
  return row ? decrypt(row.totp_secret) : null;
}

export const activateOwner = () => q("UPDATE owner_credentials SET active=true WHERE id=1 AND NOT active");
