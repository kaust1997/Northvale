/**
 * Deterministic order workflow: checkout -> payment -> checks -> supplier order -> tracking -> follow-up.
 * No LLM is involved in any step here. Each step is idempotent so the worker can retry safely.
 */
import { PoolClient } from "pg";
import { one, q, tx } from "../db";
import { audit, alert, enqueue, orderEvent } from "../audit";
import { acceptingOrders, getSettings, Settings, spentToday, supplierSpendAllowed } from "../controls";
import { paymentProvider, SimScenario } from "../adapters/payments";
import { supplierAdapter, SupplierUnavailableError } from "../adapters/suppliers";
import { calcTax, Province, PROVINCES, validatePostal } from "./tax";

export interface CartLine { variantId: number; qty: number }
export interface Address { name: string; line1: string; line2?: string; city: string; province: Province; postal: string }

export class CheckoutError extends Error {}

type VariantRow = { id: number; sku: string; price_cents: number; available_qty: number; backorder_allowed: boolean; active: boolean; title: string; vname: string; status: string; ship_days_max: number | null; ship_days_min: number | null };

async function loadVariants(ids: number[], c?: PoolClient, lock = false): Promise<VariantRow[]> {
  const sql = `SELECT v.id, v.sku, v.price_cents, v.available_qty, v.backorder_allowed, v.active, p.title, v.name AS vname, p.status,
      (SELECT min(o.ship_days_min) FROM supplier_offers o JOIN suppliers s ON s.id=o.supplier_id WHERE o.variant_id=v.id AND s.approved AND o.stock_qty>0) AS ship_days_min,
      (SELECT min(o.ship_days_max) FROM supplier_offers o JOIN suppliers s ON s.id=o.supplier_id WHERE o.variant_id=v.id AND s.approved AND o.stock_qty>0) AS ship_days_max
    FROM variants v JOIN products p ON p.id=v.product_id WHERE v.id = ANY($1) ORDER BY v.id ${lock ? "FOR UPDATE OF v" : ""}`;
  return c ? (await c.query(sql, [ids])).rows : q<VariantRow>(sql, [ids]);
}

export async function quote(lines: CartLine[], province: Province | null, s?: Settings) {
  s ??= await getSettings();
  const vs = await loadVariants(lines.map((l) => l.variantId));
  const items = lines.flatMap((l) => {
    const v = vs.find((x) => x.id === l.variantId);
    if (!v) return [];
    const purchasable = v.active && v.status === "active" && (v.available_qty >= l.qty || v.backorder_allowed);
    return [{ ...l, sku: v.sku, title: v.vname === "Default" ? v.title : `${v.title} — ${v.vname}`, unitCents: v.price_cents, lineCents: v.price_cents * l.qty, purchasable, available: v.available_qty, backorder: v.available_qty < l.qty && v.backorder_allowed, shipDays: v.ship_days_max ? [v.ship_days_min!, v.ship_days_max] : null }];
  });
  const subtotal = items.reduce((a, i) => a + i.lineCents, 0);
  const shipping = subtotal === 0 || subtotal >= s.shipping.freeOverCents ? 0 : s.shipping.flatCents;
  // In Canada shipping charges follow the tax status of the goods, so tax applies to subtotal + shipping.
  const tax = province ? calcTax(subtotal + shipping, province, s.tax_registrations) : { lines: [], total: 0 };
  return { items, subtotal, shipping, tax, total: subtotal + shipping + tax.total };
}

export interface PlaceOrderInput {
  checkoutKey: string;
  email: string;
  customerId?: string | null;
  address: Address;
  lines: CartLine[];
  simScenario?: SimScenario;
}

/**
 * Creates the order, reserves stock and charges payment exactly once.
 * Submitting the same checkoutKey twice returns the first order instead of charging again.
 */
