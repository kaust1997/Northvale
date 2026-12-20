/**
 * Product research agent.
 *  1. Gathers candidates from supplier catalogues for each category's research keywords (+ demand signals).
 *  2. Screens them with deterministic compliance rules (IP, children's products, health claims, batteries...).
 *  3. Scores them deterministically (demand, trend, margin, competition, shipping, quality, supplier, returns).
 *  4. Optional AI risk review (Claude) for anything that might be listed.
 *  5. Auto-lists only inside approved categories + approved suppliers + score/risk/daily limits; everything
 *     else that looks good becomes an approval request for the owner.
 * It also reviews live products and recommends discontinuing weak or risky ones.
 */
import { z } from "zod";
import { one, q } from "../db";
import { audit, alert } from "../audit";
import { getSettings } from "../controls";
import { activeSources, googleTrends, internalSignals } from "./sources";
import { cjToken } from "../adapters/suppliers/cj";
import { screen } from "./compliance";
import { scoreCandidate } from "./scoring";
import { llmAvailable, llmJson } from "../llm";
import { writeListing } from "./merchandising";
import { RawCandidate } from "./types";

const RiskSchema = z.object({
  risk: z.enum(["low", "medium", "high"]),
  concerns: z.array(z.string()).describe("Specific IP, safety, regulatory, quality or misleading-claim concerns; empty if none"),
  fitsCategory: z.boolean().describe("Does the product genuinely belong in the given store category?"),
});

const RISK_SYSTEM = `You review products for a small Canadian online home-goods store that puts customer trust first.
Flag anything that could be counterfeit or infringe a trademark or design, is regulated in Canada (children's products, cosmetics, natural health products, electrical items needing CSA/ULC certification, items with batteries), could be unsafe, or tends to generate complaints because photos or titles overstate it.
Be concise and specific. If you are not sure, say medium.`;

/** Queue a research run for the background worker (a live run takes minutes; the dashboard must not wait). */
export async function queueResearch(requestedBy: string): Promise<boolean> {
  const busy = await one("SELECT 1 FROM research_runs WHERE status IN ('queued','running')");
  if (busy) return false;
  await q("INSERT INTO research_runs (status, requested_by, started_at) VALUES ('queued',$1,NULL)", [requestedBy]);
  await audit(requestedBy, "research.queued");
  return true;
}

/** Worker: pick up a queued run, if any, and execute it. */
export async function processResearchQueue() {
  await q("UPDATE research_runs SET status='failed', error='Stopped responding (worker restarted?)', finished_at=now() WHERE status='running' AND started_at < now() - interval '45 minutes'");
  const run = await one<{ id: string }>(`UPDATE research_runs SET status='running', started_at=now() WHERE id = (
      SELECT id FROM research_runs WHERE status='queued' ORDER BY queued_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id`);
  if (!run) return null;
  console.log(`[research] run ${run.id} started`);
  try {
    const r = await runResearch({ runId: run.id });
    console.log(`[research] run ${run.id} finished: ${r.found} found, ${r.recommended} recommended, ${r.autoListed} auto-listed, ${r.rejected} rejected`);
    for (const n of r.notes) console.log(`[research]   note: ${n}`);
    return r;
  } catch (e) {
    console.error(`[research] run ${run.id} FAILED:`, e);
    await q("UPDATE research_runs SET status='failed', error=$2, finished_at=now() WHERE id=$1", [run.id, (e as Error).message]);
    await alert("warning", "research_failed", `Product research failed: ${(e as Error).message}`);
    return null;
  }
}

