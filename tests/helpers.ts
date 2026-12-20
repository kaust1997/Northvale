import { execSync } from "node:child_process";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://nv:nv@localhost:5432/northvale_test";
process.env.SIM_DAY_SECONDS = "1";
import { pool, q, one } from "../src/lib/db";

export async function resetDb() {
  await pool().query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  execSync("npx tsx scripts/migrate.ts && npx tsx scripts/seed.ts", { env: process.env, stdio: "ignore" });
}
export const variantId = async (slug: string) => (await one<{ id: number }>("SELECT v.id FROM variants v JOIN products p ON p.id=v.product_id WHERE p.slug=$1", [slug]))!.id;
export const addr = { name: "Test Customer", line1: "100 Queen St W", city: "Toronto", province: "ON" as const, postal: "M5H 2N2" };
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export { q, one, pool };
