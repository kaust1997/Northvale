/** Generates owner credentials: prints env lines for ADMIN_PASSWORD_HASH and ADMIN_TOTP_SECRET plus an authenticator URL. */
import crypto from "node:crypto";
import { hashPassword } from "../src/lib/auth";
const pw = process.argv[2];
if (!pw || pw.length < 12) { console.error("Usage: npm run admin:mfa -- '<password of 12+ characters>'"); process.exit(1); }
const alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const secret = Array.from(crypto.randomBytes(20), (b) => alpha[b % 32]).join("");
console.log(`ADMIN_PASSWORD_HASH='${hashPassword(pw)}'`);
console.log(`ADMIN_TOTP_SECRET='${secret}'`);
console.log(`\nAdd this to your authenticator app (or paste the secret manually):\notpauth://totp/Northvale:owner?secret=${secret}&issuer=Northvale`);
