/**
 * CJdropshipping adapter (official API v2.0, https://developers.cjdropshipping.com).
 * Auth: POST /authentication/getAccessToken {apiKey} -> accessToken (180 days), sent as header CJ-Access-Token.
 * Rate limit: 1 request/second, so calls are serialised and cached.
 *
 * Paths marked VERIFY were taken from the documentation index and must be confirmed against the
 * sandbox on first connection (the docs are long and some sections could not be read in full).
 *
 * Safety: placeOrder only pays from the CJ balance (payType=2) when settings.mode.supplierOrders is "live".
 * In test mode it refuses before any network call.
 */
import { one, q } from "../../db";
import { getSettings } from "../../controls";
import { SupplierAdapter, SupplierOfferSnapshot, SupplierOrderRequest, SupplierOrderResult, ShipmentStatus, SupplierUnavailableError } from "./types";

const BASE = process.env.CJ_API_BASE ?? "https://developers.cjdropshipping.com/api2.0/v1";
let last = 0;
async function throttle() { const wait = last + 1100 - Date.now(); if (wait > 0) await new Promise((r) => setTimeout(r, wait)); last = Date.now(); }

export async function cjToken(): Promise<string> { return token(); }

async function token(): Promise<string> {
  const cached = await one<{ value: { token: string } }>("SELECT value FROM api_cache WHERE key='cj:token' AND expires_at > now()");
  if (cached) return cached.value.token;
  const apiKey = process.env.CJ_API_KEY;
  if (!apiKey) throw new SupplierUnavailableError("CJ_API_KEY is not set");
  await throttle();
  const r = await fetch(`${BASE}/authentication/getAccessToken`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ apiKey }) });
  const j = await r.json();
  if (!j?.result || !j.data?.accessToken) throw new SupplierUnavailableError(`CJ auth failed: ${j?.message ?? r.status}`);
  await q("INSERT INTO api_cache (key, value, expires_at) VALUES ('cj:token',$1, now() + interval '170 days') ON CONFLICT (key) DO UPDATE SET value=$1, expires_at=EXCLUDED.expires_at", [JSON.stringify({ token: j.data.accessToken })]);
  return j.data.accessToken;
}

export async function cjGet<T = unknown>(path: string, params: Record<string, string | number | undefined>, cacheSeconds = 0): Promise<T> {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString();
  const key = `cj:${path}?${qs}`;
  if (cacheSeconds) {
    const c = await one<{ value: T }>("SELECT value FROM api_cache WHERE key=$1 AND expires_at > now()", [key]);
    if (c) return c.value;
  }
  await throttle();
  let r: Response;
  try { r = await fetch(`${BASE}${path}?${qs}`, { headers: { "CJ-Access-Token": await token() } }); }
  catch (e) { throw new SupplierUnavailableError(`CJ unreachable: ${(e as Error).message}`); }
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.result) throw new SupplierUnavailableError(`CJ ${path} failed: ${j?.message ?? r.status}`);
  if (cacheSeconds) await q("INSERT INTO api_cache (key, value, expires_at) VALUES ($1,$2, now() + ($3 || ' seconds')::interval) ON CONFLICT (key) DO UPDATE SET value=$2, expires_at=EXCLUDED.expires_at", [key, JSON.stringify(j.data), String(cacheSeconds)]);
  return j.data as T;
}

async function cjPost<T = unknown>(path: string, body: object): Promise<T> {
  await throttle();
  const r = await fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", "CJ-Access-Token": await token() }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.result) throw new SupplierUnavailableError(`CJ ${path} failed: ${j?.message ?? r.status}`);
  return j.data as T;
}

const toCents = (v: unknown) => Math.round(Number(String(v ?? "0").split("--")[0].trim()) * 100);
// CJ quotes prices in USD. Convert with the owner-configured rate (refreshed by finance job in phase 8).
const usdToCad = (cents: number) => Math.round(cents * Number(process.env.USD_CAD_RATE ?? 1.38));

