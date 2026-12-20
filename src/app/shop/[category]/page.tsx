import { notFound } from "next/navigation";
import { listCategories, listProducts } from "@/lib/catalog";
import { ProductCard } from "@/components/ProductCard";

export default async function Category({ params }: { params: Promise<{ category: string }> }) {
  const { category } = await params;
  const cat = (await listCategories()).find((c) => c.slug === category);
  if (!cat) notFound();
  const products = await listProducts(category);
  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <h1 className="font-serif text-3xl text-pine">{cat.name}</h1>
      <p className="mt-2 text-slate/70">{cat.description}</p>
      {products.length === 0 ? <p className="mt-10">New products are on the way.</p> :
        <div className="mt-8 grid grid-cols-2 gap-6 md:grid-cols-4">{products.map((p) => <ProductCard key={p.id} p={p} />)}</div>}
    </div>
  );
}
