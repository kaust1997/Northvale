import { ActionForm } from "@/components/Forms";
import { contact } from "@/app/actions";
import { brand } from "@/lib/brand";
export const metadata = { title: "Contact us" };
export default async function Contact({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const { order } = await searchParams;
  return (
    <div className="mx-auto grid max-w-5xl gap-10 px-4 py-12 md:grid-cols-2">
      <div>
        <h1 className="font-serif text-3xl text-pine">Contact us</h1>
        <p className="mt-3 text-slate/80">We answer every message. Our assistant replies to most questions within minutes, any time of day, and a person on our team handles anything it can&apos;t resolve within one business day.</p>
        <p className="mt-4 text-sm">Email: <a className="text-lake underline" href={`mailto:${brand.supportEmail}`}>{brand.supportEmail}</a></p>
      </div>
      <ActionForm action={contact} submit="Send message" success="Thanks — your message is in. You'll get an email confirmation with your ticket number.">
        <div><label className="label" htmlFor="email">Your email</label><input id="email" name="email" type="email" required className="input" /></div>
        <div><label className="label" htmlFor="order">Order number (optional)</label><input id="order" name="order" defaultValue={order} className="input uppercase" /></div>
        <div><label className="label" htmlFor="topic">Topic</label><select id="topic" name="topic" className="input">
          <option value="order">An order</option><option value="product">A product question</option><option value="return">Returns</option><option value="privacy">Privacy / my data</option><option value="general">Something else</option></select></div>
        <div><label className="label" htmlFor="subject">Subject</label><input id="subject" name="subject" className="input" /></div>
        <div><label className="label" htmlFor="message">Message</label><textarea id="message" name="message" rows={5} required className="input" /></div>
      </ActionForm>
    </div>
  );
}
