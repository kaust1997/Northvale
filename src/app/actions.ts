"use server";
import crypto from "node:crypto";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { readCart, writeCart } from "@/lib/cart";
import { q, one } from "@/lib/db";
import { placeOrder, CheckoutError } from "@/lib/engine/orders";
import { Province } from "@/lib/engine/tax";
import { currentCustomer, createSession, hashPassword, verifyPassword, rateLimited, recordAttempt, logout } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { SimScenario } from "@/lib/adapters/payments";

const str = (f: FormData, k: string, max = 200) => String(f.get(k) ?? "").trim().slice(0, max);

export async function addToCart(f: FormData) {
  const variantId = Number(f.get("variantId"));
  const qty = Math.min(Math.max(Number(f.get("qty") ?? 1), 1), 20);
  const v = await one("SELECT 1 FROM variants v JOIN products p ON p.id=v.product_id WHERE v.id=$1 AND v.active AND p.status='active'", [variantId]);
  if (!v) return;
  const cart = await readCart();
  const ex = cart.find((l) => l.variantId === variantId);
  if (ex) ex.qty = Math.min(ex.qty + qty, 20); else cart.push({ variantId, qty });
  await writeCart(cart);
  redirect("/cart");
}

export async function updateCart(f: FormData) {
  const variantId = Number(f.get("variantId"));
  const qty = Number(f.get("qty"));
  const cart = (await readCart()).map((l) => (l.variantId === variantId ? { ...l, qty } : l)).filter((l) => l.qty > 0 && l.qty <= 20);
  await writeCart(cart);
  revalidatePath("/cart");
}

export async function checkout(_: unknown, f: FormData): Promise<{ error?: string; newKey?: string }> {
  const lines = await readCart();
  const me = await currentCustomer();
  let res;
  try {
    res = await placeOrder({
      checkoutKey: str(f, "checkoutKey", 64),
      email: me?.email ?? str(f, "email"),
      customerId: me?.id ?? null,
      address: { name: str(f, "name"), line1: str(f, "line1"), line2: str(f, "line2"), city: str(f, "city", 80), province: str(f, "province", 2) as Province, postal: str(f, "postal", 10) },
      lines,
      simScenario: (str(f, "simScenario", 20) || "success") as SimScenario,
    });
  } catch (e) {
    if (e instanceof CheckoutError) return { error: e.message };
    console.error(e);
    return { error: "Something went wrong and you have not been charged. Please try again." };
  }
  // A declined attempt stays on record (it feeds fraud checks); a retry gets a fresh idempotency key.
  if (res.status === "payment_failed") return { error: "Your payment was declined and you have not been charged. Please try another payment method.", newKey: crypto.randomUUID() };
  if (me && f.get("marketing") === "on") await q("UPDATE customers SET marketing_consent=true, consent_at=now() WHERE id=$1", [me.id]);
  await writeCart([]);
  redirect(`/orders/${res.number}?t=${res.lookupToken}&new=1`);
}

export async function register(_: unknown, f: FormData): Promise<{ error?: string }> {
  const email = str(f, "email").toLowerCase();
  const pw = String(f.get("password") ?? "");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "Please enter a valid email." };
  if (pw.length < 10) return { error: "Use a password of at least 10 characters." };
  const consent = f.get("marketing") === "on";
  const existing = await one<{ id: string; password_hash: string | null }>("SELECT id, password_hash FROM customers WHERE email=$1", [email]);
  if (existing?.password_hash) return { error: "An account with this email already exists. Try signing in." };
  const row = existing
    ? await one<{ id: string }>("UPDATE customers SET password_hash=$2, name=$3 WHERE id=$1 RETURNING id", [existing.id, hashPassword(pw), str(f, "name")])
    : await one<{ id: string }>("INSERT INTO customers (email, name, password_hash, marketing_consent, consent_at) VALUES ($1,$2,$3,$4,$5) RETURNING id",
        [email, str(f, "name"), hashPassword(pw), consent, consent ? new Date() : null]);
  // Link earlier guest orders placed with the same email.
  await q("UPDATE orders SET customer_id=$1 WHERE email=$2 AND customer_id IS NULL", [row!.id, email]);
  await audit(`customer:${row!.id}`, "customer.registered", { type: "customer", id: row!.id }, { marketingConsent: consent });
  await createSession({ customerId: row!.id });
  redirect("/account");
}

