import Link from "next/link";
import { brand } from "@/lib/brand";
import { listCategories, listProducts } from "@/lib/catalog";
import { ProductCard } from "@/components/ProductCard";

export default async function Home() {
  const [cats, products] = await Promise.all([listCategories(), listProducts()]);
  return (
    <>
      <section className="bg-pine text-birch">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-16 md:grid-cols-2 md:py-24">
          <div>
            <h1 className="font-serif text-4xl leading-tight md:text-5xl">Useful things for Canadian homes, honestly sold.</h1>
            <p className="mt-4 max-w-md text-birch/80">Practical, well-made essentials chosen for long winters and small spaces. Clear prices in CAD, real delivery dates and returns that are easy.</p>
            <div className="mt-8 flex gap-3">
              <Link href="/shop" className="btn-accent">Shop essentials</Link>
              <Link href="/about" className="inline-flex items-center rounded-md border border-birch/40 px-5 py-2.5 hover:bg-birch/10">Our promise</Link>
            </div>
          </div>
          <ul className="grid gap-3 sm:grid-cols-2">
            {brand.promises.map((p) => (
              <li key={p} className="rounded-lg border border-birch/20 bg-birch/5 p-4 text-sm">{p}</li>
            ))}
          </ul>
        </div>
      </section>
      <section className="mx-auto max-w-6xl px-4 py-14">
        <h2 className="font-serif text-2xl text-pine">Shop by category</h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 md:grid-cols-4">
          {cats.map((c) => (
            <Link key={c.slug} href={`/shop/${c.slug}`} className="card p-5 transition hover:border-pine/40">
              <p className="font-medium text-pine">{c.name}</p>
              <p className="mt-1 text-sm text-slate/70">{c.description}</p>
            </Link>
          ))}
        </div>
      </section>
      <section className="mx-auto max-w-6xl px-4 pb-8">
        <div className="flex items-end justify-between">
          <h2 className="font-serif text-2xl text-pine">Popular right now</h2>
          <Link href="/shop" className="text-sm text-lake hover:underline">See everything</Link>
        </div>
        <div className="mt-6 grid grid-cols-2 gap-6 md:grid-cols-4">
          {products.slice(0, 8).map((p) => <ProductCard key={p.id} p={p} />)}
        </div>
      </section>
    </>
  );
}
