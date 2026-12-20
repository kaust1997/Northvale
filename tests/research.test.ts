import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { resetDb, q, one, pool } from "./helpers";
import { runResearch, listCandidate, reviewCatalogue } from "../src/lib/research/agent";
import { screen } from "../src/lib/research/compliance";
import { grounded, templateListing } from "../src/lib/research/merchandising";
import { scoreCandidate } from "../src/lib/research/scoring";
import { defaultPolicy } from "../src/lib/engine/pricing";
import { placeOrder, fulfilOrder } from "../src/lib/engine/orders";
import { getSettings, setSetting } from "../src/lib/controls";

before(async () => { delete process.env.ANTHROPIC_API_KEY; await resetDb(); });
after(() => pool().end());

test("compliance screen blocks IP, children's, health, battery and weapon products", () => {
  for (const t of ["Disney Frozen storage bin", "Baby teether toy", "Posture corrector for pain relief", "Rechargeable lithium hand warmer", "Folding pocket knife", "Tactical folding knife", "Detox tea"])
    assert.equal(screen(t).blocked, true, t);
  assert.equal(screen("Stackable pantry bins, set of 4").blocked, false);
  assert.deepEqual(screen("Best spatula ever").flags, ["superlative_claim"]);
});

test("generated copy with invented numbers or claims is rejected", () => {
  const facts = { Pieces: "6", Material: "Silicone" };
  assert.equal(grounded("A 6 piece silicone set.", facts, "Utensil set").ok, true);
  assert.equal(grounded("A 6 piece set, heat safe to 260 °C.", facts, "Utensil set").ok, false);
  assert.equal(grounded("A 6 piece set that is BPA-free.", facts, "Utensil set").ok, false);
  assert.ok(templateListing("Hot Sale 2026 Utensil Set", facts).title.startsWith("Utensil Set"));
});

test("scoring prefers rising demand, good margin, fast shipping over saturated slow items", () => {
  const base = { supplierCode: "maple", supplierProductId: "x", title: "t", categorySlug: "kitchen", keyword: "k", stockQty: 100, images: [], facts: {} };
  const good = scoreCandidate({ ...base, costCents: 700, shippingCents: 450, shipDaysMin: 2, shipDaysMax: 5, signals: { trend: [40, 45, 50, 55, 60, 65], listedCount: 300, rating: 4.6, reviewCount: 300, competitorPriceCents: 2999, sources: [] } }, defaultPolicy);
  const bad = scoreCandidate({ ...base, costCents: 300, shippingCents: 450, shipDaysMin: 15, shipDaysMax: 25, signals: { trend: [70, 60, 50, 40, 30, 20], listedCount: 9000, rating: 3.6, reviewCount: 100, competitorPriceCents: 999, sources: [] } }, defaultPolicy);
  assert.ok(good.total > bad.total + 20, `${good.total} vs ${bad.total}`);
});

test("research run: rejects risky items, auto-lists only within limits, asks approval otherwise", async () => {
  const r = await runResearch();
  assert.ok(r.found >= 14, `found ${r.found}`);
  const status = async (id: string) => (await one<{ status: string; decision_reason: string }>("SELECT status, decision_reason FROM product_candidates WHERE supplier_product_id=$1", [id]))!;
  assert.equal((await status("SM-007")).status, "rejected"); // Disney
  assert.equal((await status("SM-004")).status, "rejected"); // battery
  assert.equal((await status("SM-011")).status, "rejected"); // plug-in electrical
  assert.equal((await status("SM-015")).status, "rejected"); // detox tea
  assert.equal((await status("SM-014")).status, "rejected"); // slow, falling, low rating
  const listed = await q("SELECT 1 FROM product_candidates WHERE status='listed'");
  assert.ok(listed.length >= 1 && listed.length <= 3, `auto-listed ${listed.length}`);
  assert.ok((await q("SELECT 1 FROM approvals WHERE kind='new_product' AND status='pending'")).length >= 1);
  // Rerunning does not duplicate products or approvals.
  const approvals = (await q("SELECT 1 FROM approvals WHERE kind='new_product'")).length;
  await runResearch();
  assert.equal((await q("SELECT 1 FROM approvals WHERE kind='new_product'")).length, approvals);
  assert.equal((await q("SELECT 1 FROM products WHERE source_candidate_id IS NOT NULL")).length, (await q("SELECT 1 FROM product_candidates WHERE status='listed'")).length);
});

test("auto-listed product is sellable and fulfils through the supplier", async () => {
  const p = await one<{ vid: number }>("SELECT v.id AS vid FROM products p JOIN variants v ON v.product_id=p.id WHERE p.source_candidate_id IS NOT NULL LIMIT 1");
  const o = await placeOrder({ checkoutKey: crypto.randomUUID(), email: "r@example.com", address: { name: "A B", line1: "1 Main St", city: "Calgary", province: "AB", postal: "T2P 1J9" }, lines: [{ variantId: p!.vid, qty: 1 }] });
  assert.equal(o.status, "paid");
  assert.equal(await fulfilOrder(o.orderId), "supplier_confirmed");
});

