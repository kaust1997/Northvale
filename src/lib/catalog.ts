import { q, one } from "./db";

export type ProductCardRow = { id: number; slug: string; title: string; summary: string; images: { url: string; alt: string }[]; price_cents: number; compare_at_cents: number | null; available_qty: number; status: string; category_slug: string; category_name: string };

const base = `SELECT p.id, p.slug, p.title, p.summary, p.images, p.status, c.slug AS category_slug, c.name AS category_name,
  (SELECT min(price_cents) FROM variants v WHERE v.product_id=p.id AND v.active) AS price_cents,
  (SELECT max(compare_at_cents) FROM variants v WHERE v.product_id=p.id AND v.active) AS compare_at_cents,
  (SELECT COALESCE(sum(available_qty),0)::int FROM variants v WHERE v.product_id=p.id AND v.active) AS available_qty
  FROM products p JOIN categories c ON c.id=p.category_id`;

export const listProducts = (categorySlug?: string) =>
  q<ProductCardRow>(`${base} WHERE p.status IN ('active','paused') ${categorySlug ? "AND c.slug=$1" : ""} ORDER BY (p.status='active') DESC, p.created_at`, categorySlug ? [categorySlug] : []);

export const listCategories = () => q<{ slug: string; name: string; description: string }>("SELECT slug, name, description FROM categories ORDER BY sort");

export async function getProduct(slug: string) {
  const p = await one<ProductCardRow & { description: string; specs: Record<string, string>; is_sample: boolean }>(`SELECT * FROM (${base}) x JOIN products p2 ON p2.id=x.id WHERE x.slug=$1 AND x.status IN ('active','paused')`, [slug]);
  if (!p) return null;
  const variants = await q<{ id: number; name: string; price_cents: number; available_qty: number; backorder_allowed: boolean; backorder_note: string | null; ship_days_min: number | null; ship_days_max: number | null }>(
    `SELECT v.id, v.name, v.price_cents, v.available_qty, v.backorder_allowed, v.backorder_note,
      (SELECT min(o.ship_days_min) FROM supplier_offers o JOIN suppliers s ON s.id=o.supplier_id WHERE o.variant_id=v.id AND s.approved AND o.stock_qty>0) AS ship_days_min,
      (SELECT min(o.ship_days_max) FROM supplier_offers o JOIN suppliers s ON s.id=o.supplier_id WHERE o.variant_id=v.id AND s.approved AND o.stock_qty>0) AS ship_days_max
     FROM variants v WHERE v.product_id=$1 AND v.active ORDER BY v.price_cents`, [p.id]);
  return { ...p, variants };
}