export async function placeOrder(input: PlaceOrderInput): Promise<{ orderId: string; number: string; status: string; lookupToken: string; duplicate: boolean }> {
  const existing = await one<{ id: string; number: string; status: string; lookup_token: string }>("SELECT id, number, status, lookup_token FROM orders WHERE checkout_key=$1", [input.checkoutKey]);
  if (existing) return { orderId: existing.id, number: existing.number, status: existing.status, lookupToken: existing.lookup_token, duplicate: true };

  const s = await getSettings();
  if (!acceptingOrders(s)) throw new CheckoutError("We're not accepting new orders at the moment. Please try again later.");
  if (!input.lines.length) throw new CheckoutError("Your cart is empty.");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.email)) throw new CheckoutError("Please enter a valid email address.");
  if (!PROVINCES[input.address.province]) throw new CheckoutError("We currently ship within Canada only.");
  const postal = validatePostal(input.address.postal, input.address.province);
  if (!postal.ok) throw new CheckoutError(postal.reason!);
  for (const f of ["name", "line1", "city"] as const) if (!input.address[f]?.trim()) throw new CheckoutError("Please complete your shipping address.");

  let created: { id: string; number: string; lookup_token: string; total_cents: number };
  try {
    created = await tx(async (c) => {
      const vs = await loadVariants(input.lines.map((l) => l.variantId), c, true);
      for (const l of input.lines) {
        const v = vs.find((x) => x.id === l.variantId);
        if (!v || !v.active || v.status !== "active") throw new CheckoutError("An item in your cart is no longer available.");
        if (l.qty < 1 || l.qty > 20) throw new CheckoutError("Quantity must be between 1 and 20.");
        if (v.available_qty < l.qty && !v.backorder_allowed) throw new CheckoutError(`Sorry, "${v.title}" is out of stock. We've removed it from checkout.`);
      }
      const qt = await quote(input.lines, input.address.province, s);
      const o = (await c.query(
        `INSERT INTO orders (checkout_key, customer_id, email, ship_name, ship_line1, ship_line2, ship_city, ship_province, ship_postal,
           subtotal_cents, shipping_cents, tax_cents, tax_breakdown, total_cents, is_test)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id, number, lookup_token, total_cents`,
        [input.checkoutKey, input.customerId ?? null, input.email.toLowerCase(), input.address.name, input.address.line1, input.address.line2 ?? "", input.address.city,
         input.address.province, postal.normalized, qt.subtotal, qt.shipping, qt.tax.total, JSON.stringify(qt.tax.lines), qt.total, s.mode.payments !== "live"],
      )).rows[0];
      for (const it of qt.items) {
        const v = vs.find((x) => x.id === it.variantId)!;
        await c.query("INSERT INTO order_items (order_id, variant_id, title, sku, qty, unit_price_cents, backordered) VALUES ($1,$2,$3,$4,$5,$6,$7)",
          [o.id, it.variantId, it.title, it.sku, it.qty, it.unitCents, v.available_qty < it.qty]);
        await c.query("UPDATE variants SET available_qty = GREATEST(available_qty - $1, 0) WHERE id=$2", [it.qty, it.variantId]);
      }
      await orderEvent(o.id, "created", "Order received. Waiting for payment confirmation.", false, c);
      await audit(input.customerId ? `customer:${input.customerId}` : "customer:guest", "order.created", { type: "order", id: o.id }, { total: qt.total }, c);
      return o;
    });
  } catch (e: unknown) {
    // Two identical submissions racing: the unique checkout_key makes the second one fail; return the first.
    if ((e as { code?: string }).code === "23505") return placeOrder(input);
    throw e;
  }

  // Payment: idempotency key is the order id, so a retry can never double charge.
  const provider = paymentProvider(s);
  const res = await provider.charge({ orderId: created.id, amountCents: created.total_cents, currency: "CAD", idempotencyKey: `order:${created.id}`, email: input.email, simScenario: input.simScenario });
  await recordChargeResult(created.id, provider.key, created.total_cents, res);
  const after = await one<{ status: string }>("SELECT status FROM orders WHERE id=$1", [created.id]);
  return { orderId: created.id, number: created.number, status: after!.status, lookupToken: created.lookup_token, duplicate: false };
}

