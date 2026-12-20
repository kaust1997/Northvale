import { q } from "./db";
import { brand } from "./brand";

/**
 * Sends queued email/push messages. In test mode (no EMAIL_PROVIDER_KEY) messages are marked "simulated"
 * and are visible in the owner dashboard instead of being sent.
 */
export async function flushOutbox(limit = 50) {
  const rows = await q<{ id: string; channel: string; recipient: string; template: string; data: object }>(
    "SELECT * FROM outbox WHERE status='queued' AND attempts < 5 ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED", [limit]);
  for (const m of rows) {
    if (!process.env.EMAIL_PROVIDER_KEY) {
      await q("UPDATE outbox SET status='simulated', sent_at=now(), attempts=attempts+1 WHERE id=$1", [m.id]);
      continue;
    }
    // Phase 6: real delivery through a transactional email provider (e.g. Postmark/Resend) from `${brand.supportEmail}`.
    void brand;
    await q("UPDATE outbox SET attempts=attempts+1 WHERE id=$1", [m.id]);
  }
  return rows.length;
}
