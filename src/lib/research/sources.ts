import { q } from "../db";
import { CandidateSource, DemandSource, RawCandidate } from "./types";
import { cjSearch, cjDetail, cjFreight, usdToCad, toCents } from "../adapters/suppliers/cj";

/** TEST MODE: simulated supplier marketplace with realistic variety (good, saturated, risky, slow, low-margin). */
export const simulatedMarket: CandidateSource = {
  name: "simulated-market",
  available: () => true,
  async find(keyword, categorySlug) {
    const rows = await q<{ product_id: string; supplier_code: string; title: string; keyword: string; category_slug: string; cost_cents: number; shipping_cents: number; ship_days_min: number; ship_days_max: number; stock: number; listed_count: number; rating: string | null; review_count: number; competitor_price_cents: number | null; trend: number[]; facts: Record<string, string> }>(
      "SELECT * FROM sim_market WHERE category_slug=$1 AND (keyword=$2 OR title ILIKE '%' || $2 || '%')", [categorySlug, keyword]);
    return rows.map((r) => ({
      supplierCode: r.supplier_code, supplierProductId: r.product_id, supplierVariantId: `${r.product_id}-v1`, title: r.title, categorySlug: r.category_slug, keyword: r.keyword,
      costCents: r.cost_cents, shippingCents: r.shipping_cents, shipDaysMin: r.ship_days_min, shipDaysMax: r.ship_days_max, stockQty: r.stock,
      images: [], facts: r.facts,
      signals: { trend: r.trend, listedCount: r.listed_count, rating: r.rating ? Number(r.rating) : undefined, reviewCount: r.review_count, competitorPriceCents: r.competitor_price_cents ?? undefined, sources: ["simulated-market"] },
    }));
  },
};

/** CJdropshipping catalogue: popular products by number of stores listing them. Needs CJ_API_KEY. */
export const cjCatalog: CandidateSource = {
  name: "cjdropshipping",
  available: () => !!process.env.CJ_API_KEY,
  async find(keyword, categorySlug, skip = () => {}) {
    const all = await cjSearch(keyword);
    if (!all.length) skip(`CJ search returned no products for "${keyword}"`);
    const items = all.slice(0, Number(process.env.CJ_ITEMS_PER_KEYWORD ?? 8));
    const out: RawCandidate[] = [];
    for (const it of items) {
      let d: Awaited<ReturnType<typeof cjDetail>> | null = null;
      try { d = await cjDetail(it.id); } catch (e) { skip(`product details failed: ${(e as Error).message}`); continue; }
      const v = d?.variants?.[0];
      if (!d || !v) { skip("no variants listed"); continue; }
      const freight = await cjFreight(v.vid).catch((e) => { skip(`shipping quote failed: ${(e as Error).message}`); return null; });
      if (!freight) { skip("no shipping option to Canada"); continue; } // no verified shipping to Canada: skip rather than guess
      const facts: Record<string, string> = {};
      if (d.materialNameEn) facts.Material = d.materialNameEn;
      if (v.variantWeight) facts["Weight"] = `${v.variantWeight} g`;
      if (v.variantLength && v.variantWidth && v.variantHeight) facts["Package size"] = `${v.variantLength} × ${v.variantWidth} × ${v.variantHeight} mm`;
      if (v.variantNameEn) facts["Variant"] = v.variantNameEn;
      out.push({
        supplierCode: "cj", supplierProductId: d.pid, supplierVariantId: v.vid, title: d.productNameEn, categorySlug, keyword,
        costCents: usdToCad(toCents(v.variantSellPrice ?? it.sellPrice)), shippingCents: freight.cents, shipDaysMin: freight.min, shipDaysMax: freight.max,
        stockQty: Number(it.warehouseInventoryNum ?? 0),
        images: (d.productImageSet ?? [it.bigImage]).slice(0, 6).map((url) => ({ url, alt: d.productNameEn, source: "cjdropshipping" })),
        facts, signals: { listedCount: it.listedNum, sources: ["cjdropshipping"] },
      });
    }
    return out;
  },
};

/**
 * Google Trends API (alpha, by application: https://developers.google.com/search/apis/trends).
 * The request shape is published to accepted testers only, so this adapter is a placeholder that
 * activates once GOOGLE_TRENDS_API_KEY and GOOGLE_TRENDS_ENDPOINT are provided.
 */
export const googleTrends: DemandSource = {
  name: "google-trends",
  available: () => !!process.env.GOOGLE_TRENDS_API_KEY && !!process.env.GOOGLE_TRENDS_ENDPOINT,
  async interest(keyword) {
    if (!this.available()) return null;
    const url = `${process.env.GOOGLE_TRENDS_ENDPOINT}?${new URLSearchParams({ q: keyword, geo: "CA", key: process.env.GOOGLE_TRENDS_API_KEY! })}`;
    const r = await fetch(url).catch(() => null);
    if (!r?.ok) return null;
    const j = await r.json().catch(() => null);
    const pts: unknown[] = j?.timeline ?? j?.points ?? [];
    const series = pts.map((p) => Number((p as { value?: number }).value ?? p)).filter((n) => Number.isFinite(n));
    return series.length ? series : null;
  },
};

/** Our own store: products customers searched for, sales velocity and returns feed back into research. */
export async function internalSignals(productId: number) {
  const r = await q<{ units: number; orders: number; refunds: number; complaints: number; safety: number }>(`SELECT
      COALESCE(SUM(oi.qty) FILTER (WHERE o.created_at > now() - interval '30 days' AND o.status NOT IN ('pending_payment','payment_failed','cancelled')),0)::int AS units,
      COUNT(DISTINCT o.id) FILTER (WHERE o.created_at > now() - interval '90 days' AND o.status NOT IN ('pending_payment','payment_failed','cancelled'))::int AS orders,
      COUNT(DISTINCT o.id) FILTER (WHERE o.created_at > now() - interval '90 days' AND o.status IN ('refunded','partially_refunded'))::int AS refunds,
      (SELECT count(*)::int FROM tickets t JOIN order_items x ON x.order_id=t.order_id JOIN variants vv ON vv.id=x.variant_id WHERE vv.product_id=$1 AND t.category IN ('return','delivery','product') AND t.created_at > now() - interval '90 days') AS complaints,
      (SELECT count(*)::int FROM tickets t JOIN order_items x ON x.order_id=t.order_id JOIN variants vv ON vv.id=x.variant_id WHERE vv.product_id=$1 AND t.category='safety') AS safety
    FROM order_items oi JOIN orders o ON o.id=oi.order_id JOIN variants v ON v.id=oi.variant_id WHERE v.product_id=$1`, [productId]);
  return r[0];
}

export function activeSources(liveData: boolean): CandidateSource[] {
  return liveData ? [cjCatalog].filter((s) => s.available()) : [simulatedMarket];
}
