import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { resetDb, variantId, addr, q, one, pool, sleep } from "./helpers";
import { placeOrder, fulfilOrder, trackShipments, requestRefund, executeRefund, CheckoutError } from "../src/lib/engine/orders";
import { syncInventory } from "../src/lib/engine/inventory";
import { emergencyPause, resume, getSettings, setSetting } from "../src/lib/controls";

const key = () => crypto.randomUUID();
const order = async (slug: string, opts: Partial<Parameters<typeof placeOrder>[0]> = {}) =>
  placeOrder({ checkoutKey: key(), email: "buyer@example.com", address: addr, lines: [{ variantId: await variantId(slug), qty: 1 }], ...opts });

before(resetDb);
after(() => pool().end());

test("successful purchase is paid, submitted to supplier, shipped and delivered", async () => {
  const o = await order("cast-iron-skillet-10");
  assert.equal(o.status, "paid");
  assert.equal(await fulfilOrder(o.orderId), "supplier_confirmed");
  const so = await one<{ status: string; supplier_ref: string }>("SELECT * FROM supplier_orders WHERE order_id=$1", [o.orderId]);
  assert.equal(so!.status, "confirmed");
  await sleep(1200); await trackShipments();
  assert.equal((await one<{ status: string }>("SELECT status FROM orders WHERE id=$1", [o.orderId]))!.status, "shipped");
  await sleep(3000); await trackShipments();
  assert.equal((await one<{ status: string }>("SELECT status FROM orders WHERE id=$1", [o.orderId]))!.status, "delivered");
  const mails = await q<{ template: string }>("SELECT template FROM outbox WHERE data->>'number' = (SELECT number FROM orders WHERE id=$1)", [o.orderId]);
  assert.deepEqual(new Set(mails.map((m) => m.template)), new Set(["order_confirmation", "order_shipped", "order_delivered"]));
});

test("failed payment: no charge recorded as success, stock released, nothing sent to supplier", async () => {
  const vid = await variantId("bamboo-utensil-set");
  const before = (await one<{ available_qty: number }>("SELECT available_qty FROM variants WHERE id=$1", [vid]))!.available_qty;
  const o = await order("bamboo-utensil-set", { simScenario: "decline" });
  assert.equal(o.status, "payment_failed");
  assert.equal((await one<{ available_qty: number }>("SELECT available_qty FROM variants WHERE id=$1", [vid]))!.available_qty, before);
  assert.equal(await fulfilOrder(o.orderId), "payment_failed");
  assert.equal((await q("SELECT 1 FROM supplier_orders WHERE order_id=$1", [o.orderId])).length, 0);
});

test("duplicate checkout submission creates one order and one payment", async () => {
  const k = key();
  const vid = await variantId("glass-meal-prep-containers");
  const input = { checkoutKey: k, email: "dup@example.com", address: addr, lines: [{ variantId: vid, qty: 1 }] };
  const [a, b, c] = await Promise.all([placeOrder(input), placeOrder(input), placeOrder(input)]);
  assert.equal(a.orderId, b.orderId); assert.equal(b.orderId, c.orderId);
  assert.equal((await q("SELECT 1 FROM orders WHERE checkout_key=$1", [k])).length, 1);
  assert.equal((await q("SELECT 1 FROM payments WHERE order_id=$1", [a.orderId])).length, 1);
  // Fulfilling twice never places two supplier orders.
  await fulfilOrder(a.orderId); await fulfilOrder(a.orderId);
  assert.equal((await q("SELECT 1 FROM supplier_orders WHERE order_id=$1", [a.orderId])).length, 1);
});

test("out-of-stock product cannot be bought", async () => {
  await assert.rejects(order("drawer-dividers"), CheckoutError);
});

test("primary supplier runs out: identical item from alternate supplier is used", async () => {
  await q("UPDATE sim_supplier_catalog SET stock=0 WHERE supplier_code='maple' AND sku='M-sherpa-throw-blanket'");
  await syncInventory();
  const o = await order("sherpa-throw-blanket");
  assert.equal(await fulfilOrder(o.orderId), "supplier_confirmed");
  const so = await one<{ code: string }>("SELECT s.code FROM supplier_orders so JOIN suppliers s ON s.id=so.supplier_id WHERE so.order_id=$1", [o.orderId]);
  assert.equal(so!.code, "harbour");
});

test("every supplier out of stock: product paused, back-in-stock subscribers notified on restock", async () => {
  const vid = await variantId("entryway-boot-tray");
  await q("INSERT INTO restock_subscriptions (variant_id, email) VALUES ($1,'waiting@example.com')", [vid]);
  await q("UPDATE sim_supplier_catalog SET stock=0 WHERE sku='M-entryway-boot-tray'");
  await syncInventory();
  assert.equal((await one<{ status: string }>("SELECT status FROM products WHERE slug='entryway-boot-tray'"))!.status, "paused");
  await assert.rejects(order("entryway-boot-tray"), CheckoutError);
  await q("UPDATE sim_supplier_catalog SET stock=10 WHERE sku='M-entryway-boot-tray'");
  await syncInventory();
  assert.equal((await one<{ status: string }>("SELECT status FROM products WHERE slug='entryway-boot-tray'"))!.status, "active");
  assert.ok(await one("SELECT 1 FROM outbox WHERE template='back_in_stock' AND recipient='waiting@example.com'"));
});

