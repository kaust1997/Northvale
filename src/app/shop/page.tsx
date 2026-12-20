import { listProducts } from "@/lib/catalog";
import { ProductCard } from "@/components/ProductCard";
export const metadata = { title: "Shop all" };
export default async function Shop() {
  const products = await listProducts();
  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <h1 className="font-serif text-3xl text-pine">Shop all</h1>
      <div className="mt-8 grid grid-cols-2 gap-6 md:grid-cols-4">{products.map((p) => <ProductCard key={p.id} p={p} />)}</div>
    </div>
  );
}
