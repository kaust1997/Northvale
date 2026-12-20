import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { resetDb, one, pool } from "./helpers";
process.env.APP_SECRET = "unit-test-app-secret-0123456789";
process.env.SETUP_TOKEN = "unit-test-setup-token-0123456789";
delete process.env.ADMIN_PASSWORD_HASH; delete process.env.ADMIN_TOTP_SECRET;
import { encrypt, decrypt, savePending, activateOwner, ownerCredentials, setupTokenValid, newTotpSecret } from "../src/lib/owner";

before(resetDb);
after(() => pool().end());

test("TOTP secret is encrypted at rest and decrypts", () => {
  const e = encrypt("ABCDEF234567");
  assert.ok(!e.includes("ABCDEF234567"));
  assert.equal(decrypt(e), "ABCDEF234567");
});

test("setup code must match exactly", () => {
  assert.equal(setupTokenValid("unit-test-setup-token-0123456789"), true);
  assert.equal(setupTokenValid("unit-test-setup-token-012345678"), false);
  assert.equal(setupTokenValid(""), false);
});

test("owner is not set up until the authenticator code is confirmed, and can't be replaced afterwards", async () => {
  await savePending("scrypt:aa:bb", newTotpSecret());
  assert.equal(await ownerCredentials(), null);
  await activateOwner();
  const c = await ownerCredentials();
  assert.equal(c!.passwordHash, "scrypt:aa:bb");
  await savePending("scrypt:attacker:hash", newTotpSecret());
  assert.equal((await one<{ password_hash: string }>("SELECT password_hash FROM owner_credentials"))!.password_hash, "scrypt:aa:bb");
});