test("supplier rejects order: order held, owner alerted, customer told", async () => {
  await q("UPDATE sim_supplier_catalog SET behaviour='reject_orders' WHERE sku='M-stackable-pantry-bins'");
  const o = await order("stackable-pantry-bins");
  assert.equal(await fulfilOrder(o.orderId), "on_hold");
  assert.ok(await one("SELECT 1 FROM alerts WHERE kind='order_hold' AND detail->>'orderId'=$1", [o.orderId]));
  assert.ok(await one("SELECT 1 FROM order_events WHERE order_id=$1 AND NOT internal AND kind='update'", [o.orderId]));
  await q("UPDATE sim_supplier_catalog SET behaviour='normal' WHERE sku='M-stackable-pantry-bins'");
});

test("supplier API down: stock treated as unavailable and supplier put on watch", async () => {
  await q("UPDATE sim_supplier_catalog SET behaviour='api_down' WHERE supplier_code='harbour'");
  await syncInventory();
  assert.equal((await one<{ status: string }>("SELECT status FROM suppliers WHERE code='harbour'"))!.status, "watch");
  assert.ok(await one("SELECT 1 FROM alerts WHERE kind='supplier_unreliable'"));
  await q("UPDATE sim_supplier_catalog SET behaviour='normal' WHERE supplier_code='harbour'");
  await syncInventory();
  assert.equal((await one<{ status: string }>("SELECT status FROM suppliers WHERE code='harbour'"))!.status, "active");
});

test("lost parcel is escalated with a support ticket", async () => {
  await q("UPDATE sim_supplier_catalog SET behaviour='lose_parcel' WHERE sku='M-merino-wool-socks-3pk'");
  const o = await order("merino-wool-socks-3pk");
  await fulfilOrder(o.orderId);
  await sleep(2200); await trackShipments(); await trackShipments();
  assert.equal((await q("SELECT 1 FROM tickets WHERE order_id=$1 AND status='escalated'", [o.orderId])).length, 1);
  await q("UPDATE sim_supplier_catalog SET behaviour='normal' WHERE sku='M-merino-wool-socks-3pk'");
});

test("suspected fraud is held before any supplier spend", async () => {
  const o = await order("cast-iron-skillet-10", { simScenario: "fraudulent" });
  assert.equal(await fulfilOrder(o.orderId), "on_hold");
  assert.equal((await q("SELECT 1 FROM supplier_orders WHERE order_id=$1", [o.orderId])).length, 0);
});

test("small refund is automatic; large refund by an agent needs owner approval; refunds are idempotent", async () => {
  const o = await order("cast-iron-skillet-10", { lines: [{ variantId: await variantId("cast-iron-skillet-10"), qty: 3 }] });
  const small = await requestRefund(o.orderId, 1000, "Minor scuff", "agent:support");
  assert.equal(small.status, "succeeded");
  assert.equal((await executeRefund(small.refundId!)).status, "succeeded");
  assert.equal((await q("SELECT 1 FROM refunds WHERE order_id=$1 AND status='succeeded'", [o.orderId])).length, 1);
  const total = (await one<{ total_cents: number }>("SELECT total_cents FROM orders WHERE id=$1", [o.orderId]))!.total_cents;
  const big = await requestRefund(o.orderId, total - 1000, "Customer changed mind", "agent:support");
  assert.equal(big.status, "awaiting_approval");
  assert.ok(await one("SELECT 1 FROM approvals WHERE kind='refund' AND status='pending'"));
  await assert.rejects(requestRefund(o.orderId, total, "too much", "owner"));
});

test("cost increase beyond minimum margin pauses product", async () => {
  await q("UPDATE sim_supplier_catalog SET cost_cents=cost_cents*3 WHERE sku='M-bamboo-utensil-set'");
  await syncInventory();
  const p = await one<{ status: string; pause_reason: string }>("SELECT status, pause_reason FROM products WHERE slug='bamboo-utensil-set'");
  assert.deepEqual(p, { status: "paused", pause_reason: "unprofitable" });
});

test("daily supplier spending limit holds orders", async () => {
  const s = await getSettings();
  await setSetting("limits", { ...s.limits, supplierDailyCents: 100 }, "owner");
  const o = await order("glass-meal-prep-containers");
  assert.equal(await fulfilOrder(o.orderId), "on_hold");
  await setSetting("limits", s.limits, "owner");
});

test("emergency pause stops new orders and supplier spending", async () => {
  await emergencyPause("owner", "test");
  await assert.rejects(order("cast-iron-skillet-10"), /not accepting/);
  await resume("owner");
  const o = await order("cast-iron-skillet-10");
  assert.equal(o.status, "paid");
});

test("every state change is in the audit log", async () => {
  const n = await one<{ n: number }>("SELECT count(*)::int AS n FROM audit_log");
  assert.ok(n!.n > 20);
});
