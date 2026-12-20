"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createSession, isAdmin, rateLimited, recordAttempt, verifyPassword, verifyTotp } from "@/lib/auth";
import { ownerCredentials } from "@/lib/owner";
import { emergencyPause, getSettings, resume, setSetting } from "@/lib/controls";
import { q, one } from "@/lib/db";
import { audit } from "@/lib/audit";
import { executeRefund, fulfilOrder, trackShipments, followUps } from "@/lib/engine/orders";
import { syncInventory } from "@/lib/engine/inventory";
import { flushOutbox } from "@/lib/outbox";
import { listApprovedCandidates, queueResearch } from "@/lib/research/agent";

export async function runResearchNow() {
  await requireOwner();
  // Runs in the background worker; the page shows progress.
  await queueResearch("owner");
  revalidatePath("/admin/research");
}

export async function saveResearchSettings(f: FormData) {
  await requireOwner();
  const s = await getSettings();
  await setSetting("research", { ...s.research, autoListEnabled: f.get("autoList") === "on", minScore: Number(f.get("minScore")), recommendScore: Number(f.get("recommendScore")),
    maxAutoListPerDay: Number(f.get("maxPerDay")), requireLlmReview: f.get("requireLlm") === "on" }, "owner");
  revalidatePath("/admin/research");
}

/** Switch research between the simulated market and real supplier data. Turning it on always turns auto-listing off. */
export async function setLiveResearch(f: FormData) {
  await requireOwner();
  const s = await getSettings();
  const on = f.get("on") === "1";
  if (on && !process.env.CJ_API_KEY) return; // button is disabled in this case; guard against direct posts
  await setSetting("research", { ...s.research, liveData: on, autoListEnabled: on ? false : s.research.autoListEnabled }, "owner");
  if (on) {
    // Clear simulated-market suggestions so the queue only shows real supplier products.
    await q(`UPDATE approvals SET status='expired', decided_by='system', decided_at=now() WHERE status='pending' AND kind='new_product'
             AND subject_id IN (SELECT c.id::text FROM product_candidates c JOIN suppliers su ON su.code=c.supplier_code WHERE su.adapter LIKE 'sim:%')`);
    await q(`UPDATE product_candidates SET status='dismissed', decision_reason='Simulated test data, cleared when live research was turned on', updated_at=now()
             WHERE status IN ('new','recommended','awaiting_approval') AND supplier_code IN (SELECT code FROM suppliers WHERE adapter LIKE 'sim:%')`);
  }
  revalidatePath("/admin/research");
}

export async function setCategoryRules(f: FormData) {
  await requireOwner();
  const slug = String(f.get("slug"));
  const keywords = String(f.get("keywords") ?? "").split(",").map((k) => k.trim().toLowerCase()).filter(Boolean).slice(0, 20);
  await q("UPDATE categories SET approved_for_auto_listing=$2, research_keywords=$3 WHERE slug=$1", [slug, f.get("auto") === "on", keywords]);
  await audit("owner", "category.rules_updated", { type: "category", id: slug }, { keywords, auto: f.get("auto") === "on" });
  revalidatePath("/admin/research");
}

export async function setSupplierApproval(f: FormData) {
  await requireOwner();
  const code = String(f.get("code"));
  const approved = f.get("approved") === "1";
  await q("UPDATE suppliers SET approved=$2 WHERE code=$1", [code, approved]);
  await audit("owner", approved ? "supplier.approved" : "supplier.unapproved", { type: "supplier", id: code });
  revalidatePath("/admin/research");
}

async function requireOwner() { if (!(await isAdmin())) throw new Error("Unauthorized"); }

export async function adminLogin(_: unknown, f: FormData): Promise<{ error?: string }> {
  const creds = await ownerCredentials();
  if (!creds) redirect("/admin/setup");
  const { passwordHash: hash, totpSecret: secret } = creds;
  if (await rateLimited("admin")) return { error: "Too many attempts. Locked for 15 minutes." };
  const ok = verifyPassword(String(f.get("password") ?? ""), hash) && verifyTotp(secret, String(f.get("code") ?? ""));
  await recordAttempt("admin", ok);
  await audit("owner", ok ? "admin.login" : "admin.login_failed");
  if (!ok) return { error: "Password or code is incorrect." };
  await createSession({ admin: true });
  redirect("/admin");
}

export async function togglePause(f: FormData) {
  await requireOwner();
  if (f.get("on") === "1") await emergencyPause("owner", String(f.get("reason") || "Owner pressed emergency pause"));
  else await resume("owner");
  revalidatePath("/admin");
}

