export type SimScenario = "success" | "decline" | "insufficient_funds" | "fraudulent";

export interface ChargeRequest {
  orderId: string;
  amountCents: number;
  currency: "CAD";
  idempotencyKey: string;
  email: string;
  /** Test mode only: which outcome the simulated provider should produce. */
  simScenario?: SimScenario;
}
export interface ChargeResult { ref: string; status: "succeeded" | "failed" | "pending"; feeCents: number; failureReason?: string; riskLevel?: "normal" | "elevated" | "highest" }
export interface RefundResult { ref: string; status: "succeeded" | "failed"; failureReason?: string }

export interface PaymentProvider {
  key: string;
  isLive: boolean;
  charge(req: ChargeRequest): Promise<ChargeResult>;
  refund(paymentRef: string, amountCents: number, idempotencyKey: string): Promise<RefundResult>;
}