/** Applies a charge outcome (from the direct response or a provider webhook). Safe to call more than once. */
export async function recordChargeResult(orderId: string, provider: string, amount: number, res: { ref: string; status: string; feeCents: number; failureReason?: string; riskLevel?: string }) {
  await tx(async (c) => {
    const o = (await c.query("SELECT * FROM orders WHERE id=$1 FOR UPDATE", [orderId])).rows[0];
    if (!o || o.status !== "pending_payment") return; // already processed
    await c.query(
      `INSERT INTO payments (order_id, provider, provider_ref, amount_cents, fee_cents, status, failure_reason) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (provider_ref) DO NOTHING`,
      [orderId, provider, res.ref, amount, res.feeCents, res.status === "succeeded" ? "succeeded" : "failed", res.failureReason ?? null],
    );
    if (res.status === "succeeded") {
      await c.query("UPDATE orders SET status='paid', fraud_score=$2, updated_at=now() WHERE id=$1", [orderId, res.riskLevel === "highest" ? 80 : res.riskLevel === "elevated" ? 40 : 0]);
      await orderEvent(orderId, "paid", "Payment confirmed. We're placing your order with our supplier.", false, c);
      await enqueue("email", o.email, "order_confirmation", { orderId, number: o.number }, `confirm:${orderId}`, c);
      await audit("workflow:checkout", "payment.succeeded", { type: "order", id: orderId }, { ref: res.ref, amount }, c);
    } else {
      await c.query("UPDATE orders SET status='payment_failed', updated_at=now() WHERE id=$1", [orderId]);
      const items = (await c.query("SELECT variant_id, qty FROM order_items WHERE order_id=$1", [orderId])).rows;
      for (const it of items) await c.query("UPDATE variants SET available_qty = available_qty + $1 WHERE id=$2", [it.qty, it.variant_id]);
      await orderEvent(orderId, "payment_failed", "Payment was not completed. You have not been charged.", false, c);
      await audit("workflow:checkout", "payment.failed", { type: "order", id: orderId }, { reason: res.failureReason }, c);
    }
  });
}

// ---------------- Fulfilment ----------------

const DISPOSABLE = ["mailinator.com", "tempmail.com", "10minutemail.com", "guerrillamail.com", "yopmail.com"];

export async function fraudScore(orderId: string): Promise<{ score: number; reasons: string[] }> {
  const o = await one<{ email: string; total_cents: number; fraud_score: number; ship_name: string }>("SELECT * FROM orders WHERE id=$1", [orderId]);
  if (!o) return { score: 100, reasons: ["missing order"] };
  const reasons: string[] = [];
  let score = o.fraud_score ?? 0;
  if (score >= 80) reasons.push("Payment provider flagged highest risk");
  if (o.total_cents > 50000) { score += 20; reasons.push("Order over $500"); }
  if (DISPOSABLE.includes(o.email.split("@")[1])) { score += 25; reasons.push("Disposable email domain"); }
  const recent = await one<{ n: number }>("SELECT count(*)::int AS n FROM orders WHERE email=$1 AND created_at > now() - interval '1 hour' AND status NOT IN ('payment_failed')", [o.email]);
  if ((recent?.n ?? 0) >= 3) { score += 25; reasons.push("3+ orders from this email within an hour"); }
  const fails = await one<{ n: number }>("SELECT count(*)::int AS n FROM orders WHERE email=$1 AND status='payment_failed' AND created_at > now() - interval '1 day'", [o.email]);
  if ((fails?.n ?? 0) >= 2) { score += 20; reasons.push("Multiple failed payments in 24h"); }
  return { score: Math.min(score, 100), reasons };
}

async function hold(orderId: string, reason: string, customerMessage: string | null, severity: "warning" | "critical" = "warning") {
  await q("UPDATE orders SET status='on_hold', hold_reason=$2, updated_at=now() WHERE id=$1", [orderId, reason]);
  await orderEvent(orderId, "on_hold", reason, true);
  if (customerMessage) await orderEvent(orderId, "update", customerMessage);
  await alert(severity, "order_hold", `Order held: ${reason}`, { orderId });
  await audit("workflow:fulfilment", "order.held", { type: "order", id: orderId }, { reason });
}

