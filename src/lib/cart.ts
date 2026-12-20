import { cookies } from "next/headers";
import { CartLine } from "./engine/orders";

const NAME = "nv_cart";
export async function readCart(): Promise<CartLine[]> {
  try {
    const raw = (await cookies()).get(NAME)?.value;
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((l) => Number.isInteger(l.variantId) && Number.isInteger(l.qty) && l.qty > 0 && l.qty <= 20).slice(0, 30) : [];
  } catch { return []; }
}
export async function writeCart(lines: CartLine[]) {
  (await cookies()).set(NAME, JSON.stringify(lines), { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 30 });
}
