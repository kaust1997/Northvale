import { simulatedSupplier } from "./simulated";
import { cjAdapter } from "./cj";
import { SupplierAdapter } from "./types";

/**
 * Adapter registry. Real integrations (CJdropshipping, Printful, Printify, Spocket via their official APIs)
 * are added in phase 2 and only used once settings.mode.supplierOrders is "live" and the owner has approved the supplier.
 */
export function supplierAdapter(adapterKey: string): SupplierAdapter {
  if (adapterKey.startsWith("sim:")) return simulatedSupplier(adapterKey.slice(4));
  if (adapterKey === "cj") return cjAdapter;
  throw new Error(`Supplier adapter "${adapterKey}" is not implemented yet`);
}
export * from "./types";
