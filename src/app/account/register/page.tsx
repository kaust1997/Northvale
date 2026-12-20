import { ActionForm } from "@/components/Forms";
import { register } from "@/app/actions";
export const metadata = { title: "Create account" };
export default function Register() {
  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <h1 className="font-serif text-3xl text-pine">Create an account</h1>
      <p className="mt-2 text-sm text-slate/70">Track orders and start returns in one place.</p>
      <div className="mt-6"><ActionForm action={register} submit="Create account">
        <div><label className="label" htmlFor="name">Name</label><input id="name" name="name" autoComplete="name" className="input" /></div>
        <div><label className="label" htmlFor="email">Email</label><input id="email" name="email" type="email" required autoComplete="email" className="input" /></div>
        <div><label className="label" htmlFor="password">Password (10+ characters)</label><input id="password" name="password" type="password" minLength={10} required autoComplete="new-password" className="input" /></div>
        <label className="flex gap-2 text-sm"><input type="checkbox" name="marketing" /> Yes, email me about new products and offers. I can unsubscribe at any time.</label>
      </ActionForm></div>
    </div>
  );
}
