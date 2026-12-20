/**
 * Deterministic product scoring (0–100). Each factor is 0–100 and weighted. No LLM involved, so scores are
 * reproducible and explainable on the dashboard.
 */
import { computePrice, PricingPolicy } from "../engine/pricing";
import { RawCandidate } from "./types";

export const WEIGHTS = { demand: 0.22, trend: 0.1, margin: 0.2, competition: 0.12, shipping: 0.12, quality: 0.12, supplier: 0.07, returns: 0.05 } as const;

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

/** Typical return-rate risk by category (lower is better). Updated from our own data once sales exist. */
const CATEGORY_RETURN_RISK: Record<string, number> = { kitchen: 20, organization: 15, "winter-comfort": 30, bath: 20 };

export interface ScoreResult {
  total: number;
  scores: Record<keyof typeof WEIGHTS, number>;
  priceCents: number;
  marginPct: number;
  reasons: string[];
}

export function scoreCandidate(c: RawCandidate, policy: PricingPolicy, supplierRating = 4): ScoreResult {
  const s = c.signals;
  const reasons: string[] = [];
  const t = s.trend ?? [];
  const recent = t.slice(-3).reduce((a, b) => a + b, 0) / Math.max(1, Math.min(3, t.length));
  const earlier = t.slice(0, 3).reduce((a, b) => a + b, 0) / Math.max(1, Math.min(3, t.length));
  const mean = t.length ? t.reduce((a, b) => a + b, 0) / t.length : 0;
  const sd = t.length ? Math.sqrt(t.reduce((a, b) => a + (b - mean) ** 2, 0) / t.length) : 0;

  // Demand: proven by stores listing it and by search interest.
  const listed = s.listedCount ?? 0;
  const demand = clamp((t.length ? recent : 40) * 0.6 + Math.min(listed, 2000) / 2000 * 40);
  // Trend: rising beats falling; very spiky (fad/seasonal) is penalised for long-term potential.
  const trend = t.length ? clamp(50 + (recent - earlier) * 1.2 - (mean ? (sd / mean) * 30 : 0)) : 50;
  if (t.length && recent < earlier * 0.7) reasons.push("Search interest is falling");
  if (t.length && mean && sd / mean > 0.6) reasons.push("Demand is very seasonal or spiky");

  // Margin at a price we'd actually charge: cannot exceed a credible competitor price.
  const pr = computePrice({ supplierCostCents: c.costCents, shippingCostCents: c.shippingCents, policy });
  let price = pr.priceCents;
  if (s.competitorPriceCents && price > s.competitorPriceCents * 1.05) { price = Math.floor(s.competitorPriceCents * 1.05 / 100) * 100 - 1; reasons.push("Priced down to stay near competitors"); }
  const unit = computePrice({ supplierCostCents: c.costCents, shippingCostCents: c.shippingCents, currentPriceCents: price, policy: { ...policy, maxPriceChangePct: 0 } });
  const marginPct = unit.marginPct;
  const margin = clamp((marginPct / Math.max(policy.targetMarginPct, 0.01)) * 80);
  if (marginPct < policy.minMarginPct) reasons.push(`Margin ${(marginPct * 100).toFixed(0)}% is below your ${(policy.minMarginPct * 100).toFixed(0)}% minimum`);

  // Competition: some listings prove demand; thousands mean a price war.
  const competition = clamp(listed < 50 ? 70 : listed < 500 ? 85 : listed < 2000 ? 60 : listed < 5000 ? 35 : 15);
  if (listed >= 5000) reasons.push("Very crowded: thousands of stores sell it");

  // Shipping: Canadian customers expect ~1 week.
  const shipping = clamp(c.shipDaysMax <= 5 ? 100 : c.shipDaysMax <= 8 ? 85 : c.shipDaysMax <= 12 ? 60 : c.shipDaysMax <= 18 ? 30 : 5);
  if (c.shipDaysMax > 12) reasons.push(`Slow delivery (${c.shipDaysMin}–${c.shipDaysMax} days)`);

  // Quality: review rating weighted by how many reviews back it.
  const quality = s.rating ? clamp(((s.rating - 3) / 2) * 100 * Math.min(1, (s.reviewCount ?? 0) / 50) + (Math.min(1, (s.reviewCount ?? 0) / 50) < 1 ? 25 : 0)) : 40;
  if (s.rating && s.rating < 4) reasons.push(`Mediocre reviews (${s.rating}★)`);

  const supplier = clamp((supplierRating / 5) * 100);
  const returns = clamp(100 - (CATEGORY_RETURN_RISK[c.categorySlug] ?? 30));
  const scores = { demand, trend, margin, competition, shipping, quality, supplier, returns };
  const total = clamp(Object.entries(WEIGHTS).reduce((a, [k, w]) => a + scores[k as keyof typeof WEIGHTS] * w, 0));
  if (c.stockQty < 30) reasons.push("Low supplier stock");
  return { total, scores, priceCents: price, marginPct, reasons };
}
