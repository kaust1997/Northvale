import { redirect } from "next/navigation";
import { ActionForm } from "@/components/Forms";
import { ownerIsSetUp } from "@/lib/owner";
import { adminLogin } from "../actions";
export const metadata = { title: "Owner sign in", robots: { index: false } };
export default async function AdminLogin() {
  if (!(await ownerIsSetUp())) redirect("/admin/setup");
  return (
    <div className="mx-auto max-w-sm px-4 py-16">
      <h1 className="font-serif text-2xl text-pine">Owner sign in</h1>
      <p className="mt-1 text-sm text-slate/70">Password and authenticator code required.</p>
      <div className="mt-6"><ActionForm action={adminLogin} submit="Sign in">
        <div><label className="label" htmlFor="password">Password</label><input id="password" name="password" type="password" required autoComplete="current-password" className="input" /></div>
        <div><label className="label" htmlFor="code">6-digit code</label><input id="code" name="code" inputMode="numeric" pattern="[0-9]{6}" required autoComplete="one-time-code" className="input" /></div>
      </ActionForm></div>
    </div>
  );
}
