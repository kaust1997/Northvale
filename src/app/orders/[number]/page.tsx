import { notFound } from "next/navigation";
import { one, q } from "@/lib/db";
import { currentCustomer } from "@/lib/auth";
import { fmt } from "@/lib/money";

const STEPS = [["paid", "Payment confirmed"], ["supplier_confirmed", "Preparing"], ["shipped", "Shipped"], ["delivered", "Delivered"]] as const;
const RANK: Record<string, number> = { paid: 0, on_hold: 0, submitted: 0, supplier_confirmed: 1, shipped: 2, delivered: 3, completed: 3 };

export const metadata = { title: "Order status", robots: { index: false } };

export default async function OrderPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ t?: string; new?: string }> }) {
  const { number } = await params;
  const { t, new: isNew } = await searchParams;
  const me = await currentCustomer();
  // Access: the secret link token, or the signed-in owner of the order.
  const o = await one<Record<string, never>>("SELECT * FROM orders WHERE number=$1 AND (lookup_token=$2 OR customer_id=$3)", [number, t ?? "", me?.id ?? null]);
  if (!o) notFound();
  const [items, events, ships] = await Promise.all([
    q<{ title: string; qty: number; unit_price_cents: number }>("SELECT title, qty, unit_price_cents FROM order_items WHERE order_id=$1", [o.id]),
    q<{ at: Date; message: string }>("SELECT at, message FROM order_events WHERE order_id=$1 AND NOT internal ORDER BY at DESC", [o.id]),
    q<{ carrier: string; tracking_number: string; tracking_url: string; eta: string; last_event: string }>("SELECT carrier, tracking_number, tracking_url, eta, last_event FROM supplier_orders WHERE order_id=$1 AND tracking_number IS NOT NULL", [o.id]),
  ]);
  const rank = RANK[o.status as string] ?? -1;
  const taxLines = o.tax_breakdown as unknown as { name: string; cents: number }[];
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      {isNew && <p className="card mb-6 border-pine/30 bg-pine/5 p-4 text-pine">Thank you! Your order is placed. A confirmation email is on its way to {o.email}. Bookmark this page to track your order.</p>}
      <h1 className="font-serif text-3xl text-pine">Order {o.number}</h1>
      <p className="mt-1 text-sm text-slate/70">Placed {new Date(o.created_at).toLocaleString("en-CA")}{o.is_test ? " · Test order" : ""}</p>
      {["payment_failed", "cancelled", "refunded", "partially_refunded"].includes(o.status) ? (
        <p className="card mt-6 p-4">Status: <strong>{String(o.status).replace("_", " ")}</strong></p>
      ) : (
        <ol className="mt-8 grid grid-cols-4 gap-2 text-center text-xs sm:text-sm">
          {STEPS.map(([k, label], i) => (
            <li key={k}><div className={`mx-auto mb-2 h-2 rounded-full ${i <= rank ? "bg-pine" : "bg-stone"}`} />{label}</li>
          ))}
        </ol>
      )}
      {ships.map((s) => (
        <div key={s.tracking_number} className="card mt-6 p-4 text-sm">
          <p><strong>{s.carrier}</strong> · Tracking {s.tracking_url?.startsWith("http") ? <a className="text-lake underline" href={s.tracking_url}>{s.tracking_number}</a> : s.tracking_number}</p>
          {s.eta && <p className="mt-1">Estimated delivery: {new Date(s.eta).toLocaleDateString("en-CA", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" })}</p>}
          {s.last_event && <p className="mt-1 text-slate/70">Latest: {s.last_event}</p>}
        </div>
      ))}
      <div className="card mt-6 p-5">
        <h2 className="font-medium">Updates</h2>
        <ul className="mt-3 space-y-3 text-sm">{events.map((e, i) => <li key={i}><span className="text-slate/60">{new Date(e.at).toLocaleString("en-CA")}</span><br />{e.message}</li>)}</ul>
      </div>
      <div className="card mt-6 space-y-1 p-5 text-sm">
        {items.map((i) => <div key={i.title} className="flex justify-between"><span>{i.title} × {i.qty}</span><span>{fmt(i.unit_price_cents * i.qty)}</span></div>)}
        <hr className="my-2 border-stone" />
        <div className="flex justify-between"><span>Shipping</span><span>{fmt(o.shipping_cents)}</span></div>
        {taxLines.map((l) => <div key={l.name} className="flex justify-between"><span>{l.name}</span><span>{fmt(l.cents)}</span></div>)}
        <div className="flex justify-between font-medium"><span>Total</span><span>{fmt(o.total_cents)} CAD</span></div>
        <p className="pt-2 text-slate/70">Shipping to {o.ship_name}, {o.ship_city}, {o.ship_province} {o.ship_postal}</p>
      </div>
      <p className="mt-6 text-sm">Need help? <a href={`/contact?order=${o.number}`} className="text-lake underline">Contact us</a> or <a href="/returns" className="text-lake underline">start a return</a>.</p>
    </div>
  );
}
