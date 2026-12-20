import { notFound } from "next/navigation";
import { policies } from "@/lib/policies";
import { getSettings } from "@/lib/controls";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const p = policies[(await params).slug];
  return p ? { title: p.title } : {};
}
export default async function Policy({ params }: { params: Promise<{ slug: string }> }) {
  const p = policies[(await params).slug];
  if (!p) notFound();
  const s = await getSettings();
  return (
    <div className="prose-nv mx-auto max-w-2xl px-4 py-12">
      {s.mode.payments !== "live" && <p className="rounded-md bg-stone p-3 text-sm">Draft for review: this policy must be checked by a Canadian lawyer and completed with the business&apos;s legal details before launch.</p>}
      <h1 className="mt-4 font-serif text-3xl text-pine">{p.title}</h1>
      <p className="text-sm text-slate/60">Last updated {p.updated}</p>
      {p.sections.map(([h, ps]) => (<section key={h}><h2>{h}</h2>{ps.map((t, i) => <p key={i}>{t}</p>)}</section>))}
    </div>
  );
}