export async function runResearch(opts: { categories?: string[]; runId?: string } = {}) {
  const s = await getSettings();
  const run = opts.runId ?? (await one<{ id: string }>("INSERT INTO research_runs (sources, status, started_at) VALUES ($1,'running',now()) RETURNING id", [[]]))!.id;
  const sources = activeSources(s.research.liveData);
  const notes: string[] = [];
  const skips = new Map<string, number>();
  const skip = (reason: string) => skips.set(reason, (skips.get(reason) ?? 0) + 1);
  if (!sources.length) notes.push("No live product data source is configured (set CJ_API_KEY on northvale-worker).");
  if (s.research.liveData && !googleTrends.available()) notes.push("Google Trends API not configured; demand uses supplier listing counts only.");
  if (s.research.liveData && sources.some((x) => x.name === "cjdropshipping")) {
    try { await cjToken(); notes.push("Signed in to CJdropshipping."); }
    catch (e) {
      const msg = `CJdropshipping sign-in failed: ${(e as Error).message}. Check CJ_API_KEY on northvale-worker.`;
      await q("UPDATE research_runs SET status='failed', error=$2, finished_at=now(), notes=$3 WHERE id=$1", [run, msg, JSON.stringify(notes)]);
      throw new Error(msg);
    }
  }

  const cats = await q<{ slug: string; approved_for_auto_listing: boolean; research_keywords: string[] }>(
    "SELECT slug, approved_for_auto_listing, research_keywords FROM categories WHERE cardinality(research_keywords) > 0 AND ($1::text[] IS NULL OR slug = ANY($1))", [opts.categories ?? null]);
  const suppliers = await q<{ code: string; approved: boolean; rating: string | null; status: string }>("SELECT code, approved, rating, status FROM suppliers");
  const autoListedToday = (await one<{ n: number }>("SELECT count(*)::int AS n FROM audit_log WHERE action='product.auto_listed' AND at > now() - interval '1 day'"))!.n;
  let found = 0, recommended = 0, autoListed = 0, rejected = 0;

  for (const cat of cats) {
    for (const keyword of cat.research_keywords) {
      const trend = s.research.liveData ? await googleTrends.interest(keyword) : null;
      for (const src of sources) {
        let cands: RawCandidate[] = [];
        try { cands = await src.find(keyword, cat.slug, skip); } catch (e) { notes.push(`${src.name} failed for "${keyword}": ${(e as Error).message}`); continue; }
        console.log(`[research] ${src.name} "${keyword}": ${cands.length} usable products`);
        for (const c of cands) {
          found++;
          if (trend) { c.signals.trend = trend; c.signals.sources.push("google-trends"); }
          const existing = await one<{ status: string }>("SELECT status FROM product_candidates WHERE supplier_code=$1 AND supplier_product_id=$2", [c.supplierCode, c.supplierProductId]);
          if (existing && ["listed", "dismissed", "approved", "awaiting_approval"].includes(existing.status)) continue;

          const comp = screen(`${c.title} ${Object.values(c.facts).join(" ")}`);
          const sup = suppliers.find((x) => x.code === c.supplierCode);
          const sc = scoreCandidate(c, s.pricing, sup?.rating ? Number(sup.rating) : 3.5);
          let status: string; let reason: string;
          let review: z.infer<typeof RiskSchema> | null = null;

          if (comp.blocked) { status = "rejected"; reason = `Blocked by compliance rules: ${comp.flags.join(", ")}`; }
          else if (sc.marginPct < s.pricing.minMarginPct) { status = "rejected"; reason = sc.reasons.find((r) => r.startsWith("Margin")) ?? "Below minimum margin"; }
          else if (c.stockQty <= 0) { status = "rejected"; reason = "No supplier stock"; }
          else if (sc.total < s.research.recommendScore) { status = "rejected"; reason = `Score ${sc.total} below ${s.research.recommendScore}: ${sc.reasons.join("; ") || "weak overall"}`; }
          else {
            if (llmAvailable()) review = await llmJson("research", RISK_SYSTEM, `Category: ${cat.slug}\nTitle: ${c.title}\nSupplier facts: ${JSON.stringify(c.facts)}`, RiskSchema, "low");
            const needsReview = s.research.liveData && s.research.requireLlmReview;
            const reviewOk = review ? review.risk === "low" && review.fitsCategory : !needsReview;
            const canAuto = s.research.autoListEnabled && cat.approved_for_auto_listing && !!sup?.approved && sup.status === "active"
              && sc.total >= s.research.minScore && comp.flags.length === 0 && reviewOk && autoListedToday + autoListed < s.research.maxAutoListPerDay;
            if (review?.risk === "high") { status = "rejected"; reason = `AI risk review: ${review.concerns.join("; ")}`; }
            else if (canAuto) { status = "approved"; reason = `Score ${sc.total}; all auto-listing rules passed`; }
            else {
              status = "awaiting_approval";
              const why = [!cat.approved_for_auto_listing && "category not approved for auto-listing", !sup?.approved && "supplier not approved", sc.total < s.research.minScore && `score ${sc.total} < ${s.research.minScore}`,
                comp.flags.length && `review flags: ${comp.flags.join(", ")}`, !reviewOk && (review ? `AI review: ${review.risk} risk ${review.concerns.join("; ")}` : "AI review unavailable"),
                !s.research.autoListEnabled && "auto-listing is off", autoListedToday + autoListed >= s.research.maxAutoListPerDay && "daily auto-list limit reached"].filter(Boolean);
              reason = `Recommended (score ${sc.total}); needs approval: ${why.join("; ")}`;
            }
          }

          const row = (await one<{ id: string; status: string }>(
            `INSERT INTO product_candidates (supplier_code, supplier_product_id, supplier_variant_id, title, category_slug, keyword, cost_cents, shipping_cents, ship_days_min, ship_days_max,
               stock_qty, images, facts, signals, scores, total_score, risk_flags, suggested_price_cents, status, decision_reason, llm_review, run_id, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22, now())
             ON CONFLICT (supplier_code, supplier_product_id) DO UPDATE SET cost_cents=EXCLUDED.cost_cents, shipping_cents=EXCLUDED.shipping_cents, stock_qty=EXCLUDED.stock_qty,
               signals=EXCLUDED.signals, scores=EXCLUDED.scores, total_score=EXCLUDED.total_score, risk_flags=EXCLUDED.risk_flags, suggested_price_cents=EXCLUDED.suggested_price_cents,
               -- An owner decision (approved / listed / dismissed) is never overwritten by a later research run.
               status=CASE WHEN product_candidates.status IN ('approved','listed','dismissed') THEN product_candidates.status ELSE EXCLUDED.status END,
               decision_reason=CASE WHEN product_candidates.status IN ('approved','listed','dismissed') THEN product_candidates.decision_reason ELSE EXCLUDED.decision_reason END,
               llm_review=EXCLUDED.llm_review, run_id=EXCLUDED.run_id, updated_at=now()
             RETURNING id, status`,
            [c.supplierCode, c.supplierProductId, c.supplierVariantId ?? null, c.title, c.categorySlug, c.keyword, c.costCents, c.shippingCents, c.shipDaysMin, c.shipDaysMax, c.stockQty,
             JSON.stringify(c.images), JSON.stringify(c.facts), JSON.stringify(c.signals), JSON.stringify({ ...sc.scores, reasons: sc.reasons, marginPct: sc.marginPct }), sc.total, comp.flags,
             sc.priceCents, status, reason, review ? JSON.stringify(review) : null, run]))!;

          if (row.status !== status) continue; // already decided by the owner earlier
          if (status === "rejected") rejected++;
          else recommended++;
          if (status === "awaiting_approval") {
            await q(`INSERT INTO approvals (kind, subject_type, subject_id, summary, payload, requested_by)
                     SELECT 'new_product','candidate',$1,$2,$3,'agent:research' WHERE NOT EXISTS (SELECT 1 FROM approvals WHERE subject_type='candidate' AND subject_id=$1 AND status='pending')`,
              [row.id, `"${c.title}" at $${(sc.priceCents / 100).toFixed(2)} (score ${sc.total}, margin ${(sc.marginPct * 100).toFixed(0)}%)`, JSON.stringify({ reason })]);
          }
          if (status === "approved") { await listCandidate(row.id, "agent:research"); autoListed++; }
        }
        await q("UPDATE research_runs SET found=$2, recommended=$3, auto_listed=$4, rejected=$5 WHERE id=$1", [run, found, recommended, autoListed, rejected]);
      }
    }
  }
  for (const [reason, n] of skips) notes.push(`Skipped ${n}: ${reason}`);
  if (!cats.length) notes.push("No categories have research keywords.");
  await q("UPDATE research_runs SET status='done', finished_at=now(), sources=$2, found=$3, recommended=$4, auto_listed=$5, rejected=$6, notes=$7 WHERE id=$1",
    [run, sources.map((x) => x.name), found, recommended, autoListed, rejected, JSON.stringify(notes)]);
  await audit("agent:research", "research.run", { type: "research_run", id: run }, { found, recommended, autoListed, rejected, notes });
  return { runId: run, found, recommended, autoListed, rejected, notes };
}

