/**
 * Canadian sales tax by province of delivery (place-of-supply rules for goods shipped to the buyer).
 * Rates as understood at time of writing; verify against CRA and provincial sources before going live.
 * PST for BC, MB, SK and QST for QC only apply once the business is registered with that province;
 * set registrations in settings.tax_registrations.
 */
export type Province = "AB"|"BC"|"MB"|"NB"|"NL"|"NS"|"NT"|"NU"|"ON"|"PE"|"QC"|"SK"|"YT";

export const PROVINCES: Record<Province, string> = {
  AB: "Alberta", BC: "British Columbia", MB: "Manitoba", NB: "New Brunswick", NL: "Newfoundland and Labrador",
  NS: "Nova Scotia", NT: "Northwest Territories", NU: "Nunavut", ON: "Ontario", PE: "Prince Edward Island",
  QC: "Quebec", SK: "Saskatchewan", YT: "Yukon",
};

const HST: Partial<Record<Province, number>> = { ON: 0.13, NB: 0.15, NL: 0.15, PE: 0.15, NS: 0.14 };
const PST: Partial<Record<Province, { name: string; rate: number }>> = {
  BC: { name: "PST", rate: 0.07 }, MB: { name: "RST", rate: 0.07 }, SK: { name: "PST", rate: 0.06 }, QC: { name: "QST", rate: 0.09975 },
};

export interface TaxRegistrations { gstHst: boolean; provincial: Province[] }

export function calcTax(taxableCents: number, prov: Province, reg: TaxRegistrations) {
  const lines: { name: string; rate: number; cents: number }[] = [];
  if (reg.gstHst) {
    const hst = HST[prov];
    if (hst) lines.push({ name: "HST", rate: hst, cents: Math.round(taxableCents * hst) });
    else lines.push({ name: "GST", rate: 0.05, cents: Math.round(taxableCents * 0.05) });
  }
  const p = PST[prov];
  if (p && reg.provincial.includes(prov)) lines.push({ name: p.name, rate: p.rate, cents: Math.round(taxableCents * p.rate) });
  return { lines, total: lines.reduce((s, l) => s + l.cents, 0) };
}

const POSTAL_FIRST: Record<Province, string> = {
  NL: "A", NS: "B", PE: "C", NB: "E", QC: "GHJ", ON: "KLMNP", MB: "R", SK: "S", AB: "T", BC: "V", NT: "X", NU: "X", YT: "Y",
};

/** Validates Canadian postal code format and that it matches the province. */
export function validatePostal(postal: string, prov: Province): { ok: boolean; normalized: string; reason?: string } {
  const n = postal.toUpperCase().replace(/\s+/g, "");
  if (!/^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z]\d[ABCEGHJ-NPRSTV-Z]\d$/.test(n))
    return { ok: false, normalized: n, reason: "Postal code format is not valid" };
  if (!POSTAL_FIRST[prov]?.includes(n[0])) return { ok: false, normalized: n, reason: "Postal code does not match province" };
  return { ok: true, normalized: `${n.slice(0, 3)} ${n.slice(3)}` };
}
