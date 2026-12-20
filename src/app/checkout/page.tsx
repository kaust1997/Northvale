import crypto from "node:crypto";
import { redirect } from "next/navigation";
import { readCart } from "@/lib/cart";
import { quote } from "@/lib/engine/orders";
import { PROVINCES } from "@/lib/engine/tax";
import { getSettings } from "@/lib/controls";
import { currentCustomer } from "@/lib/auth";
import { CheckoutForm } from "./form";
export const metadata = { title: "Checkout" };

export default async function Checkout() {
  const cart = await readCart();
  if (!cart.length) redirect("/cart");
  const [s, me] = await Promise.all([getSettings(), currentCustomer()]);
  const qt = await quote(cart, null, s);
  // Per-render idempotency key: double-clicks and refreshes of the same form can only create one order.
  const checkoutKey = crypto.randomUUID();
  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <h1 className="font-serif text-3xl text-pine">Checkout</h1>
      <CheckoutForm checkoutKey={checkoutKey} email={me?.email} testMode={s.mode.payments !== "live"} items={qt.items.map((i) => ({ title: i.title, qty: i.qty, lineCents: i.lineCents }))}
        subtotal={qt.subtotal} shipping={qt.shipping} provinces={PROVINCES} signedIn={!!me} />
    </div>
  );
}