/** Create a live product from an approved candidate. Deterministic except the optional AI copywriting. */
export async function listCandidate(candidateId: string, actor: string): Promise<number> {
  const c = await one<{ id: string; supplier_code: string; supplier_product_id: string; supplier_variant_id: string | null; title: string; category_slug: string; cost_cents: number; shipping_cents: number;
    ship_days_min: number; ship_days_max: number; stock_qty: number; images: object[]; facts: Record<string, string>; suggested_price_cents: number; status: string }>("SELECT * FROM product_candidates WHERE id=$1", [candidateId]);
  if (!c) throw new Error("candidate not found");
  const already = await one<{ id: number }>("SELECT id FROM products WHERE source_candidate_id=$1", [candidateId]);
  if (already) { await q("UPDATE product_candidates SET status='listed', updated_at=now() WHERE id=$1", [candidateId]); return already.id; }
  const sup = await one<{ id: number; approved: boolean; adapter: string }>("SELECT id, approved, adapter FROM suppliers WHERE code=$1", [c.supplier_code]);
  if (!sup) throw new Error(`Supplier ${c.supplier_code} is not set up`);
  if (!sup.approved && actor !== "owner") throw new Error("Supplier is not approved");
  const cat = await one<{ id: number }>("SELECT id FROM categories WHERE slug=$1", [c.category_slug]);
  const listing = await writeListing(c.title, c.facts);
  const base = listing.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  const slug = (await one("SELECT 1 FROM products WHERE slug=$1", [base])) ? `${base}-${c.id.slice(0, 6)}` : base;
  const p = (await one<{ id: number }>(
    `INSERT INTO products (slug, title, summary, description, specs, images, category_id, status, is_sample, source_candidate_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'active',$8,$9) RETURNING id`,
    [slug, listing.title, listing.summary, listing.description, JSON.stringify(c.facts), JSON.stringify(c.images), cat?.id ?? null, sup.adapter.startsWith("sim:"), c.id]))!;
  const sku = `NV-${c.supplier_code.toUpperCase()}-${c.supplier_product_id}`.slice(0, 40);
  const v = (await one<{ id: number }>("INSERT INTO variants (product_id, sku, price_cents, available_qty) VALUES ($1,$2,$3,$4) RETURNING id", [p.id, sku, c.suggested_price_cents, c.stock_qty]))!;
  const supplierSku = c.supplier_variant_id ?? c.supplier_product_id;
  await q("INSERT INTO supplier_offers (variant_id, supplier_id, supplier_sku, cost_cents, shipping_cents, ship_days_min, ship_days_max, stock_qty, priority) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,10)",
    [v.id, sup.id, supplierSku, c.cost_cents, c.shipping_cents, c.ship_days_min, c.ship_days_max, c.stock_qty]);
  if (sup.adapter.startsWith("sim:")) {
    // Test mode: make the simulated supplier able to fulfil the newly listed item.
    await q("INSERT INTO sim_supplier_catalog (supplier_code, sku, stock, cost_cents, shipping_cents, ship_days_min, ship_days_max) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING",
      [sup.adapter.slice(4), supplierSku, c.stock_qty, c.cost_cents, c.shipping_cents, c.ship_days_min, c.ship_days_max]);
  }
  await q("INSERT INTO price_history (variant_id, new_cents, reason) VALUES ($1,$2,'initial listing')", [v.id, c.suggested_price_cents]);
  await q("UPDATE product_candidates SET status='listed', updated_at=now() WHERE id=$1", [c.id]);
  await audit(actor, actor === "owner" ? "product.listed_by_owner" : "product.auto_listed", { type: "product", id: p.id }, { candidateId, price: c.suggested_price_cents, copy: listing.generatedBy });
  return p.id;
}

