import { ActionForm } from "@/components/Forms";
import { lookupOrder } from "@/app/actions";
export const metadata = { title: "Track your order" };
export default function Track() {
  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <h1 className="font-serif text-3xl text-pine">Track your order</h1>
      <p className="mt-2 text-sm text-slate/70">Enter the order number from your confirmation email and the email you used at checkout.</p>
      <div className="mt-6"><ActionForm action={lookupOrder} submit="Find my order">
        <div><label className="label" htmlFor="number">Order number</label><input id="number" name="number" required placeholder="NV-1001" className="input uppercase" /></div>
        <div><label className="label" htmlFor="email">Email</label><input id="email" name="email" type="email" required className="input" /></div>
      </ActionForm></div>
    </div>
  );
}
