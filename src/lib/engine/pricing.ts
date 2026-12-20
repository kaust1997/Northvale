/**
 * Deterministic pricing. No LLM involved.
 * price = (landed cost + ad allocation + fixed fee) / (1 - %fee - %returns - target margin), rounded to .99
 * then bounded by the owner's max price change and checked against minimum margin and competitors.
 */
export interface PricingPolicy {
  targetMarginPct: number;      // e.g. 0.30 of selling price
  minMarginPct: number;         // below this the item is paused
  maxPriceChangePct: number;    // per repricing, e.g. 0.10
  paymentFeePct: number;        // e.g. 0.029
  paymentFeeFixedCents: number; // e.g. 30
  returnReservePct: number;     // expected refunds/returns as share of price
  adCostPerOrderCents: number;  // expected advertising cost per order
  dutiesPct: number;            // duties/brokerage on cost for imported goods (0 for domestic)
}

export const defaultPolicy: PricingPolicy = {
  targetMarginPct: 0.3, minMarginPct: 0.15, maxPriceChangePct: 0.1,
  paymentFeePct: 0.029, paymentFeeFixedCents: 30, returnReservePct: 0.04, adCostPerOrderCents: 400, dutiesPct: 0,
};

export interface PriceInput {
  supplierCostCents: number;
  shippingCostCents: number;
  currentPriceCents?: number;
  competitorPriceCents?: number;
  policy: PricingPolicy;
}

export interface PriceResult {
  priceCents: number;
  idealCents: number;
  marginCents: number;
  marginPct: number;
  capped: boolean;
  belowMinMargin: boolean;
  aboveCompetitor: boolean;
  breakdown: Record<string, number>;
}

const to99 = (c: number) => Math.max(99, Math.ceil(c / 100) * 100 - 1);

export function unitEconomics(priceCents: number, i: Omit<PriceInput, "currentPriceCents" | "competitorPriceCents">) {
  const p = i.policy;
  const duties = Math.round(i.supplierCostCents * p.dutiesPct);
  const fee = Math.round(priceCents * p.paymentFeePct) + p.paymentFeeFixedCents;
  const returns = Math.round(priceCents * p.returnReservePct);
  const costs = i.supplierCostCents + i.shippingCostCents + duties + fee + returns + p.adCostPerOrderCents;
  const margin = priceCents - costs;
  return { margin, marginPct: margin / priceCents, breakdown: { supplier: i.supplierCostCents, shipping: i.shippingCostCents, duties, paymentFee: fee, returnsReserve: returns, ads: p.adCostPerOrderCents } };
}

export function computePrice(i: PriceInput): PriceResult {
  const p = i.policy;
  const fixed = i.supplierCostCents * (1 + p.dutiesPct) + i.shippingCostCents + p.adCostPerOrderCents + p.paymentFeeFixedCents;
  const denom = 1 - p.paymentFeePct - p.returnReservePct - p.targetMarginPct;
  if (denom <= 0.05) throw new Error("Pricing policy percentages are too high");
  const ideal = to99(fixed / denom);
  let price = ideal;
  let capped = false;
  if (i.currentPriceCents) {
    const hi = Math.floor(i.currentPriceCents * (1 + p.maxPriceChangePct));
    const lo = Math.ceil(i.currentPriceCents * (1 - p.maxPriceChangePct));
    if (price > hi) { price = hi; capped = true; }
    if (price < lo) { price = lo; capped = true; }
  }
  const e = unitEconomics(price, i);
  return {
    priceCents: price, idealCents: ideal, marginCents: e.margin, marginPct: e.marginPct, capped,
    belowMinMargin: e.marginPct < p.minMarginPct,
    aboveCompetitor: i.competitorPriceCents != null && price > i.competitorPriceCents * 1.05,
    breakdown: e.breakdown,
  };
}
