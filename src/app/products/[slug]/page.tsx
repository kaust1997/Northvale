import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getProduct } from "@/lib/catalog";
import { fmt } from "@/lib/money";
import { ProductImage } from "@/components/ProductImage";
import { addToCart, notifyRestock } from "@/app/actions";

function addBusinessDays(d: Date, n: number) { const x = new Date(d); while (n > 0) { x.setDate(x.getDate() + 1); if (x.getDay() % 6) n--; } return x; }
const day = (d: Date) => d.toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric" });

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const p = await getProduct((await params).slug);
  return p ? { title: p.title, description: p.summary } : {};
}

export default async function ProductPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ notify?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const p = await getProduct(slug);
  if (!p) notFound();
  const v = p.variants[0];
  const available = p.status === "active" && v && (v.available_qty > 0 || v.backorder_allowed);
  const eta = v?.ship_days_max ? `${day(addBusinessDays(new Date(), v.ship_days_min! + 1))} – ${day(addBusinessDays(new Date(), v.ship_days_max + 1))}` : null;
  const jsonLd = { "@context": "https://schema.org", "@type": "Product", name: p.title, description: p.summary,
    offers: { "@type": "Offer", priceCurrency: "CAD", price: (v.price_cents / 100).toFixed(2), availability: available ? "https://schema.org/InStock" : "https://schema.org/OutOfStock" } };
  return (
    <div className="mx-auto grid max-w-6xl gap-10 px-4 py-10 md:grid-cols-2">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <ProductImage title={p.title} images={p.images} />
      <div>
        <p className="text-sm uppercase tracking-wide text-slate/60">{p.category_name}</p>
        <h1 className="mt-1 font-serif text-3xl text-pine">{p.title}</h1>
        <p className="mt-3 text-2xl">{fmt(v.price_cents)} <span className="text-sm text-slate/60">CAD, plus applicable tax</span></p>
        <p className="mt-4 text-slate/80">{p.summary}</p>
        {available ? (
          <form action={addToCart} className="mt-6 flex gap-3">
            <input type="hidden" name="variantId" value={v.id} />
            <label className="sr-only" htmlFor="qty">Quantity</label>
            <select id="qty" name="qty" className="input w-20">{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select>
            <button className="btn flex-1">Add to cart</button>
          </form>
        ) : (
          <div className="card mt-6 p-4">
            <p className="font-medium">Currently sold out</p>
            {sp.notify ? <p className="mt-2 text-sm text-pine">Thanks — we&apos;ll email you once when it&apos;s back. No other emails.</p> : (
              <form action={notifyRestock} className="mt-3 flex gap-2">
                <input type="hidden" name="variantId" value={v.id} /><input type="hidden" name="back" value={`/products/${p.slug}`} />
                <input name="email" type="email" required placeholder="Email me when it's back" className="input" />
                <button className="btn-ghost shrink-0">Notify me</button>
              </form>
            )}
          </div>
        )}
        {available && eta && <p className="mt-4 text-sm">Estimated delivery: <strong>{eta}</strong> <span className="text-slate/60">(based on current supplier and carrier times)</span></p>}
        {v.available_qty === 0 && v.backorder_allowed && <p className="mt-2 text-sm text-maple">Backorder: {v.backorder_note ?? "ships when restocked; we'll email you the date and you can cancel any time before it ships."}</p>}
        <ul className="mt-6 space-y-1 text-sm text-slate/80">
          <li>Free shipping in Canada on orders over $75</li>
          <li>30-day returns on unused items</li>
        </ul>
        <div className="prose-nv mt-8 whitespace-pre-line">
          <h2>Details</h2>
          <p>{p.description}</p>
          {Object.keys(p.specs).length > 0 && (<>
            <h2>Specifications</h2>
            <table className="w-full text-sm"><tbody>{Object.entries(p.specs).map(([k, val]) => (
              <tr key={k} className="border-b border-stone"><th className="py-2 pr-4 text-left font-medium">{k}</th><td className="py-2">{val}</td></tr>
            ))}</tbody></table>
          </>)}
        </div>
      </div>
    </div>
  );
}
