import crypto from "node:crypto";
import { ChargeRequest, ChargeResult, PaymentProvider, RefundResult } from "./types";

/** Simulated card processor. Never sees card numbers; idempotent per key, like Stripe. */
const seen = new Map<string, ChargeResult | RefundResult>();

export const simulatedProvider: PaymentProvider = {
  key: "simulated",
  isLive: false,
  async charge(req: ChargeRequest): Promise<ChargeResult> {
    const prior = seen.get(req.idempotencyKey);
    if (prior) return prior as ChargeResult;
    const ref = "sim_pi_" + crypto.createHash("sha256").update(req.idempotencyKey).digest("hex").slice(0, 20);
    const fee = Math.round(req.amountCents * 0.029) + 30;
    let out: ChargeResult;
    switch (req.simScenario ?? "success") {
      case "decline": out = { ref, status: "failed", feeCents: 0, failureReason: "card_declined" }; break;
      case "insufficient_funds": out = { ref, status: "failed", feeCents: 0, failureReason: "insufficient_funds" }; break;
      case "fraudulent": out = { ref, status: "succeeded", feeCents: fee, riskLevel: "highest" }; break;
      default: out = { ref, status: "succeeded", feeCents: fee, riskLevel: "normal" };
    }
    seen.set(req.idempotencyKey, out);
    return out;
  },
  async refund(paymentRef: string, amountCents: number, idempotencyKey: string): Promise<RefundResult> {
    const prior = seen.get(idempotencyKey);
    if (prior) return prior as RefundResult;
    const out: RefundResult = { ref: "sim_re_" + crypto.createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 20), status: "succeeded" };
    seen.set(idempotencyKey, out);
    return out;
  },
};