/** Steps 2–6 of fulfilment for one paid order. Returns the resulting status. */
export async function fulfilOrder(orderId: string): Promise<string> {
  const s = await getSettings();
  const o = await one<Record<string, string & number>>("SELECT * FROM orders WHERE id=$1", [orderId]);
  if (!o) throw new Error("order not found");
  if (o.status !== "paid") return o.status;

  // 1. Verify payment really succeeded (never trust order status alone).
  const pay = await one<{ amount_cents: number }>("SELECT amount_cents FROM payments WHERE order_id=$1 AND status='succeeded'", [orderId]);
  if (!pay || pay.amount_cents !== o.total_cents) { await hold(orderId, "Payment could not be verified against order total", null, "critical"); return "on_hold"; }

  // 2. Fraud check.
  const fraud = await fraudScore(orderId);
  await q("UPDATE orders SET fraud_score=$2 WHERE id=$1", [orderId, fraud.score]);
  if (fraud.score >= s.limits.fraudHoldScore) {
    await hold(orderId, `Possible fraud (score ${fraud.score}): ${fraud.reasons.join("; ")}`, "We're doing a quick security review of your order. This usually takes less than a day.", "critical");
    return "on_hold";
  }

  // 3. Address.
  if (!validatePostal(o.ship_postal, o.ship_province as Province).ok) { await hold(orderId, "Shipping address failed validation", "We need to confirm your shipping address. We'll email you shortly."); return "on_hold"; }

  // 4. Spending controls.
  if (!supplierSpendAllowed(s)) { await hold(orderId, "Supplier spending is paused by the owner", null); return "on_hold"; }

  // 5. Choose a supplier for each item: approved supplier, identical item, in stock, current price checked live.
  const items = await q<{ id: number; variant_id: number; sku: string; qty: number; unit_price_cents: number; title: string }>("SELECT * FROM order_items WHERE order_id=$1", [orderId]);
  const plan = new Map<number, { adapter: string; lines: { itemId: number; sku: string; qty: number; costCents: number }[] }>();
  for (const it of items) {
    const offers = await q<{ supplier_id: number; adapter: string; supplier_sku: string; cost_cents: number; shipping_cents: number }>(
      `SELECT o.supplier_id, s.adapter, o.supplier_sku, o.cost_cents, o.shipping_cents FROM supplier_offers o JOIN suppliers s ON s.id=o.supplier_id
       WHERE o.variant_id=$1 AND s.approved AND s.status <> 'suspended' AND o.identical_item ORDER BY o.priority, o.cost_cents + o.shipping_cents`, [it.variant_id]);
    let chosen: (typeof offers)[number] & { live: { costCents: number; shippingCents: number } } | null = null;
    for (const off of offers) {
      try {
        const [live] = await supplierAdapter(off.adapter).getOffers([off.supplier_sku]);
        if (!live || live.stockQty < it.qty) continue;
        const unitLanded = live.costCents + live.shippingCents;
        // Margin guard: if supplier cost rose so much that this sale loses money, don't auto-submit.
        if (unitLanded > it.unit_price_cents * 0.9) continue;
        chosen = { ...off, live };
        break;
      } catch (e) {
        if (e instanceof SupplierUnavailableError) continue;
        throw e;
      }
    }
    if (!chosen) {
      await hold(orderId, `No approved supplier can currently fulfil ${it.sku} profitably`, "One item needs extra attention before it ships. We'll update you within one business day.");
      return "on_hold";
    }
    const g = plan.get(chosen.supplier_id) ?? { adapter: chosen.adapter, lines: [] };
    g.lines.push({ itemId: it.id, sku: chosen.supplier_sku, qty: it.qty, costCents: chosen.live.costCents + chosen.live.shippingCents });
    plan.set(chosen.supplier_id, g);
  }

  const totalCost = [...plan.values()].flatMap((g) => g.lines).reduce((a, l) => a + l.costCents * l.qty, 0);
  if (totalCost > s.limits.supplierPerOrderCents) { await hold(orderId, `Supplier cost ${totalCost / 100} exceeds per-order limit`, null); return "on_hold"; }
  const today = await spentToday("supplier");
  if (today + totalCost > s.limits.supplierDailyCents) {
    await hold(orderId, "Daily supplier spending limit reached", null);
    await alert("critical", "spend_limit", "Daily supplier spending limit reached; orders are being held", { today, limit: s.limits.supplierDailyCents });
    return "on_hold";
  }
  if (today + totalCost > s.limits.supplierDailyCents * 0.8) await alert("warning", "spend_limit", "Over 80% of today's supplier spending limit used", { today: today + totalCost });

  // 6. Submit to supplier(s). Idempotency key per (order, supplier) means a retry never places a second order.
  for (const [supplierId, g] of plan) {
    const key = `${orderId}:${supplierId}`;
    const already = await one<{ status: string }>("SELECT status FROM supplier_orders WHERE idempotency_key=$1", [key]);
    if (already && already.status !== "submitting") continue;
    const cost = g.lines.reduce((a, l) => a + l.costCents * l.qty, 0);
    await q("INSERT INTO supplier_orders (order_id, supplier_id, idempotency_key, cost_cents) VALUES ($1,$2,$3,$4) ON CONFLICT (idempotency_key) DO NOTHING", [orderId, supplierId, key, cost]);
    let res;
    try {
      res = await supplierAdapter(g.adapter).placeOrder({
        idempotencyKey: key, items: g.lines.map((l) => ({ sku: l.sku, qty: l.qty })), maxCostCents: Math.ceil(cost * 1.02),
        address: { name: o.ship_name, line1: o.ship_line1, line2: o.ship_line2, city: o.ship_city, province: o.ship_province, postal: o.ship_postal, country: "CA" },
      });
    } catch (e) {
      await alert("warning", "supplier_error", `Supplier submission failed; will retry: ${(e as Error).message}`, { orderId, supplierId });
      return "paid"; // stays paid; worker retries with the same idempotency key
    }
    if (res.status !== "confirmed") {
      await q("UPDATE supplier_orders SET status='rejected', last_event=$2, updated_at=now() WHERE idempotency_key=$1", [key, res.reason]);
      await hold(orderId, `Supplier rejected order: ${res.reason}`, "One item needs extra attention before it ships. We'll update you within one business day.");
      return "on_hold";
    }
    await q("UPDATE supplier_orders SET status='confirmed', supplier_ref=$2, cost_cents=$3, updated_at=now() WHERE idempotency_key=$1", [key, res.ref, res.costCents]);
    await q("INSERT INTO spend_ledger (category, amount_cents, ref, is_test) VALUES ('supplier',$1,$2,$3)", [res.costCents, res.ref, s.mode.supplierOrders !== "live"]);
    for (const l of g.lines) await q("UPDATE order_items SET supplier_id=$1, unit_cost_cents=$2 WHERE id=$3", [supplierId, l.costCents, l.itemId]);
    await audit("workflow:fulfilment", "supplier_order.confirmed", { type: "order", id: orderId }, { supplierId, ref: res.ref, cost: res.costCents });
  }
  await q("UPDATE orders SET status='supplier_confirmed', updated_at=now() WHERE id=$1", [orderId]);
  await orderEvent(orderId, "supplier_confirmed", "Your order has been confirmed and is being prepared for shipping.");
  return "supplier_confirmed";
}

