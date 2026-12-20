import { Db, dbOrPool } from "./db";

/** Every automated or human action that changes business state is recorded here. */
export async function audit(actor: string, action: string, subject?: { type: string; id: string | number }, detail: object = {}, c?: Db) {
  await dbOrPool(c).query(
    "INSERT INTO audit_log (actor, action, subject_type, subject_id, detail) VALUES ($1,$2,$3,$4,$5)",
    [actor, action, subject?.type ?? null, subject ? String(subject.id) : null, JSON.stringify(detail)],
  );
}

export async function alert(severity: "info" | "warning" | "critical", kind: string, message: string, detail: object = {}, c?: Db) {
  const db = dbOrPool(c);
  await db.query("INSERT INTO alerts (severity, kind, message, detail) VALUES ($1,$2,$3,$4)", [severity, kind, message, JSON.stringify(detail)]);
  if (severity === "critical") {
    const owner = process.env.OWNER_EMAIL ?? "owner@northvale.example";
    await db.query(
      "INSERT INTO outbox (channel, recipient, template, data) VALUES ('email',$1,'owner_alert',$2), ('push',$1,'owner_alert',$2)",
      [owner, JSON.stringify({ kind, message, detail })],
    );
  }
}

export async function orderEvent(orderId: string, kind: string, message: string, internal = false, c?: Db) {
  await dbOrPool(c).query("INSERT INTO order_events (order_id, kind, message, internal) VALUES ($1,$2,$3,$4)", [orderId, kind, message, internal]);
}

export async function enqueue(channel: "email" | "push", recipient: string, template: string, data: object, dedupeKey?: string, c?: Db) {
  await dbOrPool(c).query(
    "INSERT INTO outbox (channel, recipient, template, data, dedupe_key) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (dedupe_key) DO NOTHING",
    [channel, recipient, template, JSON.stringify(data), dedupeKey ?? null],
  );
}
