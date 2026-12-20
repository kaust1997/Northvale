import Link from "next/link";
import { readCart } from "@/lib/cart";
import { quote } from "@/lib/engine/orders";
import { fmt } from "@/lib/money";
import { updateCart } from "@/app/actions";
export const metadata = { title: "Cart" };

export default async function Cart() {
  const cart = await readCart();
  const qt = await quote(cart, null);
  return (
    <div className="mx-auto max-w-4xl px-4 py-10">
      <h1 className="font-serif text-3xl text-pine">Your cart</h1>
      {qt.items.length === 0 ? (
        <p className="mt-6">Your cart is empty. <Link href="/shop" className="text-lake underline">Browse the shop</Link>.</p>
      ) : (
        <div className="mt-6 grid gap-8 md:grid-cols-3">
          <ul className="space-y-4 md:col-span-2">
            {qt.items.map((i) => (
              <li key={i.variantId} className="card flex items-center justify-between gap-4 p-4">
                <div>
                  <p className="font-medium">{i.title}</p>
                  <p className="text-sm text-slate/70">{fmt(i.unitCents)} each</p>
                  {!i.purchasable && <p className="text-sm text-maple">No longer available — please remove it to check out.</p>}
                </div>
                <form action={updateCart} className="flex items-center gap-2">
                  <input type="hidden" name="variantId" value={i.variantId} />
                  <select name="qty" defaultValue={i.qty} className="input w-20">{Array.from({ length: 11 }, (_, n) => <option key={n} value={n}>{n === 0 ? "Remove" : n}</option>)}</select>
                  <button className="btn-ghost text-sm">Update</button>
                </form>
              </li>
            ))}
          </ul>
          <div className="card h-fit p-5">
            <div className="flex justify-between"><span>Subtotal</span><span>{fmt(qt.subtotal)}</span></div>
            <div className="mt-2 flex justify-between text-sm"><span>Shipping</span><span>{qt.shipping ? fmt(qt.shipping) : "Free"}</span></div>
            <p className="mt-2 text-sm text-slate/60">Tax is calculated at checkout from your province.</p>
            {qt.items.every((i) => i.purchasable) ? <Link href="/checkout" className="btn mt-5 w-full">Check out</Link> : <p className="mt-5 text-sm text-maple">Remove unavailable items to continue.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
