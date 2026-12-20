import { Db, dbOrPool } from "./db";
import { audit, alert } from "./audit";
import { defaultPolicy, PricingPolicy } from "./engine/pricing";
import { TaxRegistrations } from "./engine/tax";

/**
 * Owner-controlled settings. Live mode switches can only be changed by the owner from the dashboard
 * (after MFA); agents and workflows can read them but never write them.
 */
export interface Settings {
  mode: { payments: "test" | "live"; supplierOrders: "test" | "live"; advertising: "test" | "live" };
  pause: { all: boolean; orders: boolean; advertising: boolean; supplierSpend: boolean; reason?: string };
  limits: {
    supplierDailyCents: number; supplierPerOrderCents: number;
    adDailyCents: number; adMonthlyCents: number;
    autoRefundMaxCents: number; // support agent can refund up to this without approval
    fraudHoldScore: number;
  };
  pricing: PricingPolicy;
  tax_registrations: TaxRegistrations;
  shipping: { flatCents: number; freeOverCents: number };
  research: {
    liveData: boolean;          // false: research the simulated market; true: real supplier/trend APIs
    autoListEnabled: boolean;   // list without asking when every rule passes
    minScore: number;           // auto-list threshold
    recommendScore: number;     // below this a candidate is rejected
    maxAutoListPerDay: number;
    requireLlmReview: boolean;  // with live data, an AI risk review must pass before auto-listing
  };
}

export const defaultSettings: Settings = {
  mode: { payments: "test", supplierOrders: "test", advertising: "test" },
  pause: { all: false, orders: false, advertising: false, supplierSpend: false },
  limits: { supplierDailyCents: 50000, supplierPerOrderCents: 25000, adDailyCents: 0, adMonthlyCents: 0, autoRefundMaxCents: 5000, fraudHoldScore: 60 },
  pricing: defaultPolicy,
  tax_registrations: { gstHst: true, provincial: [] },
  shipping: { flatCents: 899, freeOverCents: 7500 },
  research: { liveData: false, autoListEnabled: true, minScore: 70, recommendScore: 55, maxAutoListPerDay: 3, requireLlmReview: true },
};

export async function getSettings(c?: Db): Promise<Settings> {
  const r = await dbOrPool(c).query("SELECT key, value FROM settings");
  const s = structuredClone(defaultSettings) as unknown as Record<string, unknown>;
  for (const row of r.rows) s[row.key] = { ...(s[row.key] as object), ...row.value };
  return s as unknown as Settings;
}

export async function setSetting<K extends keyof Settings>(key: K, value: Settings[K], actor: string, c?: Db) {
  await dbOrPool(c).query(
    "INSERT INTO settings (key, value, updated_by, updated_at) VALUES ($1,$2,$3,now()) ON CONFLICT (key) DO UPDATE SET value=$2, updated_by=$3, updated_at=now()",
    [key, JSON.stringify(value), actor],
  );
  await audit(actor, "settings.update", { type: "settings", id: key }, { value }, c);
}

/** Emergency pause: stops new order acceptance, supplier spending and advertising immediately. */
export async function emergencyPause(actor: string, reason: string) {
  const s = await getSettings();
  await setSetting("pause", { ...s.pause, all: true, orders: true, advertising: true, supplierSpend: true, reason }, actor);
  await alert("critical", "emergency_pause", `Emergency pause activated: ${reason}`, { actor });
}

export async function resume(actor: string) {
  await setSetting("pause", { all: false, orders: false, advertising: false, supplierSpend: false }, actor);
  await audit(actor, "emergency_pause.lifted");
}

export const acceptingOrders = (s: Settings) => !s.pause.all && !s.pause.orders;
export const supplierSpendAllowed = (s: Settings) => !s.pause.all && !s.pause.supplierSpend;

export async function spentToday(category: string, c?: Db): Promise<number> {
  const r = await dbOrPool(c).query(
    "SELECT COALESCE(SUM(amount_cents),0)::int AS s FROM spend_ledger WHERE category=$1 AND at >= date_trunc('day', now() AT TIME ZONE 'America/Toronto') AT TIME ZONE 'America/Toronto'",
    [category],
  );
  return r.rows[0].s;
}