/**
 * List candidates the owner approved. Runs in the background worker so the Approve button answers instantly
 * (AI copywriting can take a while). A failure puts the product back in the owner's queue with the reason.
 */
export async function listApprovedCandidates(limit = 5) {
  const rows = await q<{ id: string; title: string }>("SELECT id, title FROM product_candidates WHERE status='approved' ORDER BY updated_at LIMIT $1", [limit]);
  const out: { id: string; ok: boolean; error?: string }[] = [];
  for (const r of rows) {
    try {
      await listCandidate(r.id, "owner");
      console.log(`[approvals] listed "${r.title}"`);
      out.push({ id: r.id, ok: true });
    } catch (e) {
      const msg = (e as Error).message;
      console.error(`[approvals] listing "${r.title}" failed:`, msg);
      await q("UPDATE product_candidates SET status='awaiting_approval', decision_reason=$2, updated_at=now() WHERE id=$1 AND status='approved'", [r.id, `Listing failed: ${msg}. Fix the cause, then approve again.`]);
      await q(`INSERT INTO approvals (kind, subject_type, subject_id, summary, payload, requested_by)
               SELECT 'new_product','candidate',$1,$2,$3,'system' WHERE NOT EXISTS (SELECT 1 FROM approvals WHERE subject_type='candidate' AND subject_id=$1 AND status='pending')`,
        [r.id, `"${r.title}" (listing failed, try again)`, JSON.stringify({ reason: `Listing failed: ${msg}` })]);
      await alert("warning", "listing_failed", `Could not list "${r.title}": ${msg}`, { candidateId: r.id });
      out.push({ id: r.id, ok: false, error: msg });
    }
  }
  return out;
}

