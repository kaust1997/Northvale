"use server";
import QRCode from "qrcode";
import { redirect } from "next/navigation";
import { hashPassword, rateLimited, recordAttempt, verifyTotp, createSession } from "@/lib/auth";
import { activateOwner, newTotpSecret, ownerIsSetUp, pendingSecret, savePending, setupTokenValid } from "@/lib/owner";
import { audit } from "@/lib/audit";
import { brand } from "@/lib/brand";

export type SetupState = { step: 1 | 2; error?: string; qr?: string; secret?: string };

export async function setupStep1(_: SetupState, f: FormData): Promise<SetupState> {
  if (await ownerIsSetUp()) return { step: 1, error: "The owner account is already set up." };
  if (await rateLimited("setup")) return { step: 1, error: "Too many attempts. Wait 15 minutes." };
  const ok = setupTokenValid(String(f.get("token") ?? ""));
  await recordAttempt("setup", ok);
  if (!ok) return { step: 1, error: "That setup code is not correct. Copy SETUP_TOKEN from your Render service's Environment page." };
  const pw = String(f.get("password") ?? "");
  if (pw.length < 12) return { step: 1, error: "Use a password of at least 12 characters." };
  if (pw !== String(f.get("confirm") ?? "")) return { step: 1, error: "The two passwords don't match." };
  const secret = newTotpSecret();
  await savePending(hashPassword(pw), secret);
  const uri = `otpauth://totp/${encodeURIComponent(brand.name)}:owner?secret=${secret}&issuer=${encodeURIComponent(brand.name)}`;
  return { step: 2, qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }), secret };
}

export async function setupStep2(prev: SetupState, f: FormData): Promise<SetupState> {
  if (await ownerIsSetUp()) redirect("/admin/login");
  if (await rateLimited("setup")) return { ...prev, error: "Too many attempts. Wait 15 minutes." };
  const secret = await pendingSecret();
  if (!secret) return { step: 1, error: "Setup timed out. Please start again." };
  const ok = verifyTotp(secret, String(f.get("code") ?? ""));
  await recordAttempt("setup", ok);
  if (!ok) return { ...prev, error: "That code didn't match. Check the time on your phone and try the newest code." };
  await activateOwner();
  await audit("owner", "owner.setup_completed");
  await createSession({ admin: true });
  redirect("/admin");
}
