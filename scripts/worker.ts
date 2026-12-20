/**
 * Background worker: keeps the business running when the owner and dashboard are offline.
 * Run with `npm run worker` (or as a separate service / cron in production).
 */
import { q, pool } from "../src/lib/db";
import { alert } from "../src/lib/audit";
import { fulfilOrder, trackShipments, followUps } from "../src/lib/engine/orders";
import { syncInventory } from "../src/lib/engine/inventory";
import { flushOutbox } from "../src/lib/outbox";
import { queueResearch, processResearchQueue, reviewCatalogue, listApprovedCandidates } from "../src/lib/research/agent";

const every = (ms: number, name: string, fn: () => Promise<unknown>) => {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try { await fn(); } catch (e) {
      console.error(`[${name}]`, e);
      await alert("critical", "system_failure", `Background job "${name}" failed: ${(e as Error).message}`).catch(() => {});
    } finally { running = false; }
  };
  run();
  return setInterval(run, ms);
};

export async function tick() {
  const paid = await q<{ id: string }>("SELECT id FROM orders WHERE status='paid' ORDER BY created_at LIMIT 25");
  for (const o of paid) await fulfilOrder(o.id);
}

if (process.argv[1]?.endsWith("worker.ts")) {
  console.log("Northvale worker started");
  every(10_000, "fulfilment", tick);
  every(15_000, "tracking", async () => { await trackShipments(); await followUps(); });
  every(60_000, "inventory", syncInventory);
  every(5_000, "outbox", flushOutbox);
  every(15_000, "research-queue", processResearchQueue);
  every(10_000, "approved-listings", listApprovedCandidates);
  every(6 * 3600_000, "research-schedule", () => queueResearch("schedule"));
  every(24 * 3600_000, "catalogue-review", reviewCatalogue);
  process.on("SIGTERM", async () => { await pool().end(); process.exit(0); });
}
