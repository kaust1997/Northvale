/**
 * Deterministic safety, legal and reputation screen. Runs before any scoring or LLM call, and any hit blocks
 * automatic listing. Lists are conservative on purpose; the owner can approve exceptions manually.
 */
const RULES: { flag: string; block: boolean; patterns: RegExp[] }[] = [
  { flag: "brand_or_ip", block: true, patterns: [/\b(nike|adidas|apple|iphone|airpods|samsung|disney|marvel|pokemon|lego|stanley|yeti|dyson|gucci|louis vuitton|chanel|rolex|nintendo|playstation|barbie|hello kitty|harry potter|star wars|nfl|nba|nhl)\b/i, /\b(replica|dupe|inspired by|1:1|aaa quality|knock-?off)\b/i] },
  { flag: "children_product", block: true, patterns: [/\b(baby|infant|toddler|kids?|children'?s?|crib|pacifier|teether|toy|stroller|car seat)\b/i] }, // Canada Consumer Product Safety Act + toy/crib regulations
  { flag: "health_or_medical_claim", block: true, patterns: [/\b(cure|treat|heal|therapy|therapeutic|medical|pain relief|anti[- ]?anxiety|weight loss|detox|posture correct|fda|health canada approved|immune)\b/i] },
  { flag: "cosmetic_or_ingestible", block: true, patterns: [/\b(cream|serum|lotion|supplement|vitamin|capsule|tea|food(?![- ](grade|safe|storage|container))|edible|makeup|cosmetic|skincare|essential oil|cbd|vape|e-?cig)\b/i] },
  { flag: "battery_or_electrical", block: true, patterns: [/\b(lithium|li-?ion|battery|rechargeable|power bank|charger|plug[- ]in|110v|220v|usb[- ]c? (heater|fan)|electric blanket|heated)\b/i] }, // shipping restrictions + CSA certification
  { flag: "weapon_or_hazard", block: true, patterns: [/\b((pocket|switchblade|butterfly|throwing|hunting|tactical|folding) knife|switchblade|dagger|machete|taser|stun|pepper spray|crossbow|slingshot|airsoft|laser pointer|flammable|aerosol|magnet set)\b/i] },
  { flag: "adult_or_sensitive", block: true, patterns: [/\b(adult|sexy|lingerie|nicotine|alcohol|gambling)\b/i] },
  { flag: "superlative_claim", block: false, patterns: [/\b(best|#1|number one|guaranteed|miracle|100% safe|non[- ]toxic|eco[- ]friendly|organic|bpa[- ]free)\b/i] }, // allowed only if supplier certifies it; flag for review
];

export interface ComplianceResult { flags: string[]; blocked: boolean }

export function screen(text: string): ComplianceResult {
  const flags = RULES.filter((r) => r.patterns.some((p) => p.test(text))).map((r) => r.flag);
  return { flags, blocked: RULES.some((r) => r.block && flags.includes(r.flag)) };
}
