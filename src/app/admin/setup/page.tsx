import { redirect } from "next/navigation";
import { ownerIsSetUp } from "@/lib/owner";
import { SetupForm } from "./form";
export const metadata = { title: "Owner setup", robots: { index: false } };
export default async function Setup() {
  // The page locks itself for good once an owner exists.
  if (await ownerIsSetUp()) redirect("/admin/login");
  const ready = (process.env.SETUP_TOKEN ?? "").length >= 16 && (process.env.APP_SECRET ?? "").length >= 16;
  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <h1 className="font-serif text-2xl text-pine">Set up your owner account</h1>
      <p className="mt-1 text-sm text-slate/70">This page works once. After you finish, it locks and you sign in with your password and authenticator code.</p>
      <div className="card mt-6 p-5">{ready ? <SetupForm /> : <p className="text-sm text-maple">Setup isn&apos;t available: SETUP_TOKEN and APP_SECRET must be set on the server (Render creates them automatically from render.yaml).</p>}</div>
    </div>
  );
}
