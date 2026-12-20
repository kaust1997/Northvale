import Link from "next/link";
import { ProductCardRow } from "@/lib/catalog";
import { fmt } from "@/lib/money";
import { ProductImage } from "./ProductImage";

export function ProductCard({ p }: { p: ProductCardRow }) {
  const soldOut = p.status !== "active" || p.available_qty <= 0;
  return (
    <Link href={`/products/${p.slug}`} className="group block">
      <div className="relative">
        <ProductImage title={p.title} images={p.images} className="transition group-hover:opacity-90" />
        {soldOut && <span className="absolute left-2 top-2 rounded bg-white/90 px-2 py-0.5 text-xs font-medium text-slate">Sold out</span>}
      </div>
      <div className="mt-3">
        <p className="text-xs uppercase tracking-wide text-slate/60">{p.category_name}</p>
        <h3 className="mt-0.5 font-medium group-hover:underline">{p.title}</h3>
        <p className="mt-1 text-pine">{fmt(p.price_cents)}</p>
      </div>
    </Link>
  );
}