export const cjAdapter: SupplierAdapter = {
  key: "cj",
  isLive: true,
  async getOffers(skus: string[]): Promise<SupplierOfferSnapshot[]> {
    // Our supplier_sku for CJ is the variant id (vid).
    const out: SupplierOfferSnapshot[] = [];
    for (const vid of skus) {
      // VERIFY: inventory by variant endpoint path.
      const inv = await cjGet<{ countryCode: string; totalInventoryNum?: number; storageNum?: number }[]>("/product/stock/queryByVid", { vid }, 900).catch(() => []);
      const variant = await cjGet<{ variantSellPrice?: number | string }>("/product/variant/queryByVid", { vid }, 3600).catch(() => null);
      const stock = (inv ?? []).reduce((a, w) => a + Number(w.totalInventoryNum ?? w.storageNum ?? 0), 0);
      const freight = await cjFreight(vid);
      // Without a confirmed shipping quote the item is treated as unavailable rather than guessed.
      out.push({ sku: vid, stockQty: freight ? stock : 0, costCents: usdToCad(toCents(variant?.variantSellPrice)), shippingCents: freight?.cents ?? 0, shipDaysMin: freight?.min ?? 0, shipDaysMax: freight?.max ?? 0 });
    }
    return out;
  },
  async placeOrder(req: SupplierOrderRequest): Promise<SupplierOrderResult> {
    const s = await getSettings();
    if (s.mode.supplierOrders !== "live") return { ref: "", status: "rejected", costCents: 0, reason: "Supplier orders are in test mode; CJ order not sent" };
    const data = await cjPost<{ orderId: string; orderAmount?: number; productAmount?: number; postageAmount?: number }>("/shopping/order/createOrderV2", {
      orderNumber: req.idempotencyKey.replace(/[^A-Za-z0-9-]/g, "-").slice(0, 50), // CJ rejects duplicate orderNumber: second line of idempotency
      shippingCountryCode: "CA", shippingCountry: "Canada", shippingProvince: req.address.province, shippingCity: req.address.city,
      shippingAddress: req.address.line1, shippingAddress2: req.address.line2, shippingZip: req.address.postal, shippingCustomerName: req.address.name,
      logisticName: process.env.CJ_LOGISTIC_NAME ?? "CJPacket Ordinary", fromCountryCode: process.env.CJ_FROM_COUNTRY ?? "CN",
      payType: 2, // pay from CJ balance: the owner controls how much is in that balance
      products: req.items.map((i) => ({ vid: i.sku, quantity: i.qty })),
    });
    const cost = usdToCad(Math.round(Number(data.orderAmount ?? (Number(data.productAmount ?? 0) + Number(data.postageAmount ?? 0))) * 100));
    if (cost > req.maxCostCents) return { ref: data.orderId, status: "rejected", costCents: cost, reason: "CJ total exceeds authorised maximum; cancel in CJ dashboard" };
    return { ref: data.orderId, status: "confirmed", costCents: cost };
  },
  async getShipment(ref: string): Promise<ShipmentStatus> {
    // VERIFY: order detail path and status values.
    const d = await cjGet<{ orderStatus?: string; trackNumber?: string; logisticName?: string }>("/shopping/order/getOrderDetail", { orderId: ref });
    const st = (d.orderStatus ?? "").toUpperCase();
    const tracking = d.trackNumber ? { carrier: d.logisticName, trackingNumber: d.trackNumber, trackingUrl: `https://www.17track.net/en/track?nums=${d.trackNumber}` } : {};
    if (st === "DELIVERED") return { status: "delivered", ...tracking, lastEvent: "Delivered" };
    if (st === "SHIPPED") return { status: "in_transit", ...tracking, lastEvent: "In transit" };
    if (st === "CANCELLED") return { status: "exception", lastEvent: "Cancelled by supplier" };
    return { status: d.trackNumber ? "shipped" : "processing", ...tracking };
  },
};

/** Shipping quote to Canada for one unit. VERIFY: path and field names (logisticName, logisticPrice, logisticAging "7-12"). */
export async function cjFreight(vid: string): Promise<{ cents: number; min: number; max: number; name: string } | null> {
  const key = `cj:freight:${vid}`;
  const c = await one<{ value: { cents: number; min: number; max: number; name: string } }>("SELECT value FROM api_cache WHERE key=$1 AND expires_at > now()", [key]);
  if (c) return c.value;
  // Errors propagate so the research run can report them instead of silently skipping.
  const opts = (await cjPost<{ logisticName: string; logisticPrice: number; logisticAging: string }[] | null>("/logistic/freightCalculate", {
    startCountryCode: process.env.CJ_FROM_COUNTRY ?? "CN", endCountryCode: "CA", products: [{ quantity: 1, vid }],
  })) ?? [];
  const preferred = process.env.CJ_LOGISTIC_NAME;
  const pick = opts.find((o) => o.logisticName === preferred) ?? [...opts].sort((a, b) => a.logisticPrice - b.logisticPrice)[0];
  if (!pick) return null;
  const [min, max] = String(pick.logisticAging).split("-").map((n) => Number(n.trim()));
  const v = { cents: usdToCad(Math.round(pick.logisticPrice * 100)), min: min || 7, max: max || min || 20, name: pick.logisticName };
  await q("INSERT INTO api_cache (key, value, expires_at) VALUES ($1,$2, now() + interval '1 day') ON CONFLICT (key) DO UPDATE SET value=$2, expires_at=EXCLUDED.expires_at", [key, JSON.stringify(v)]);
  return v;
}

/** Product search for the research agent: popular items by listing count. */
export interface CjListItem { id: string; nameEn: string; sku: string; bigImage: string; sellPrice: string; listedNum: number; threeCategoryName?: string; warehouseInventoryNum?: number }
export async function cjSearch(keyword: string, page = 1): Promise<CjListItem[]> {
  const data = await cjGet<{ content?: { productList?: CjListItem[] }[] }>("/product/listV2", { keyWord: keyword, page, size: 50, orderBy: 1, sort: "desc", countryCode: process.env.CJ_WAREHOUSE_COUNTRY }, 6 * 3600);
  return (data.content ?? []).flatMap((c) => c.productList ?? []);
}
export async function cjDetail(pid: string) {
  return cjGet<{ pid: string; productNameEn: string; description?: string; productWeight?: number; materialNameEn?: string; packingNameEn?: string; productImageSet?: string[]; categoryName?: string;
    variants?: { vid: string; variantNameEn?: string; variantSellPrice?: number; variantWeight?: number; variantLength?: number; variantWidth?: number; variantHeight?: number }[] }>("/product/query", { pid }, 24 * 3600);
}
export { usdToCad, toCents };
