import Link from "next/link";
import { redirect } from "next/navigation";
import { isAdmin } from "@/lib/auth";
import { q } from "@/lib/db";
import { getSettings } from "@/lib/controls";
import { fmt } from "@/lib/money";
import { llmAvailable } from "@/lib/llm";
import { cjCatalog, googleTrends } from "@/lib/research/sources";
import { PendingButton } from "@/components/Forms";
import { bulkApproveProducts, decideApproval, runResearchNow, setLiveResearch, saveResearchSettings, setCategoryRules, setSupplierApproval } from "../actions";

export const metadata = { title: "Product research", robots: { index: false } };
const badge: Record<string, string> = { listed: "bg-pine text-birch", awaiting_approval: "bg-maple text-white", rejected: "bg-stone", approved: "bg-pine/70 text-birch", dismissed: "bg-stone" };

export default async function Research({ searchParams }: { searchParams: Promise<{ status?: string; msg?: string }> }) {
  if (!(await isAdmin())) redirect("/admin/login");
  const { status: filter, msg } = await searchParams;
  const s = await getSettings();
  const [cands, runs, cats, sups, pending] = await Promise.all([
    q<{ id: string; title: string; supplier_code: string; category_slug: string; total_score: number; status: string; decision_reason: string; suggested_price_cents: number; cost_cents: number; shipping_cents: number; ship_days_min: number; ship_days_max: number; scores: Record<string, number | string[]>; risk_flags: string[]; stuck: boolean }>(
      `SELECT *, (status='approved' AND updated_at < now() - interval '2 minutes') AS stuck FROM product_candidates ${filter ? "WHERE status=$1" : "WHERE status <> 'dismissed'"} ORDER BY (status='awaiting_approval') DESC, total_score DESC LIMIT 100`, filter ? [filter] : []),
    q<{ started_at: Date | null; queued_at: Date; finished_at: Date | null; status: string; error: string | null; requested_by: string; stale: boolean; found: number; recommended: number; auto_listed: number; rejected: number; notes: string[]; sources: string[] }>("SELECT *, (status='queued' AND queued_at < now() - interval '2 minutes') AS stale FROM research_runs ORDER BY queued_at DESC LIMIT 5"),
    q<{ slug: string; name: string; approved_for_auto_listing: boolean; research_keywords: string[] }>("SELECT slug, name, approved_for_auto_listing, research_keywords FROM categories ORDER BY sort"),
    q<{ code: string; name: string; approved: boolean; status: string; rating: string | null; adapter: string }>("SELECT code, name, approved, status, rating, adapter FROM suppliers ORDER BY code"),
    q<{ id: string; kind: string; summary: string; payload: { reason?: string }; score: number | null }>(`SELECT a.id, a.kind, a.summary, a.payload, c.total_score AS score FROM approvals a
      LEFT JOIN product_candidates c ON a.kind='new_product' AND c.id::text=a.subject_id
      WHERE a.status='pending' AND a.kind IN ('new_product','discontinue') ORDER BY c.total_score DESC NULLS LAST, a.created_at`),
  ]);
  const busy = runs.some((r) => r.status === "queued" || r.status === "running");
  const listing = cands.filter((c) => c.status === "approved").length;
  const listingStuck = cands.some((c) => c.stuck);
  const sourceRows = [
    ["Simulated market (test data)", !s.research.liveData, "Used while research is in test mode"],
    ["CJdropshipping catalogue", cjCatalog.available(), "Set CJ_API_KEY"],
    ["Google Trends API (alpha)", googleTrends.available(), "Apply for access, then set GOOGLE_TRENDS_API_KEY and GOOGLE_TRENDS_ENDPOINT"],
    ["Claude (AI risk review and copywriting)", llmAvailable(), "Set ANTHROPIC_API_KEY"],
  ] as const;
  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm"><Link href="/admin" className="text-lake underline">← Dashboard</Link></p>
          <h1 className="font-serif text-3xl text-pine">Product research</h1>
          <p className="text-sm text-slate/70">Data: <b>{s.research.liveData ? "live suppliers" : "simulated market"}</b> · Auto-listing: <b>{s.research.autoListEnabled ? `on, score ≥ ${s.research.minScore}, max ${s.research.maxAutoListPerDay}/day` : "off"}</b></p>
        </div>
        <form action={runResearchNow}><button className="btn" disabled={busy}>{busy ? "Research running…" : "Run research now"}</button></form>
      </div>
      {(busy || listing > 0) && <meta httpEquiv="refresh" content="10" />}
      {msg && <p role="status" className="card border-pine p-4 text-sm text-pine">{msg}</p>}
      {listing > 0 && (
        <p className={`card p-4 text-sm ${listingStuck ? "border-maple text-maple" : ""}`}>
          {listingStuck
            ? `${listing} approved product${listing === 1 ? " is" : "s are"} still waiting to be listed after 2 minutes. The background worker (northvale-worker on Render) does the listing: check it is running and look for [approvals] lines in its logs.`
            : `Listing ${listing} approved product${listing === 1 ? "" : "s"} in the background… this page refreshes every 10 seconds.`}
        </p>
      )}
      {runs[0] && (
        <section className={`card p-5 text-sm ${runs[0].status === "failed" ? "border-maple" : ""}`}>
          <h2 className="font-medium">Latest run: {runs[0].status === "queued" ? "waiting for the background worker to start it (usually under 20 seconds)…" : runs[0].status === "running" ? "running… this page refreshes every 10 seconds. A live run takes a few minutes." : runs[0].status === "failed" ? "failed" : "finished"}</h2>
          <p className="mt-1">{runs[0].found} found · {runs[0].recommended} recommended · {runs[0].auto_listed} auto-listed · {runs[0].rejected} rejected</p>
          {runs[0].error && <p className="mt-1 text-maple">{runs[0].error}</p>}
          {runs[0].notes.length > 0 && <ul className="mt-2 list-disc pl-5 text-slate/70">{runs[0].notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
          {runs[0].stale && <p className="mt-2 text-maple">The worker hasn&apos;t picked this up after 2 minutes. In Render, check that northvale-worker is running and look at its Logs.</p>}
        </section>
      )}

      <section className={`card flex flex-wrap items-center justify-between gap-4 p-5 ${s.research.liveData ? "border-pine/50" : ""}`}>
        <div>
          <h2 className="font-medium">Live research: <span className={s.research.liveData ? "text-pine" : "text-slate/60"}>{s.research.liveData ? "ON" : "OFF"}</span></h2>
          <p className="mt-1 text-sm text-slate/70">{s.research.liveData
            ? "Researching real CJdropshipping products. Nothing is listed or bought automatically while auto-listing is off: every product waits for your approval."
            : "Researching the simulated market (sample data). Turn on to research real CJdropshipping products. Auto-listing will be switched off so you approve every product."}</p>
          {!s.research.liveData && !cjCatalog.available() && <p className="mt-1 text-xs text-maple">Add CJ_API_KEY in Render (northvale-web and northvale-worker → Environment) to enable this.</p>}
        </div>
        <form action={setLiveResearch}>
          <input type="hidden" name="on" value={s.research.liveData ? "0" : "1"} />
          <button className={s.research.liveData ? "btn-ghost" : "btn"} disabled={!s.research.liveData && !cjCatalog.available()}>{s.research.liveData ? "Turn live research off" : "Turn live research on"}</button>
        </form>
      </section>

      <section className="grid gap-6 lg:grid-cols-3">
        <div className="card p-5">
          <h2 className="font-medium">Data sources</h2>
          <ul className="mt-2 space-y-2 text-sm">{sourceRows.map(([n, ok, hint]) => (
            <li key={n}><span className={ok ? "text-pine" : "text-slate/50"}>{ok ? "● Connected" : "○ Not connected"}</span> · {n}{!ok && <span className="block text-xs text-slate/60">{hint}</span>}</li>
          ))}</ul>
        </div>
        <div className="card p-5">
          <h2 className="font-medium">Auto-listing rules</h2>
          <form key={JSON.stringify(s.research)} action={saveResearchSettings} className="mt-2 grid grid-cols-2 gap-2 text-sm">
            <label className="col-span-2 flex gap-2"><input type="checkbox" name="autoList" defaultChecked={s.research.autoListEnabled} /> Allow automatic listing</label>
            <label className="col-span-2 flex gap-2"><input type="checkbox" name="requireLlm" defaultChecked={s.research.requireLlmReview} /> Require AI risk review (live data)</label>
            <label><span className="label">Auto-list score ≥</span><input name="minScore" type="number" min={0} max={100} defaultValue={s.research.minScore} className="input" /></label>
            <label><span className="label">Reject below</span><input name="recommendScore" type="number" min={0} max={100} defaultValue={s.research.recommendScore} className="input" /></label>
            <label><span className="label">Max new per day</span><input name="maxPerDay" type="number" min={0} max={50} defaultValue={s.research.maxAutoListPerDay} className="input" /></label>
            <button className="btn col-span-2">Save rules</button>
          </form>
        </div>
        <div className="card p-5">
          <h2 className="font-medium">Suppliers</h2>
          <ul className="mt-2 space-y-2 text-sm">{sups.map((x) => (
            <li key={x.code} className="flex items-center justify-between gap-2">
              <span>{x.name} <span className="text-xs text-slate/60">({x.status}{x.rating ? `, ${x.rating}★` : ""})</span></span>
              <form action={setSupplierApproval}><input type="hidden" name="code" value={x.code} /><input type="hidden" name="approved" value={x.approved ? "0" : "1"} />
                <button className={x.approved ? "btn-ghost px-2 py-1 text-xs" : "btn px-2 py-1 text-xs"}>{x.approved ? "Approved ✓ (revoke)" : "Approve"}</button></form>
            </li>
          ))}</ul>
        </div>
      </section>

      <section className="card p-5">
        <h2 className="font-medium">Categories and research keywords</h2>
        <div className="mt-2 space-y-2">{cats.map((c) => (
          <form key={c.slug} action={setCategoryRules} className="flex flex-wrap items-center gap-2 text-sm">
            <input type="hidden" name="slug" value={c.slug} />
            <span className="w-40 font-medium">{c.name}</span>
            <input name="keywords" defaultValue={c.research_keywords.join(", ")} placeholder="comma-separated keywords" className="input flex-1 py-1" />
            <label className="flex gap-1"><input type="checkbox" name="auto" defaultChecked={c.approved_for_auto_listing} /> auto-list allowed</label>
            <button className="btn-ghost px-2 py-1">Save</button>
          </form>
        ))}</div>
      </section>

      {pending.length > 0 && (
        <section className="card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-medium">Waiting for your decision ({pending.length})</h2>
            {pending.some((a) => a.kind === "new_product") && (
              <form action={bulkApproveProducts} className="flex items-center gap-2 text-sm">
                <label htmlFor="minScore">Approve all products with score ≥</label>
                <input id="minScore" name="minScore" type="number" min={0} max={100} defaultValue={60} className="input w-20 py-1" />
                <PendingButton className="btn px-3 py-1" pendingText="Approving…">Approve all</PendingButton>
              </form>
            )}
          </div>
          {pending.map((a) => (
            <form key={a.id} action={decideApproval} className="mt-3 flex items-center justify-between gap-3 border-t border-stone pt-3 text-sm">
              <input type="hidden" name="id" value={a.id} />
              <input type="hidden" name="back" value="/admin/research" />
              <span><b>{a.kind === "new_product" ? "List" : "Discontinue"}</b>: {a.summary}<span className="block text-xs text-slate/60">{a.payload?.reason}</span></span>
              <span className="flex shrink-0 gap-2"><PendingButton name="decision" value="approve" className="btn px-3 py-1" pendingText="Approving…">Approve</PendingButton><PendingButton name="decision" value="reject" className="btn-ghost px-3 py-1" pendingText="Rejecting…">Reject</PendingButton></span>
            </form>
          ))}
        </section>
      )}

      <section className="card overflow-x-auto p-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-medium">Candidates</h2>
          {["", "listed", "awaiting_approval", "rejected"].map((f) => <a key={f} href={f ? `?status=${f}` : "?"} className={`text-xs underline ${filter === f || (!filter && !f) ? "font-bold" : "text-lake"}`}>{f || "all"}</a>)}
        </div>
        <table className="mt-3 w-full text-xs">
          <thead><tr className="text-left text-slate/60"><th className="py-1">Product</th><th>Score</th><th>Price</th><th>Landed cost</th><th>Margin</th><th>Delivery</th><th>Status</th><th>Why</th></tr></thead>
          <tbody>{cands.map((c) => (
            <tr key={c.id} className="border-t border-stone align-top">
              <td className="py-1.5 pr-2">{c.title}<span className="block text-slate/50">{c.supplier_code} · {c.category_slug}</span></td>
              <td className="pr-2 font-medium" title={Object.entries(c.scores).filter(([k]) => k !== "reasons").map(([k, v]) => `${k}: ${typeof v === "number" ? Math.round(v * (k === "marginPct" ? 100 : 1)) : v}`).join("\n")}>{c.total_score}</td>
              <td className="pr-2">{c.suggested_price_cents ? fmt(c.suggested_price_cents) : "—"}</td>
              <td className="pr-2">{fmt(c.cost_cents + c.shipping_cents)}</td>
              <td className="pr-2">{typeof c.scores.marginPct === "number" ? `${Math.round(c.scores.marginPct * 100)}%` : "—"}</td>
              <td className="pr-2">{c.ship_days_min}–{c.ship_days_max} d</td>
              <td className="pr-2"><span className={`rounded px-1.5 py-0.5 ${badge[c.status] ?? "bg-stone"}`}>{c.status === "approved" ? "approved, listing…" : c.status.replace("_", " ")}</span></td>
              <td className="max-w-md text-slate/70">{c.decision_reason}</td>
            </tr>
          ))}</tbody>
        </table>
      </section>

      <section className="card p-5 text-sm">
        <h2 className="font-medium">Recent runs</h2>
        {runs.map((r, i) => <p key={i} className="mt-1">{new Date(r.started_at ?? r.queued_at).toLocaleString("en-CA", { timeZone: "America/Toronto" })} · {r.status} · {r.found} found, {r.recommended} recommended, {r.auto_listed} auto-listed, {r.rejected} rejected ({r.sources.join(", ") || "—"}, started by {r.requested_by}){r.error ? ` · ${r.error}` : ""}</p>)}
      </section>
    </div>
  );
}
