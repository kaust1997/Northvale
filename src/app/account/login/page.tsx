import Link from "next/link";
import { ActionForm } from "@/components/Forms";
import { login } from "@/app/actions";
export const metadata = { title: "Sign in" };
export default function Login() {
  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <h1 className="font-serif text-3xl text-pine">Sign in</h1>
      <div className="mt-6"><ActionForm action={login} submit="Sign in">
        <div><label className="label" htmlFor="email">Email</label><input id="email" name="email" type="email" required autoComplete="email" className="input" /></div>
        <div><label className="label" htmlFor="password">Password</label><input id="password" name="password" type="password" required autoComplete="current-password" className="input" /></div>
      </ActionForm></div>
      <p className="mt-6 text-sm">New here? <Link href="/account/register" className="text-lake underline">Create an account</Link>. You can also check out as a guest.</p>
    </div>
  );
}
