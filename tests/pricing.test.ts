import { test } from "node:test";
import assert from "node:assert/strict";
import { computePrice, defaultPolicy } from "../src/lib/engine/pricing";
import { calcTax, validatePostal } from "../src/lib/engine/tax";

test("price meets target margin and ends in .99", () => {
  const r = computePrice({ supplierCostCents: 1450, shippingCostCents: 650, policy: defaultPolicy });
  assert.equal(r.priceCents % 100, 99);
  assert.ok(r.marginPct >= defaultPolicy.targetMarginPct - 0.02, `margin ${r.marginPct}`);
  assert.ok(!r.belowMinMargin);
});

test("price change is capped at the owner's maximum", () => {
  const r = computePrice({ supplierCostCents: 3000, shippingCostCents: 650, currentPriceCents: 4000, policy: defaultPolicy });
  assert.equal(r.priceCents, 4400);
  assert.ok(r.capped);
});

test("cost spike that is capped below minimum margin is flagged", () => {
  const r = computePrice({ supplierCostCents: 4000, shippingCostCents: 900, currentPriceCents: 4000, policy: defaultPolicy });
  assert.ok(r.belowMinMargin);
});

test("Canadian tax by province", () => {
  const reg = { gstHst: true, provincial: [] as never[] };
  assert.equal(calcTax(10000, "ON", reg).total, 1300);
  assert.equal(calcTax(10000, "AB", reg).total, 500);
  assert.equal(calcTax(10000, "NS", reg).total, 1400);
  assert.equal(calcTax(10000, "BC", reg).total, 500);
  assert.equal(calcTax(10000, "BC", { gstHst: true, provincial: ["BC"] }).total, 1200);
  assert.equal(calcTax(10000, "QC", { gstHst: false, provincial: [] }).total, 0);
});

test("postal code must match province", () => {
  assert.ok(validatePostal("m5h2n2", "ON").ok);
  assert.equal(validatePostal("M5H 2N2", "BC").ok, false);
  assert.equal(validatePostal("12345", "ON").ok, false);
});