/** Steps 7–11: poll supplier shipments, notify the customer, escalate problems, follow up after delivery. */
export async function trackShipments() {
  const sos = await q<{ id: string; order_id: string; supplier_ref: string; status: string; adapter: string; tracking_number: string | null; submitted_at: Date; email: string; number: string }>(
    `SELECT so.*, s.adapter, o.email, o.number FROM supplier_orders so JOIN suppliers s ON s.id=so.supplier_id JOIN orders o ON o.id=so.order_id
     WHERE so.status IN ('confirmed','shipped') AND o.status NOT IN ('cancelled','refunded')`);
  for (const so of sos) {
    let st;
    try { st = await supplierAdapter(so.adapter).getShipment(so.supplier_ref); } catch { continue; }
    if ((st.status === "shipped" || st.status === "in_transit") && so.status === "confirmed") {
      await q("UPDATE supplier_orders SET status='shipped', carrier=$2, tracking_number=$3, tracking_url=$4, eta=$5, last_event=$6, updated_at=now() WHERE id=$1",
        [so.id, st.carrier, st.trackingNumber, st.trackingUrl, st.eta, st.lastEvent]);
      await q("UPDATE orders SET status='shipped', updated_at=now() WHERE id=$1 AND status='supplier_confirmed'", [so.order_id]);
      await orderEvent(so.order_id, "shipped", `Shipped with ${st.carrier}. Tracking number ${st.trackingNumber}.`);
      await enqueue("email", so.email, "order_shipped", { number: so.number, carrier: st.carrier, tracking: st.trackingNumber, eta: st.eta }, `shipped:${so.id}`);
      await audit("workflow:tracking", "shipment.shipped", { type: "order", id: so.order_id }, { tracking: st.trackingNumber });
    } else if (st.status === "delivered") {
      await q("UPDATE supplier_orders SET status='delivered', last_event=$2, updated_at=now() WHERE id=$1", [so.id, st.lastEvent]);
      const open = await one<{ n: number }>("SELECT count(*)::int AS n FROM supplier_orders WHERE order_id=$1 AND status NOT IN ('delivered','cancelled')", [so.order_id]);
      if (!open?.n) {
        await q("UPDATE orders SET status='delivered', updated_at=now() WHERE id=$1", [so.order_id]);
        await orderEvent(so.order_id, "delivered", "Delivered. We hope you love it.");
        await enqueue("email", so.email, "order_delivered", { number: so.number }, `delivered:${so.order_id}`);
      }
      await audit("workflow:tracking", "shipment.delivered", { type: "order", id: so.order_id });
    } else if (st.status === "exception") {
      await q("UPDATE supplier_orders SET last_event=$2, updated_at=now() WHERE id=$1", [so.id, st.lastEvent]);
      await escalate(so.order_id, `Shipment exception: ${st.lastEvent}`, "There's a problem with your delivery. We're on it and will contact you within one business day with options, including a replacement or refund.");
    } else if (st.lastEvent && st.lastEvent !== "In transit") {
      await q("UPDATE supplier_orders SET last_event=$2, updated_at=now() WHERE id=$1", [so.id, st.lastEvent]);
    }
    // Delay detection: no delivery long after the promised window.
    const daysOpen = (Date.now() - new Date(so.submitted_at).getTime()) / 1000 / Number(process.env.SIM_DAY_SECONDS ?? 86400);
    if (daysOpen > 15) await escalate(so.order_id, "Delivery significantly delayed (15+ days)", "Your order is taking longer than expected. We're chasing the carrier and will update you shortly.");
  }
}

