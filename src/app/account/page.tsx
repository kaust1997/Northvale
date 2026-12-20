import Link from "next/link";
import { redirect } from "next/navigation";
import { currentCustomer } from "@/lib/auth";
import { q } from "@/lib/db";
import { fmt } from "@/lib/money";
import { signOut } from "@/app/actions";
export const metadata = { title: "Your account" };

export default async function Account() {
  const me = await currentCustomer();
  if (!me) redirect("/account/login");
  const orders = await q<{ number: string; created_at: Date; status: string; total_cents: number }>("SELECT number, created_at, status, total_cents FROM orders WHERE customer_id=$1 ORDER BY created_at DESC", [me.id]);
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <div className="flex items-center justify-between">
        <h1 className="font-serif text-3xl text-pine">Hi{me.name ? `, ${me.name}` : ""}</h1>
        <form action={signOut}><button className="btn-ghost text-sm">Sign out</button></form>
      </div>
      <p className="mt-1 text-sm text-slate/70">{me.email} · Marketing emails: {me.marketing_consent ? "subscribed" : "not subscribed"}</p>
      <h2 className="mt-8 font-medium">Your orders</h2>
      {orders.length === 0 ? <p className="mt-2 text-sm">No orders yet.</p> : (
        <ul className="mt-3 divide-y divide-stone rounded-xl border border-stone bg-white">
          {orders.map((o) => (
            <li key={o.number}><Link href={`/orders/${o.number}`} className="flex justify-between p-4 hover:bg-birch">
              <span><strong>{o.number}</strong> <span className="text-sm text-slate/60">· {new Date(o.created_at).toLocaleDateString("en-CA")}</span></span>
              <span className="text-sm">{o.status.replace(/_/g, " ")} · {fmt(o.total_cents)}</span>
            </Link></li>
          ))}
        </ul>
      )}
      <p className="mt-8 text-sm text-slate/70">To download or delete your personal data, <Link href="/contact" className="text-lake underline">contact us</Link>. We respond within 30 days as required by Canadian privacy law.</p>
    </div>
  );
}
