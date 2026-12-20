"use client";
import { startTransition, useActionState, useState } from "react";
import Link from "next/link";
import { checkout } from "@/app/actions";

const fmt = (c: number) => new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(c / 100);
const HST: Record<string, number> = { ON: 0.13, NB: 0.15, NL: 0.15, PE: 0.15, NS: 0.14 };

export function CheckoutForm(props: { checkoutKey: string; email?: string; testMode: boolean; signedIn: boolean; items: { title: string; qty: number; lineCents: number }[]; subtotal: number; shipping: number; provinces: Record<string, string> }) {
  const [state, action, pending] = useActionState(checkout, {});
  const [prov, setProv] = useState("");
  // Submitting via onSubmit (not the action prop) keeps what the customer typed if payment is declined.
  // Display estimate only; the server recalculates tax authoritatively.
  const taxRate = prov ? (HST[prov] ?? 0.05) : 0;
  const tax = Math.round((props.subtotal + props.shipping) * taxRate);
  return (
    <form className="mt-6 grid gap-8 md:grid-cols-5" onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); startTransition(() => action(fd)); }}>
      <input type="hidden" name="checkoutKey" value={state?.newKey ?? props.checkoutKey} />
      <div className="space-y-6 md:col-span-3">
        <fieldset className="card space-y-4 p-5">
          <legend className="px-1 font-medium">Contact</legend>
          {props.email ? <p className="text-sm">Signed in as {props.email}</p> : (
            <div><label className="label" htmlFor="email">Email</label><input id="email" name="email" type="email" required autoComplete="email" className="input" /></div>
          )}
          {props.signedIn && <label className="flex gap-2 text-sm"><input type="checkbox" name="marketing" /> Email me about new products and offers. You can unsubscribe at any time.</label>}
        </fieldset>
        <fieldset className="card grid gap-4 p-5 sm:grid-cols-2">
          <legend className="px-1 font-medium">Shipping address (Canada)</legend>
          <div className="sm:col-span-2"><label className="label" htmlFor="name">Full name</label><input id="name" name="name" required autoComplete="name" className="input" /></div>
          <div className="sm:col-span-2"><label className="label" htmlFor="line1">Address</label><input id="line1" name="line1" required autoComplete="address-line1" className="input" /></div>
          <div className="sm:col-span-2"><label className="label" htmlFor="line2">Apartment, suite (optional)</label><input id="line2" name="line2" autoComplete="address-line2" className="input" /></div>
          <div><label className="label" htmlFor="city">City</label><input id="city" name="city" required autoComplete="address-level2" className="input" /></div>
          <div><label className="label" htmlFor="province">Province / territory</label>
            <select id="province" name="province" required className="input" value={prov} onChange={(e) => setProv(e.target.value)}>
              <option value="">Select…</option>
              {Object.entries(props.provinces).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></div>
          <div><label className="label" htmlFor="postal">Postal code</label><input id="postal" name="postal" required autoComplete="postal-code" className="input uppercase" placeholder="A1A 1A1" /></div>
        </fieldset>
        <fieldset className="card space-y-3 p-5">
          <legend className="px-1 font-medium">Payment</legend>
          {props.testMode ? (<>
            <p className="text-sm text-slate/70">Test mode: no card is needed and nothing is charged. Choose what the simulated payment should do.</p>
            {[["success", "Payment succeeds"], ["decline", "Card is declined"], ["insufficient_funds", "Insufficient funds"], ["fraudulent", "Payment succeeds but is flagged as high risk"]].map(([v, l], i) => (
              <label key={v} className="flex gap-2 text-sm"><input type="radio" name="simScenario" value={v} defaultChecked={i === 0} /> {l}</label>
            ))}
          </>) : <p className="text-sm">You&apos;ll be taken to our secure payment provider to pay. We never see or store your card number.</p>}
        </fieldset>
      </div>
      <aside className="card h-fit space-y-2 p-5 md:col-span-2">
        <p className="font-medium">Order summary</p>
        {props.items.map((i) => <div key={i.title} className="flex justify-between text-sm"><span>{i.title} × {i.qty}</span><span>{fmt(i.lineCents)}</span></div>)}
        <hr className="border-stone" />
        <div className="flex justify-between text-sm"><span>Subtotal</span><span>{fmt(props.subtotal)}</span></div>
        <div className="flex justify-between text-sm"><span>Shipping</span><span>{props.shipping ? fmt(props.shipping) : "Free"}</span></div>
        <div className="flex justify-between text-sm"><span>{prov ? (HST[prov] ? "HST" : "GST") : "Tax"}</span><span>{prov ? fmt(tax) : "Select province"}</span></div>
        <div className="flex justify-between pt-2 font-medium"><span>Total (CAD)</span><span>{fmt(props.subtotal + props.shipping + tax)}</span></div>
        {state?.error && <p role="alert" data-testid="checkout-error" className="rounded-md bg-maple/10 p-3 text-sm text-maple">{state.error}</p>}
        <button className="btn mt-3 w-full" disabled={pending}>{pending ? "Placing order…" : "Place order"}</button>
        <p className="text-xs text-slate/60">By placing your order you agree to our <Link href="/policies/terms" className="underline">terms</Link> and <Link href="/policies/returns" className="underline">return policy</Link>.</p>
      </aside>
    </form>
  );
}
