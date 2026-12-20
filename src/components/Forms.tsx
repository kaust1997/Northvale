"use client";
import { startTransition, useActionState } from "react";
import { useFormStatus } from "react-dom";

type Action = (s: { error?: string; ok?: boolean }, f: FormData) => Promise<{ error?: string; ok?: boolean }>;
export function ActionForm({ action, children, submit, success, className = "space-y-4" }: { action: Action; children: React.ReactNode; submit: string; success?: string; className?: string }) {
  const [state, run, pending] = useActionState(action, {});
  if (state?.ok && success) return <p className="card p-5 text-pine">{success}</p>;
  return (
    <form className={className} onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); startTransition(() => run(fd)); }}>
      {children}
      {state?.error && <p role="alert" className="rounded-md bg-maple/10 p-3 text-sm text-maple">{state.error}</p>}
      <button className="btn" disabled={pending}>{pending ? "Please wait…" : submit}</button>
    </form>
  );
}

/** Submit button that shows it is working while its form's server action runs. */
export function PendingButton({ children, pendingText = "Working…", className = "btn", name, value }: { children: React.ReactNode; pendingText?: string; className?: string; name?: string; value?: string }) {
  const { pending, data } = useFormStatus();
  const mine = pending && (!name || data?.get(name) === value);
  return <button className={className} name={name} value={value} disabled={pending}>{mine ? pendingText : children}</button>;
}
