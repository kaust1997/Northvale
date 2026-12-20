import { redirect } from "next/navigation";
import { isAdmin } from "@/lib/auth";
import { q, one } from "@/lib/db";
import { getSettings } from "@/lib/controls";
import { fmt } from "@/lib/money";
import { PendingButton } from "@/components/Forms";
import { ackAlert, decideApproval, runJobsNow, saveLimits, setSimBehaviour, togglePause } from "./actions";

export const metadata = { title: "Owner dashboard", robots: { index: false } };

const Stat = ({ label, value, note }: { label: string; value: string | number; note?: string }) => (
  <div className="card p-4"><p className="text-xs uppercase tracking-wide text-slate/60">{label}</p><p className="mt-1 text-2xl text-pine">{value}</p>{note && <p className="mt-1 text-xs text-slate/60">{note}</p>}</div>
);

export default async function Admin({ searchParams }: { searchParams: Promise<{ range?: string; msg?: string }> }) {
  if (!(await isAdmin())) redirect("/admin/login");
  const sp = await searchParams;
  const days = Number(sp.range ?? 30);
  const s = await getSettings();
  const since = `now() - interval '${Math.min(Math.max(days, 1), 3650)} days'`;
  const [fin, counts, products, alerts, approvals, log, outbox, tickets, best, sim] = await Promise.all([
    one<Record<string, number>>(`SELECT
        COALESCE(SUM(o.total_cents) FILTER (WHERE p.status IN ('succeeded','refunded','partially_refunded','disputed')),0)::int AS gross,
        COALESCE(SUM(o.tax_cents) FILTER (WHERE p.status IN ('succeeded','refunded','partially_refunded','disputed')),0)::int AS tax,
        COALESCE(SUM(p.fee_cents),0)::int AS fees,
        COALESCE(SUM(p.amount_cents) FILTER (WHERE p.status IN ('succeeded','partially_refunded') AND p.payout_ref IS NULL),0)::int AS awaiting_payout
      FROM orders o JOIN payments p ON p.order_id=o.id WHERE o.created_at > ${since}`),
    q<{ status: string; n: number }>(`SELECT status, count(*)::int AS n FROM orders WHERE created_at > ${since} GROUP BY status`),
    one<Record<string, number>>("SELECT count(*) FILTER (WHERE status='active')::int AS active, count(*) FILTER (WHERE status='paused' AND pause_reason='out_of_stock')::int AS oos, count(*) FILTER (WHERE status='paused' AND pause_reason='unprofitable')::int AS unprofitable FROM products"),
    q<{ id: string; severity: string; message: string; created_at: Date }>("SELECT id, severity, message, created_at FROM alerts WHERE NOT acknowledged ORDER BY (severity='critical') DESC, created_at DESC LIMIT 20"),
    q<{ id: string; kind: string; summary: string; requested_by: string; created_at: Date }>("SELECT * FROM approvals WHERE status='pending' ORDER BY created_at"),
    q<{ at: Date; actor: string; action: string; subject_type: string; subject_id: string }>("SELECT at, actor, action, subject_type, subject_id FROM audit_log ORDER BY id DESC LIMIT 25"),
    q<{ created_at: Date; recipient: string; template: string; status: string }>("SELECT created_at, recipient, template, status FROM outbox ORDER BY created_at DESC LIMIT 10"),
    one<{ open: number; escalated: number }>("SELECT count(*) FILTER (WHERE status IN ('open','waiting_customer'))::int AS open, count(*) FILTER (WHERE status='escalated')::int AS escalated FROM tickets"),
    q<{ title: string; units: number; revenue: number }>(`SELECT oi.title, SUM(oi.qty)::int AS units, SUM(oi.qty*oi.unit_price_cents)::int AS revenue FROM order_items oi JOIN orders o ON o.id=oi.order_id
      WHERE o.status NOT IN ('pending_payment','payment_failed','cancelled') AND o.created_at > ${since} GROUP BY oi.title ORDER BY units DESC LIMIT 5`),
    q<{ supplier_code: string; sku: string; stock: number; behaviour: string }>("SELECT supplier_code, sku, stock, behaviour FROM sim_supplier_catalog ORDER BY supplier_code, sku"),
  ]);
  const cost = await one<{ cogs: number; refunds: number; ads: number; software: number }>(`SELECT
      COALESCE(SUM(amount_cents) FILTER (WHERE category='supplier'),0)::int AS cogs, COALESCE(SUM(amount_cents) FILTER (WHERE category='refund'),0)::int AS refunds,
      COALESCE(SUM(amount_cents) FILTER (WHERE category='advertising'),0)::int AS ads, COALESCE(SUM(amount_cents) FILTER (WHERE category IN ('software','other')),0)::int AS software
    FROM spend_ledger WHERE at > ${since}`);
  const c = (k: string) => counts.find((x) => x.status === k)?.n ?? 0;
  const netSales = fin!.gross - fin!.tax;
  const net = netSales - cost!.cogs - fin!.fees - cost!.refunds - cost!.ads - cost!.software;
  const paused = s.pause.all || s.pause.orders;
  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-8">
      {sp.msg && <p role="status" className="card border-pine p-4 text-sm text-pine">{sp.msg}</p>}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-serif text-3xl text-pine">Owner dashboard</h1>
          <p className="text-sm text-slate/70">Payments: <b>{s.mode.payments}</b> · Supplier orders: <b>{s.mode.supplierOrders}</b> · Advertising: <b>{s.mode.advertising}</b> · Last {days} days ·{" "}
            {[1, 7, 30, 365].map((d) => <a key={d} href={`?range=${d}`} className="ml-1 text-lake underline">{d}d</a>)} · <a href="/admin/research" className="font-medium text-lake underline">Product research</a></p>
        </div>
        <form action={togglePause} className="flex items-center gap-2">
          <input type="hidden" name="on" value={paused ? "0" : "1"} />
          {!paused && <input name="reason" placeholder="Reason (optional)" className="input w-48" />}
          <button className={paused ? "btn" : "rounded-md bg-red-700 px-5 py-2.5 font-bold text-white hover:bg-red-800"}>{paused ? "Resume operations" : "EMERGENCY PAUSE"}</button>
        </form>
      </div>
      {paused && <p className="rounded-md bg-red-700 p-3 text-white">Paused: new orders, supplier spending and advertising are stopped. {s.pause.reason}</p>}

      <section className="grid grid-cols-2 gap-4 md:grid-cols-4 lg:grid-cols-6">
        <Stat label="Gross sales" value={fmt(fin!.gross)} note="incl. tax collected" />
        <Stat label="Net profit (est.)" value={fmt(net)} note="after tax, COGS, fees, refunds, ads" />
        <Stat label="Tax collected" value={fmt(fin!.tax)} note="owed to CRA, not profit" />
        <Stat label="Available balance" value={s.mode.payments === "live" ? "—" : "Test mode"} note="read from payment provider once live" />
        <Stat label="Awaiting payout" value={fmt(fin!.awaiting_payout)} note="not yet cash in bank" />
        <Stat label="Supplier cost (COGS)" value={fmt(cost!.cogs)} />
        <Stat label="Orders received" value={counts.filter((x) => !["pending_payment", "payment_failed"].includes(x.status)).reduce((a, x) => a + x.n, 0)} />
        <Stat label="Shipped / delivered" value={`${c("shipped")} / ${c("delivered") + c("completed")}`} />
        <Stat label="On hold" value={c("on_hold")} note="need attention" />
        <Stat label="Active products" value={products!.active} />
        <Stat label="Inventory issues" value={products!.oos + products!.unprofitable} note={`${products!.oos} out of stock · ${products!.unprofitable} unprofitable`} />
        <Stat label="Open / escalated tickets" value={`${tickets!.open} / ${tickets!.escalated}`} />
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card p-5">
          <h2 className="font-medium">Required approvals ({approvals.length})</h2>
          {approvals.length === 0 ? <p className="mt-2 text-sm text-slate/60">Nothing waiting.</p> : approvals.map((a) => (
            <form key={a.id} action={decideApproval} className="mt-3 flex items-center justify-between gap-2 border-t border-stone pt-3 text-sm">
              <input type="hidden" name="id" value={a.id} />
              <span><b>{a.kind}</b>: {a.summary} <span className="text-slate/60">({a.requested_by})</span></span>
              <span className="flex shrink-0 gap-2"><PendingButton name="decision" value="approve" className="btn px-3 py-1" pendingText="Approving…">Approve</PendingButton><PendingButton name="decision" value="reject" className="btn-ghost px-3 py-1" pendingText="Rejecting…">Reject</PendingButton></span>
            </form>
          ))}
        </section>
        <section className="card p-5">
          <h2 className="font-medium">Alerts and business risks ({alerts.length})</h2>
          {alerts.length === 0 ? <p className="mt-2 text-sm text-slate/60">All clear.</p> : alerts.map((a) => (
            <form key={a.id} action={ackAlert} className="mt-2 flex items-start justify-between gap-2 border-t border-stone pt-2 text-sm">
              <input type="hidden" name="id" value={a.id} />
              <span><span className={a.severity === "critical" ? "font-bold text-red-700" : a.severity === "warning" ? "text-maple" : ""}>{a.severity}</span> · {a.message}</span>
              <button className="text-xs text-lake underline">Dismiss</button>
            </form>
          ))}
        </section>
        <section className="card p-5">
          <h2 className="font-medium">Best sellers</h2>
          <table className="mt-2 w-full text-sm"><tbody>{best.map((b) => <tr key={b.title} className="border-t border-stone"><td className="py-1.5">{b.title}</td><td>{b.units} sold</td><td className="text-right">{fmt(b.revenue)}</td></tr>)}</tbody></table>
          <h2 className="mt-6 font-medium">Advertising</h2>
          <p className="mt-1 text-sm text-slate/70">Not connected (phase 7). Spend so far: {fmt(cost!.ads)} · Daily budget {fmt(s.limits.adDailyCents)} · Monthly {fmt(s.limits.adMonthlyCents)}</p>
        </section>
        <section className="card p-5">
          <h2 className="font-medium">Limits and pricing rules</h2>
          <form action={saveLimits} className="mt-3 grid grid-cols-2 gap-3 text-sm">
            {[["supplierDaily", "Supplier spend / day ($)", s.limits.supplierDailyCents / 100], ["supplierPerOrder", "Supplier cost / order ($)", s.limits.supplierPerOrderCents / 100],
              ["adDaily", "Ad budget / day ($)", s.limits.adDailyCents / 100], ["adMonthly", "Ad budget / month ($)", s.limits.adMonthlyCents / 100],
              ["autoRefundMax", "Auto-refund limit ($)", s.limits.autoRefundMaxCents / 100], ["minMargin", "Minimum margin (%)", s.pricing.minMarginPct * 100],
              ["targetMargin", "Target margin (%)", s.pricing.targetMarginPct * 100], ["maxChange", "Max price change (%)", s.pricing.maxPriceChangePct * 100]].map(([k, l, v]) => (
              <label key={k as string}><span className="label">{l}</span><input name={k as string} type="number" step="0.01" min="0" defaultValue={Number(v).toFixed(2)} className="input" /></label>
            ))}
            <button className="btn col-span-2">Save limits</button>
          </form>
        </section>
        <section className="card p-5 lg:col-span-2">
          <h2 className="font-medium">Automated activity log</h2>
          <table className="mt-2 w-full text-xs"><tbody>{log.map((l, i) => (
            <tr key={i} className="border-t border-stone"><td className="py-1 pr-3 text-slate/60">{new Date(l.at).toLocaleString("en-CA")}</td><td className="pr-3">{l.actor}</td><td className="pr-3 font-medium">{l.action}</td><td className="text-slate/60">{l.subject_type} {l.subject_id?.slice(0, 8)}</td></tr>
          ))}</tbody></table>
        </section>
        {s.mode.supplierOrders !== "live" && (
          <section className="card border-maple/40 p-5 lg:col-span-2">
            <h2 className="font-medium text-maple">Test lab (simulated suppliers)</h2>
            <p className="mt-1 text-sm text-slate/70">Change how a simulated supplier behaves, then run the background jobs to watch the system respond.</p>
            <form action={runJobsNow}><button className="btn mt-3">Run background jobs now</button></form>
            <div className="mt-4 grid gap-2 md:grid-cols-2">{sim.map((r) => (
              <form key={r.supplier_code + r.sku} action={setSimBehaviour} className="flex items-center gap-2 text-xs">
                <input type="hidden" name="key" value={`${r.supplier_code}|${r.sku}`} />
                <span className="w-48 truncate">{r.supplier_code} · {r.sku}</span>
                <input name="stock" type="number" defaultValue={r.stock} className="input w-20 py-1" aria-label="stock" />
                <select name="behaviour" defaultValue={r.behaviour} className="input py-1">{["normal", "reject_orders", "delay", "lose_parcel", "api_down"].map((b) => <option key={b}>{b}</option>)}</select>
                <button className="btn-ghost px-2 py-1">Set</button>
              </form>
            ))}</div>
            <h3 className="mt-6 text-sm font-medium">Recent customer and owner messages (simulated, not sent)</h3>
            <table className="mt-2 w-full text-xs"><tbody>{outbox.map((m, i) => <tr key={i} className="border-t border-stone"><td className="py-1 pr-3 text-slate/60">{new Date(m.created_at).toLocaleString("en-CA")}</td><td className="pr-3">{m.template}</td><td className="pr-3">{m.recipient}</td><td>{m.status}</td></tr>)}</tbody></table>
          </section>
        )}
      </div>
    </div>
  );
}
