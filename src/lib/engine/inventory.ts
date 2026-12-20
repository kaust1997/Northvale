/**
 * Inventory and price synchronisation with suppliers. Deterministic.
 * - Mirrors supplier stock onto variants (sum of approved, identical-item offers).
 * - Out of stock: stops sales, pauses ads (flag), alerts, uses alternate identical-item suppliers automatically.
 * - Back in stock: resumes sales and emails opted-in customers.
 * - Reprices within the owner's max price change; pauses products that fall below minimum margin.
 */
import { q, one } from "../db";
import { audit, alert, enqueue } from "../audit";
import { getSettings } from "../controls";
import { supplierAdapter, SupplierUnavailableError } from "../adapters/suppliers";
import { computePrice } from "./pricing";

export async function syncInventory(): Promise<{ checked: number; changes: string[] }> {
  const s = await getSettings();
  const changes: string[] = [];
  const suppliers = await q<{ id: number; code: string; adapter: string; name: string }>("SELECT id, code, adapter, name FROM suppliers WHERE approved");
  for (const sup of suppliers) {
    const offers = await q<{ id: number; supplier_sku: string }>("SELECT id, supplier_sku FROM supplier_offers WHERE supplier_id=$1", [sup.id]);
    if (!offers.length) continue;
    try {
      const snaps = await supplierAdapter(sup.adapter).getOffers(offers.map((o) => o.supplier_sku));
      for (const o of offers) {
        const snap = snaps.find((x) => x.sku === o.supplier_sku);
        await q("UPDATE supplier_offers SET stock_qty=$2, cost_cents=$3, shipping_cents=$4, ship_days_min=$5, ship_days_max=$6, last_synced_at=now() WHERE id=$1",
          [o.id, snap?.stockQty ?? 0, snap?.costCents ?? 0, snap?.shippingCents ?? 0, snap?.shipDaysMin ?? 0, snap?.shipDaysMax ?? 0]);
      }
      if ((await one<{ status: string }>("SELECT status FROM suppliers WHERE id=$1", [sup.id]))?.status === "watch") {
        await q("UPDATE suppliers SET status='active' WHERE id=$1 AND status='watch'", [sup.id]);
      }
    } catch (e) {
      if (!(e instanceof SupplierUnavailableError)) throw e;
      // Unreachable supplier: treat its stock as unknown (0) so we never sell what we can't confirm.
      await q("UPDATE supplier_offers SET stock_qty=0 WHERE supplier_id=$1", [sup.id]);
      await q("UPDATE suppliers SET status='watch' WHERE id=$1 AND status='active'", [sup.id]);
      await alert("critical", "supplier_unreliable", `${sup.name} is not responding; its stock is treated as unavailable`, { supplier: sup.code });
      changes.push(`${sup.code}: unreachable`);
    }
  }

  const variants = await q<{ id: number; sku: string; product_id: number; price_cents: number; available_qty: number; title: string; status: string; pause_reason: string | null; is_sample: boolean }>(
    "SELECT v.id, v.sku, v.product_id, v.price_cents, v.available_qty, p.title, p.status, p.pause_reason, p.is_sample FROM variants v JOIN products p ON p.id=v.product_id WHERE v.active AND p.status IN ('active','paused')");
  for (const v of variants) {
    const best = await one<{ stock: number; cost_cents: number; shipping_cents: number }>(
      `SELECT COALESCE(SUM(o.stock_qty),0)::int AS stock,
         (array_agg(o.cost_cents ORDER BY o.priority, o.cost_cents + o.shipping_cents) FILTER (WHERE o.stock_qty > 0))[1] AS cost_cents,
         (array_agg(o.shipping_cents ORDER BY o.priority, o.cost_cents + o.shipping_cents) FILTER (WHERE o.stock_qty > 0))[1] AS shipping_cents
       FROM supplier_offers o JOIN suppliers s ON s.id=o.supplier_id WHERE o.variant_id=$1 AND s.approved AND s.status<>'suspended' AND o.identical_item`, [v.id]);
    const stock = best?.stock ?? 0;
    if (stock !== v.available_qty) await q("UPDATE variants SET available_qty=$2 WHERE id=$1", [v.id, stock]);

    if (stock === 0 && v.available_qty > 0) {
      await q("UPDATE products SET status='paused', pause_reason='out_of_stock', updated_at=now() WHERE id=$1 AND status='active'", [v.product_id]);
      await alert("warning", "out_of_stock", `${v.title} (${v.sku}) is out of stock at every approved supplier; sales and ads paused`, { variantId: v.id });
      await audit("workflow:inventory", "product.paused", { type: "product", id: v.product_id }, { reason: "out_of_stock" });
      changes.push(`${v.sku}: out of stock`);
      continue;
    }
    if (stock > 0 && v.status === "paused" && v.pause_reason === "out_of_stock") {
      await q("UPDATE products SET status='active', pause_reason=NULL, updated_at=now() WHERE id=$1", [v.product_id]);
      const subs = await q<{ id: number; email: string }>("SELECT id, email FROM restock_subscriptions WHERE variant_id=$1 AND notified_at IS NULL", [v.id]);
      for (const sub of subs) {
        await enqueue("email", sub.email, "back_in_stock", { title: v.title, variantId: v.id }, `restock:${sub.id}`);
        await q("UPDATE restock_subscriptions SET notified_at=now() WHERE id=$1", [sub.id]);
      }
      await audit("workflow:inventory", "product.resumed", { type: "product", id: v.product_id }, { notified: subs.length });
      changes.push(`${v.sku}: back in stock (${subs.length} notified)`);
    }

    if (stock > 0 && best?.cost_cents != null) {
      const pr = computePrice({ supplierCostCents: best.cost_cents, shippingCostCents: best.shipping_cents, currentPriceCents: v.price_cents, policy: s.pricing });
      if (pr.belowMinMargin) {
        if (v.status === "active") {
          await q("UPDATE products SET status='paused', pause_reason='unprofitable', updated_at=now() WHERE id=$1", [v.product_id]);
          await alert("warning", "unprofitable", `${v.title} paused: margin ${(pr.marginPct * 100).toFixed(1)}% is below your minimum`, { variantId: v.id, pr });
          await audit("workflow:pricing", "product.paused", { type: "product", id: v.product_id }, { reason: "unprofitable", marginPct: pr.marginPct });
          changes.push(`${v.sku}: paused (unprofitable)`);
        }
      } else if (pr.priceCents !== v.price_cents && Math.abs(pr.priceCents - v.price_cents) >= 100) {
        await q("UPDATE variants SET price_cents=$2 WHERE id=$1", [v.id, pr.priceCents]);
        await q("INSERT INTO price_history (variant_id, old_cents, new_cents, reason) VALUES ($1,$2,$3,$4)", [v.id, v.price_cents, pr.priceCents, pr.capped ? "supplier cost change (capped)" : "supplier cost change"]);
        await audit("workflow:pricing", "price.changed", { type: "variant", id: v.id }, { from: v.price_cents, to: pr.priceCents, capped: pr.capped });
        changes.push(`${v.sku}: ${v.price_cents} -> ${pr.priceCents}`);
      } else if (v.status === "paused" && v.pause_reason === "unprofitable") {
        await q("UPDATE products SET status='active', pause_reason=NULL, updated_at=now() WHERE id=$1", [v.product_id]);
        changes.push(`${v.sku}: profitable again, resumed`);
      }
    }
  }
  return { checked: variants.length, changes };
}