test("unapproved supplier never auto-lists; owner approval lists it", async () => {
  const s = await getSettings();
  await setSetting("research", { ...s.research, maxAutoListPerDay: 100 }, "owner");
  await q("UPDATE suppliers SET approved=false WHERE code='harbour'");
  await q("UPDATE product_candidates SET status='new' WHERE supplier_code='harbour' AND status <> 'listed'");
  await runResearch();
  const h = await q<{ status: string }>("SELECT status FROM product_candidates WHERE supplier_code='harbour' AND status IN ('approved','listed') AND updated_at > now() - interval '1 minute' AND decision_reason LIKE '%auto-listing rules passed%'");
  assert.equal(h.length, 0);
  const pending = await one<{ subject_id: string }>("SELECT a.subject_id FROM approvals a JOIN product_candidates c ON c.id::text=a.subject_id WHERE a.kind='new_product' AND a.status='pending' LIMIT 1");
  const pid = await listCandidate(pending!.subject_id, "owner");
  assert.ok(pid > 0);
});

test("catalogue review pauses products with safety complaints", async () => {
  const p = await one<{ id: number; vid: number }>("SELECT p.id, v.id AS vid FROM products p JOIN variants v ON v.product_id=p.id WHERE p.source_candidate_id IS NOT NULL AND p.status='active' LIMIT 1");
  const o = await one<{ order_id: string }>("SELECT order_id FROM order_items WHERE variant_id=$1 LIMIT 1", [p!.vid]);
  await q("INSERT INTO tickets (email, order_id, subject, category) VALUES ('r@example.com',$1,'It overheated','safety')", [o!.order_id]);
  await q("UPDATE products SET is_sample=false WHERE id=$1", [p!.id]);
  await reviewCatalogue();
  assert.equal((await one<{ status: string }>("SELECT status FROM products WHERE id=$1", [p!.id]))!.status, "paused");
  assert.ok(await one("SELECT 1 FROM alerts WHERE kind='product_safety'"));
});

test("ordinary kitchen products are not false positives", () => {
  for (const t of ["Food-grade silicone utensil set", "Two-stage manual knife sharpener", "Glass food storage containers"]) assert.equal(screen(t).blocked, false, t);
});

test("dashboard research requests are queued once and run by the worker", async () => {
  const { queueResearch, processResearchQueue } = await import("../src/lib/research/agent");
  assert.equal(await queueResearch("owner"), true);
  assert.equal(await queueResearch("owner"), false); // no duplicates while one is waiting
  const r = await processResearchQueue();
  assert.ok(r && r.found > 0);
  const last = await one<{ status: string; finished_at: Date | null }>("SELECT status, finished_at FROM research_runs ORDER BY queued_at DESC LIMIT 1");
  assert.equal(last!.status, "done");
  assert.ok(last!.finished_at);
  assert.equal(await processResearchQueue(), null);
});

test("owner-approved products are listed by the worker, survive re-runs, and failures return to the queue with a reason", async () => {
  const { listApprovedCandidates } = await import("../src/lib/research/agent");
  const a = await one<{ id: string; subject_id: string }>("SELECT a.id, a.subject_id FROM approvals a WHERE a.kind='new_product' AND a.status='pending' LIMIT 1");
  assert.ok(a, "need a pending approval");
  // What the Approve button does: mark decided, hand listing to the worker.
  await q("UPDATE approvals SET status='approved', decided_by='owner', decided_at=now() WHERE id=$1", [a!.id]);
  await q("UPDATE product_candidates SET status='approved' WHERE id=$1", [a!.subject_id]);
  await runResearch(); // a research run before the worker gets to it must not undo the decision
  assert.equal((await one<{ status: string }>("SELECT status FROM product_candidates WHERE id=$1", [a!.subject_id]))!.status, "approved");
  assert.equal((await one<{ n: number }>("SELECT count(*)::int AS n FROM approvals WHERE subject_id=$1 AND status='pending'", [a!.subject_id]))!.n, 0);
  const res = await listApprovedCandidates();
  assert.ok(res.some((r) => r.id === a!.subject_id && r.ok));
  assert.equal((await one<{ status: string }>("SELECT status FROM product_candidates WHERE id=$1", [a!.subject_id]))!.status, "listed");
  await runResearch();
  assert.equal((await one<{ status: string }>("SELECT status FROM product_candidates WHERE id=$1", [a!.subject_id]))!.status, "listed");

  // Failure: supplier missing. Goes back to the owner's queue with the reason, plus an alert.
  const b = await one<{ id: string }>("SELECT id FROM product_candidates WHERE status IN ('awaiting_approval','rejected') LIMIT 1");
  await q("UPDATE approvals SET status='approved' WHERE subject_id=$1 AND status='pending'", [b!.id]);
  await q("UPDATE product_candidates SET status='approved', supplier_code='gone' WHERE id=$1", [b!.id]);
  const fail = await listApprovedCandidates();
  assert.ok(fail.some((r) => r.id === b!.id && !r.ok));
  const back = await one<{ status: string; decision_reason: string }>("SELECT status, decision_reason FROM product_candidates WHERE id=$1", [b!.id]);
  assert.equal(back!.status, "awaiting_approval");
  assert.match(back!.decision_reason, /Listing failed: Supplier gone is not set up/);
  assert.ok(await one("SELECT 1 FROM approvals WHERE subject_id=$1 AND status='pending'", [b!.id]));
  assert.ok(await one("SELECT 1 FROM alerts WHERE kind='listing_failed'"));
});
