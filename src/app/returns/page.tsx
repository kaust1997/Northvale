import { ActionForm } from "@/components/Forms";
import { startReturn } from "@/app/actions";
export const metadata = { title: "Start a return" };
export default function Returns() {
  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <h1 className="font-serif text-3xl text-pine">Start a return</h1>
      <p className="mt-2 text-sm text-slate/70">Unused items can be returned within 30 days of delivery. Damaged, defective or wrong items are always covered — we&apos;ll make it right.</p>
      <div className="mt-6"><ActionForm action={startReturn} submit="Request return" success="Got it. We've received your return request and will email instructions within one business day.">
        <div><label className="label" htmlFor="number">Order number</label><input id="number" name="number" required className="input uppercase" /></div>
        <div><label className="label" htmlFor="email">Email used at checkout</label><input id="email" name="email" type="email" required className="input" /></div>
        <div><label className="label" htmlFor="reason">Reason</label><select id="reason" name="reason" className="input">
          <option value="changed_mind">Changed my mind</option><option value="damaged">Arrived damaged</option><option value="defective">Defective</option>
          <option value="wrong_item">Wrong item</option><option value="not_as_described">Not as described</option></select></div>
        <div><label className="label" htmlFor="details">Details (optional)</label><textarea id="details" name="details" rows={4} className="input" /></div>
      </ActionForm></div>
    </div>
  );
}