/** Review live products: recommend discontinuing weak ones; pause immediately on safety complaints. */
export async function reviewCatalogue() {
  const prods = await q<{ id: number; title: string; created_at: Date }>("SELECT id, title, created_at FROM products WHERE status='active' AND NOT is_sample");
  const out: string[] = [];
  for (const p of prods) {
    const sig = await internalSignals(p.id);
    const ageDays = (Date.now() - new Date(p.created_at).getTime()) / 86400_000;
    let reason: string | null = null;
    if (sig.safety > 0) {
      await q("UPDATE products SET status='paused', pause_reason='safety_review', updated_at=now() WHERE id=$1", [p.id]);
      await alert("critical", "product_safety", `${p.title} paused: a customer reported a safety concern`, { productId: p.id });
      await audit("agent:research", "product.paused", { type: "product", id: p.id }, { reason: "safety_complaint" });
      out.push(`${p.title}: paused (safety)`);
      continue;
    }
    if (sig.orders >= 5 && sig.refunds / sig.orders > 0.2) reason = `High refund rate (${sig.refunds}/${sig.orders} orders in 90 days)`;
    else if (sig.orders >= 5 && sig.complaints / sig.orders > 0.25) reason = `Many complaints (${sig.complaints} on ${sig.orders} orders)`;
    else if (ageDays > 60 && sig.units === 0) reason = "No sales in the last 30 days after 60+ days listed";
    if (reason) {
      await q(`INSERT INTO approvals (kind, subject_type, subject_id, summary, payload, requested_by)
               SELECT 'discontinue','product',$1,$2,$3,'agent:research' WHERE NOT EXISTS (SELECT 1 FROM approvals WHERE kind='discontinue' AND subject_id=$1 AND status='pending')`,
        [String(p.id), `Discontinue "${p.title}": ${reason}`, JSON.stringify(sig)]);
      out.push(`${p.title}: ${reason}`);
    }
  }
  await audit("agent:research", "catalogue.reviewed", undefined, { checked: prods.length, flagged: out });
  return out;
}