async function escalate(orderId: string, reason: string, customerMessage: string) {
  const dup = await one("SELECT 1 FROM order_events WHERE order_id=$1 AND kind='escalated' AND message=$2", [orderId, reason]);
  if (dup) return;
  await orderEvent(orderId, "escalated", reason, true);
  await orderEvent(orderId, "update", customerMessage);
  const o = await one<{ email: string; number: string }>("SELECT email, number FROM orders WHERE id=$1", [orderId]);
  await q("INSERT INTO tickets (email, order_id, subject, category, status, priority) VALUES ($1,$2,$3,'delivery','escalated','high')", [o!.email, orderId, `${o!.number}: ${reason}`]);
  await enqueue("email", o!.email, "order_problem", { number: o!.number, message: customerMessage }, `problem:${orderId}:${reason}`);
  await alert("warning", "order_escalated", `${o!.number}: ${reason}`, { orderId });
  await audit("workflow:tracking", "order.escalated", { type: "order", id: orderId }, { reason });
}

/** Follow up after delivery and close the order. */
export async function followUps(afterSeconds = Number(process.env.SIM_DAY_SECONDS ?? 86400) * 3) {
  const rows = await q<{ id: string; email: string; number: string }>(
    "SELECT id, email, number FROM orders WHERE status='delivered' AND updated_at < now() - ($1 || ' seconds')::interval", [String(afterSeconds)]);
  for (const o of rows) {
    await enqueue("email", o.email, "delivery_follow_up", { number: o.number }, `followup:${o.id}`);
    await q("UPDATE orders SET status='completed', updated_at=now() WHERE id=$1", [o.id]);
    await audit("workflow:tracking", "order.completed", { type: "order", id: o.id });
  }
}

// ---------------- Refunds ----------------

/**
 * Refunds follow the published policy. Amounts above the owner's auto-refund limit need owner approval
 * unless the owner is the one requesting.
 */
