"use client";
import { startTransition, useActionState } from "react";
import { setupStep1, setupStep2, SetupState } from "./actions";

export function SetupForm() {
  const [s1, run1, p1] = useActionState(setupStep1, { step: 1 } as SetupState);
  const [s2, run2, p2] = useActionState(setupStep2, s1);
  const submit = (fn: (f: FormData) => void) => (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); const fd = new FormData(e.currentTarget); startTransition(() => fn(fd)); };
  if (s1.step === 1) return (
    <form onSubmit={submit(run1)} className="space-y-4">
      <div><label className="label" htmlFor="token">Setup code</label><input id="token" name="token" required autoComplete="off" className="input font-mono" />
        <p className="mt-1 text-xs text-slate/60">In Render, open northvale-web → Environment, and copy the value of SETUP_TOKEN.</p></div>
      <div><label className="label" htmlFor="password">Choose a password (12+ characters)</label><input id="password" name="password" type="password" minLength={12} required autoComplete="new-password" className="input" /></div>
      <div><label className="label" htmlFor="confirm">Type it again</label><input id="confirm" name="confirm" type="password" minLength={12} required autoComplete="new-password" className="input" /></div>
      {s1.error && <p role="alert" className="rounded-md bg-maple/10 p-3 text-sm text-maple">{s1.error}</p>}
      <button className="btn w-full" disabled={p1}>{p1 ? "Please wait…" : "Continue"}</button>
    </form>
  );
  const st = s2.qr ? s2 : s1;
  return (
    <form onSubmit={submit(run2)} className="space-y-4">
      <p className="text-sm">Scan this with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, Authy…).</p>
      {/* eslint-disable-next-line @next/next/no-img-element -- data URL QR code */}
      <img src={st.qr} alt="Authenticator QR code" className="mx-auto rounded border border-stone" width={220} height={220} />
      <p className="text-center text-xs text-slate/60">Can&apos;t scan? Enter this key manually: <span className="font-mono break-all">{st.secret}</span></p>
      <div><label className="label" htmlFor="code">Enter the 6-digit code the app shows</label><input id="code" name="code" inputMode="numeric" pattern="[0-9]{6}" required autoComplete="one-time-code" className="input text-center text-lg tracking-widest" /></div>
      {s2.error && <p role="alert" className="rounded-md bg-maple/10 p-3 text-sm text-maple">{s2.error}</p>}
      <button className="btn w-full" disabled={p2}>{p2 ? "Checking…" : "Finish setup"}</button>
    </form>
  );
}