export async function login(_: unknown, f: FormData): Promise<{ error?: string }> {
  const email = str(f, "email").toLowerCase();
  if (await rateLimited(email)) return { error: "Too many attempts. Please wait 15 minutes and try again." };
  const c = await one<{ id: string; password_hash: string | null }>("SELECT id, password_hash FROM customers WHERE email=$1", [email]);
  const ok = !!c?.password_hash && verifyPassword(String(f.get("password") ?? ""), c.password_hash);
  await recordAttempt(email, ok);
  if (!ok) return { error: "Email or password is incorrect." };
  await createSession({ customerId: c!.id });
  redirect("/account");
}

export async function signOut() {
  await logout();
  redirect("/");
}

export async function lookupOrder(_: unknown, f: FormData): Promise<{ error?: string }> {
  const number = str(f, "number").toUpperCase();
  const email = str(f, "email").toLowerCase();
  if (await rateLimited(`track:${email}`)) return { error: "Too many attempts. Please wait 15 minutes." };
  const o = await one<{ lookup_token: string }>("SELECT lookup_token FROM orders WHERE number=$1 AND email=$2", [number, email]);
  await recordAttempt(`track:${email}`, !!o);
  if (!o) return { error: "We couldn't find an order with that number and email." };
  redirect(`/orders/${number}?t=${o.lookup_token}`);
}

export async function contact(_: unknown, f: FormData): Promise<{ ok?: boolean; error?: string }> {
  const email = str(f, "email").toLowerCase();
  const body = str(f, "message", 5000);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || body.length < 5) return { error: "Please include your email and a message." };
  const number = str(f, "order").toUpperCase();
  const order = number ? await one<{ id: string }>("SELECT id FROM orders WHERE number=$1 AND email=$2", [number, email]) : null;
  const t = await one<{ id: string; number: number }>("INSERT INTO tickets (email, order_id, subject, category) VALUES ($1,$2,$3,$4) RETURNING id, number",
    [email, order?.id ?? null, str(f, "subject") || "Website enquiry", str(f, "topic", 30) || "general"]);
  await q("INSERT INTO ticket_messages (ticket_id, author, body) VALUES ($1,'customer',$2)", [t!.id, body]);
  await q("INSERT INTO outbox (channel, recipient, template, data) VALUES ('email',$1,'ticket_received',$2)", [email, JSON.stringify({ ticket: t!.number })]);
  return { ok: true };
}

export async function notifyRestock(f: FormData) {
  const email = str(f, "email").toLowerCase();
  const variantId = Number(f.get("variantId"));
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) await q("INSERT INTO restock_subscriptions (variant_id, email) VALUES ($1,$2) ON CONFLICT DO NOTHING", [variantId, email]);
  redirect(`${str(f, "back")}?notify=1`);
}

export async function startReturn(_: unknown, f: FormData): Promise<{ ok?: boolean; error?: string }> {
  const number = str(f, "number").toUpperCase();
  const email = str(f, "email").toLowerCase();
  const reason = str(f, "reason", 40);
  const details = str(f, "details", 3000);
  const o = await one<{ id: string; status: string }>("SELECT id, status FROM orders WHERE number=$1 AND email=$2", [number, email]);
  if (!o) return { error: "We couldn't find an order with that number and email." };
  const delivered = await one<{ at: Date }>("SELECT at FROM order_events WHERE order_id=$1 AND kind='delivered' ORDER BY at DESC LIMIT 1", [o.id]);
  const damaged = reason === "damaged" || reason === "defective" || reason === "wrong_item";
  if (!damaged) {
    if (!delivered) return { error: "This order hasn't been delivered yet. If you'd like to cancel instead, please contact us." };
    if (Date.now() - new Date(delivered.at).getTime() > 30 * 86400_000) return { error: "This order is outside our 30-day return window. Please contact us and we'll see what we can do." };
  }
  const t = await one<{ id: string; number: number }>(
    "INSERT INTO tickets (email, order_id, subject, category, priority) VALUES ($1,$2,$3,'return',$4) RETURNING id, number",
    [email, o.id, `Return request ${number}: ${reason}`, damaged ? "high" : "normal"]);
  await q("INSERT INTO ticket_messages (ticket_id, author, body) VALUES ($1,'customer',$2)", [t!.id, `Reason: ${reason}\n${details}`]);
  await q("INSERT INTO order_events (order_id, kind, message) VALUES ($1,'return_requested',$2)", [o.id, `Return request #${t!.number} received. We'll email return instructions within one business day.`]);
  await audit(`customer:${email}`, "return.requested", { type: "order", id: o.id }, { reason, ticket: t!.number });
  return { ok: true };
}