export async function requestRefund(orderId: string, amountCents: number, reason: string, actor: string): Promise<{ status: string; refundId?: string }> {
  const s = await getSettings();
  const pay = await one<{ id: string; provider_ref: string; amount_cents: number }>("SELECT * FROM payments WHERE order_id=$1 AND status IN ('succeeded','partially_refunded')", [orderId]);
  if (!pay) throw new Error("No refundable payment for this order");
  const done = await one<{ s: number }>("SELECT COALESCE(SUM(amount_cents),0)::int AS s FROM refunds WHERE order_id=$1 AND status IN ('succeeded','pending','awaiting_approval')", [orderId]);
  if (amountCents > pay.amount_cents - (done?.s ?? 0)) throw new Error("Refund exceeds the amount still refundable");
  const key = `refund:${orderId}:${(done?.s ?? 0)}:${amountCents}`;
  const needsApproval = actor !== "owner" && amountCents > s.limits.autoRefundMaxCents;
  const r = await one<{ id: string; status: string }>(
    `INSERT INTO refunds (order_id, payment_id, amount_cents, reason, requested_by, status, idempotency_key) VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (idempotency_key) DO UPDATE SET idempotency_key=EXCLUDED.idempotency_key RETURNING id, status`,
    [orderId, pay.id, amountCents, reason, actor, needsApproval ? "awaiting_approval" : "pending", key]);
  await audit(actor, "refund.requested", { type: "order", id: orderId }, { amountCents, reason, needsApproval });
  if (needsApproval) {
    await q("INSERT INTO approvals (kind, subject_type, subject_id, summary, payload, requested_by) VALUES ('refund','refund',$1,$2,$3,$4)",
      [r!.id, `Refund ${amountCents / 100} CAD — ${reason}`, JSON.stringify({ orderId, amountCents }), actor]);
    await orderEvent(orderId, "refund_requested", "Your refund request is being reviewed. We'll update you within one business day.");
    return { status: "awaiting_approval", refundId: r!.id };
  }
  return executeRefund(r!.id);
}

export async function executeRefund(refundId: string): Promise<{ status: string; refundId: string }> {
  const s = await getSettings();
  const r = await one<{ id: string; order_id: string; amount_cents: number; status: string; idempotency_key: string; provider_ref: string }>(
    "SELECT r.*, p.provider_ref FROM refunds r JOIN payments p ON p.id=r.payment_id WHERE r.id=$1", [refundId]);
  if (!r) throw new Error("refund not found");
  if (r.status === "succeeded") return { status: "succeeded", refundId };
  const res = await paymentProvider(s).refund(r.provider_ref, r.amount_cents, r.idempotency_key);
  if (res.status !== "succeeded") {
    await q("UPDATE refunds SET status='failed' WHERE id=$1", [refundId]);
    await alert("warning", "refund_failed", `Refund failed: ${res.failureReason}`, { refundId });
    return { status: "failed", refundId };
  }
  await tx(async (c) => {
    await c.query("UPDATE refunds SET status='succeeded', provider_ref=$2 WHERE id=$1", [refundId, res.ref]);
    const tot = (await c.query("SELECT COALESCE(SUM(amount_cents),0)::int AS s FROM refunds WHERE order_id=$1 AND status='succeeded'", [r.order_id])).rows[0].s;
    const o = (await c.query("SELECT total_cents, email, number FROM orders WHERE id=$1", [r.order_id])).rows[0];
    const full = tot >= o.total_cents;
    await c.query("UPDATE orders SET status=$2, updated_at=now() WHERE id=$1", [r.order_id, full ? "refunded" : "partially_refunded"]);
    await c.query("UPDATE payments SET status=$2 WHERE order_id=$1 AND status IN ('succeeded','partially_refunded')", [r.order_id, full ? "refunded" : "partially_refunded"]);
    await c.query("INSERT INTO spend_ledger (category, amount_cents, ref, is_test) VALUES ('refund',$1,$2,$3)", [r.amount_cents, res.ref, s.mode.payments !== "live"]);
    await orderEvent(r.order_id, "refunded", `Refund of $${(r.amount_cents / 100).toFixed(2)} issued. It can take 5–10 business days to appear on your statement.`, false, c);
    await enqueue("email", o.email, "refund_issued", { number: o.number, amountCents: r.amount_cents }, `refund:${refundId}`, c);
    await audit("workflow:refunds", "refund.succeeded", { type: "order", id: r.order_id }, { refundId, amount: r.amount_cents }, c);
  });
  return { status: "succeeded", refundId };
}
