import { Settings } from "../../controls";
import { simulatedProvider } from "./simulated";
import { PaymentProvider } from "./types";

/**
 * Live providers (Stripe, PayPal) are added in phase 3 using their official SDKs and hosted checkout,
 * so card data never touches our servers. Until the owner verifies the accounts and switches
 * settings.mode.payments to "live", every charge goes to the simulator.
 */
export function paymentProvider(s: Settings): PaymentProvider {
  if (s.mode.payments === "live") throw new Error("Live payments are not configured yet (phase 3). Switch payments back to test mode.");
  return simulatedProvider;
}
export * from "./types";