export async function decideApproval(f: FormData) {
  await requireOwner();
  const id = String(f.get("id"));
  const back = String(f.get("back") || "/admin");
  const decision = f.get("decision") === "approve" ? "approved" : "rejected";
  const a = await one<{ kind: string; subject_id: string; status: string }>("UPDATE approvals SET status=$2, decided_by='owner', decided_at=now() WHERE id=$1 AND status='pending' RETURNING kind, subject_id, status", [id, decision]);
  if (!a) {
    // Usually a stale page: the item was already decided, or cleared when live research was turned on.
    const old = await one<{ status: string }>("SELECT status FROM approvals WHERE id=$1", [id]);
    revalidatePath("/admin"); revalidatePath("/admin/research");
    redirect(`${back}?msg=${encodeURIComponent(old ? `That item was already ${old.status === "expired" ? "cleared (it was simulated test data)" : old.status}. The page has been refreshed.` : "That item no longer exists. The page has been refreshed.")}`);
  }
  await audit("owner", `approval.${decision}`, { type: "approval", id }, { kind: a.kind });
  let msg = decision === "approved" ? "Approved." : "Rejected.";
  if (a.kind === "new_product") {
    if (decision === "approved") {
      // Listing (incl. AI copywriting) runs in the background worker so this button answers instantly.
      await q("UPDATE product_candidates SET status='approved', decision_reason='Approved by owner; being listed by the background worker', updated_at=now() WHERE id=$1 AND status <> 'listed'", [a.subject_id]);
      msg = "Approved. The product will appear on the store within about a minute.";
    } else await q("UPDATE product_candidates SET status='dismissed', decision_reason='Rejected by owner', updated_at=now() WHERE id=$1", [a.subject_id]);
  }
  if (a.kind === "discontinue" && decision === "approved") {
    await q("UPDATE products SET status='discontinued', updated_at=now() WHERE id=$1", [Number(a.subject_id)]);
    await audit("owner", "product.discontinued", { type: "product", id: a.subject_id });
  }
  if (a.kind === "refund") {
    if (decision === "approved") { await q("UPDATE refunds SET status='pending' WHERE id=$1", [a.subject_id]); await executeRefund(a.subject_id); }
    else await q("UPDATE refunds SET status='failed' WHERE id=$1", [a.subject_id]);
  }
  revalidatePath("/admin"); revalidatePath("/admin/research");
  redirect(`${back}?msg=${encodeURIComponent(msg)}`);
}

/** Approve every waiting product at or above the owner's chosen score. Listing happens in the background worker. */
export async function bulkApproveProducts(f: FormData) {
  await requireOwner();
  const min = Math.max(0, Math.min(100, Math.round(Number(f.get("minScore")) || 60)));
  const rows = await q<{ id: string; subject_id: string }>(
    `UPDATE approvals a SET status='approved', decided_by='owner', decided_at=now()
     FROM product_candidates c WHERE a.status='pending' AND a.kind='new_product' AND c.id::text=a.subject_id AND c.total_score >= $1
     RETURNING a.id, a.subject_id`, [min]);
  if (rows.length) {
    await q("UPDATE product_candidates SET status='approved', decision_reason='Approved by owner; being listed by the background worker', updated_at=now() WHERE id::text = ANY($1) AND status <> 'listed'", [rows.map((r) => r.subject_id)]);
    await audit("owner", "approval.bulk_approved", { type: "approval", id: "bulk" }, { minScore: min, count: rows.length });
  }
  revalidatePath("/admin"); revalidatePath("/admin/research");
  redirect(`/admin/research?msg=${encodeURIComponent(rows.length ? `Approved ${rows.length} product${rows.length === 1 ? "" : "s"} with score ${min} or higher. They will appear on the store within about a minute.` : `Nothing waiting has a score of ${min} or higher.`)}`);
}

export async function saveLimits(f: FormData) {
  await requireOwner();
  const s = await getSettings();
  const c = (k: string) => Math.round(Number(f.get(k)) * 100);
  await setSetting("limits", { ...s.limits, supplierDailyCents: c("supplierDaily"), supplierPerOrderCents: c("supplierPerOrder"), adDailyCents: c("adDaily"), adMonthlyCents: c("adMonthly"), autoRefundMaxCents: c("autoRefundMax") }, "owner");
  await setSetting("pricing", { ...s.pricing, minMarginPct: Number(f.get("minMargin")) / 100, targetMarginPct: Number(f.get("targetMargin")) / 100, maxPriceChangePct: Number(f.get("maxChange")) / 100 }, "owner");
  revalidatePath("/admin");
}

export async function ackAlert(f: FormData) {
  await requireOwner();
  await q("UPDATE alerts SET acknowledged=true WHERE id=$1", [String(f.get("id"))]);
  revalidatePath("/admin");
}

/** TEST MODE: run the background jobs now instead of waiting for the worker. */
export async function runJobsNow() {
  await requireOwner();
  const s = await getSettings();
  if (s.mode.supplierOrders === "live") throw new Error("Manual job runs are only available in test mode");
  for (const o of await q<{ id: string }>("SELECT id FROM orders WHERE status='paid'")) await fulfilOrder(o.id);
  await trackShipments(); await followUps(); await syncInventory(); await flushOutbox(); await listApprovedCandidates();
  await audit("owner", "jobs.run_manually");
  revalidatePath("/admin");
}

/** TEST MODE: change how a simulated supplier behaves to rehearse failures. */
export async function setSimBehaviour(f: FormData) {
  await requireOwner();
  const [supplier, sku] = String(f.get("key")).split("|");
  const behaviour = String(f.get("behaviour"));
  const stock = f.get("stock") === "" ? null : Number(f.get("stock"));
  await q("UPDATE sim_supplier_catalog SET behaviour=$3, stock=COALESCE($4, stock) WHERE supplier_code=$1 AND sku=$2", [supplier, sku, behaviour, stock]);
  await audit("owner", "sim.behaviour_changed", { type: "sim_sku", id: `${supplier}|${sku}` }, { behaviour, stock });
  revalidatePath("/admin");
}
