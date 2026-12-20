import crypto from "node:crypto";
import { q, one } from "../../db";
import { ShipmentStatus, SupplierAdapter, SupplierOrderRequest, SupplierOrderResult, SupplierUnavailableError } from "./types";

/**
 * Simulated dropshipping supplier. Time is compressed: one "day" lasts SIM_DAY_SECONDS (default 60s),
 * so an order moves processing -> shipped -> delivered within minutes during testing.
 */
const daySec = () => Number(process.env.SIM_DAY_SECONDS ?? 60);

export function simulatedSupplier(code: string): SupplierAdapter {
  return {
    key: `sim:${code}`,
    isLive: false,
    async getOffers(skus) {
      const rows = await q<{ sku: string; stock: number; cost_cents: number; shipping_cents: number; ship_days_min: number; ship_days_max: number; behaviour: string }>(
        "SELECT * FROM sim_supplier_catalog WHERE supplier_code=$1 AND sku = ANY($2)", [code, skus]);
      if (rows.some((r) => r.behaviour === "api_down")) throw new SupplierUnavailableError(`${code} API not responding`);
      return rows.map((r) => ({ sku: r.sku, stockQty: r.stock, costCents: r.cost_cents, shippingCents: r.shipping_cents, shipDaysMin: r.ship_days_min, shipDaysMax: r.ship_days_max }));
    },
    async placeOrder(req: SupplierOrderRequest): Promise<SupplierOrderResult> {
      const existing = await one<{ ref: string; cost_cents: number }>("SELECT ref, cost_cents FROM sim_supplier_orders WHERE idempotency_key=$1", [req.idempotencyKey]);
      if (existing) return { ref: existing.ref, status: "confirmed", costCents: existing.cost_cents };
      const rows = await q<{ sku: string; stock: number; cost_cents: number; shipping_cents: number; behaviour: string }>(
        "SELECT * FROM sim_supplier_catalog WHERE supplier_code=$1 AND sku = ANY($2)", [code, req.items.map((i) => i.sku)]);
      if (rows.some((r) => r.behaviour === "api_down")) throw new SupplierUnavailableError(`${code} API not responding`);
      if (rows.some((r) => r.behaviour === "reject_orders")) return { ref: "", status: "rejected", costCents: 0, reason: "Supplier rejected the order" };
      let cost = 0;
      for (const it of req.items) {
        const r = rows.find((x) => x.sku === it.sku);
        if (!r || r.stock < it.qty) return { ref: "", status: "rejected", costCents: 0, reason: `Out of stock: ${it.sku}` };
        cost += (r.cost_cents + r.shipping_cents) * it.qty;
      }
      if (cost > req.maxCostCents) return { ref: "", status: "rejected", costCents: cost, reason: "Cost exceeds authorised maximum" };
      const ref = `SIM-${code.toUpperCase()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
      const behaviour = rows.find((r) => r.behaviour !== "normal")?.behaviour ?? "normal";
      await q("INSERT INTO sim_supplier_orders (ref, supplier_code, idempotency_key, items, cost_cents, behaviour) VALUES ($1,$2,$3,$4,$5,$6)",
        [ref, code, req.idempotencyKey, JSON.stringify(req.items), cost, behaviour]);
      for (const it of req.items) await q("UPDATE sim_supplier_catalog SET stock = stock - $1 WHERE supplier_code=$2 AND sku=$3", [it.qty, code, it.sku]);
      return { ref, status: "confirmed", costCents: cost };
    },
    async getShipment(ref): Promise<ShipmentStatus> {
      const o = await one<{ created_at: Date; behaviour: string }>("SELECT created_at, behaviour FROM sim_supplier_orders WHERE ref=$1", [ref]);
      if (!o) return { status: "exception", lastEvent: "Unknown order" };
      const days = (Date.now() - new Date(o.created_at).getTime()) / 1000 / daySec();
      const tracking = { carrier: "Canada Post (simulated)", trackingNumber: ref.replace("SIM-", "7000"), trackingUrl: "#simulated-tracking" };
      const eta = new Date(new Date(o.created_at).getTime() + 6 * daySec() * 1000).toISOString().slice(0, 10);
      if (o.behaviour === "delay") return days < 1 ? { status: "processing" } : { status: "in_transit", ...tracking, eta, lastEvent: "Held at sorting facility" };
      if (o.behaviour === "lose_parcel" && days >= 2) return { status: "exception", ...tracking, lastEvent: "Carrier cannot locate parcel" };
      if (days < 1) return { status: "processing", lastEvent: "Supplier is preparing your order" };
      if (days < 2) return { status: "shipped", ...tracking, eta, lastEvent: "Picked up by carrier" };
      if (days < 4) return { status: "in_transit", ...tracking, eta, lastEvent: "In transit" };
      return { status: "delivered", ...tracking, eta, lastEvent: "Delivered" };
    },
  };
}
