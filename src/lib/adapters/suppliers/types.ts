export interface SupplierOfferSnapshot { sku: string; stockQty: number; costCents: number; shippingCents: number; shipDaysMin: number; shipDaysMax: number }
export interface SupplierOrderRequest {
  idempotencyKey: string;
  items: { sku: string; qty: number }[];
  address: { name: string; line1: string; line2: string; city: string; province: string; postal: string; country: string };
  maxCostCents: number; // supplier must refuse if the total would exceed this
}
export interface SupplierOrderResult { ref: string; status: "confirmed" | "rejected"; costCents: number; reason?: string }
export interface ShipmentStatus {
  status: "processing" | "shipped" | "in_transit" | "delivered" | "exception";
  carrier?: string; trackingNumber?: string; trackingUrl?: string; eta?: string; lastEvent?: string;
}
export interface SupplierAdapter {
  key: string;
  isLive: boolean;
  getOffers(skus: string[]): Promise<SupplierOfferSnapshot[]>;
  placeOrder(req: SupplierOrderRequest): Promise<SupplierOrderResult>;
  getShipment(ref: string): Promise<ShipmentStatus>;
}
export class SupplierUnavailableError extends Error {}
