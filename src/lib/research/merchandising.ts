/**
 * Merchandising agent: turns verified supplier facts into a product page.
 * The LLM may only rephrase the facts it is given. A deterministic check rejects any copy that contains
 * a number, certification or claim that is not in the facts; the template is used instead.
 */
import { z } from "zod";
import { llmJson } from "../llm";
import { screen } from "./compliance";

export interface Listing { title: string; summary: string; description: string; seoDescription: string; generatedBy: "llm" | "template" }

const ListingSchema = z.object({
  title: z.string().describe("Clear product title, max 70 characters, no brand names, no hype words"),
  summary: z.string().describe("One sentence, max 160 characters"),
  description: z.string().describe("2–3 short paragraphs using only the given facts"),
  seoDescription: z.string().describe("Meta description, max 155 characters"),
});

const SYSTEM = `You write product pages for Northvale, a Canadian home-goods store that prioritises honesty over sales.
Rules:
- Use ONLY the facts provided. Never invent measurements, materials, certifications, warranties, reviews, awards, origins or health/safety claims.
- If a fact is missing, leave it out. Do not say "high quality", "best", "premium", "eco-friendly", "non-toxic", "BPA-free" or similar unless that exact claim is in the facts.
- Canadian English spelling. Plain, warm, practical tone. No emojis. No urgency or scarcity language.`;

const numbers = (s: string) => (s.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => n.replace(",", "."));

/** True if every number in the copy appears in the facts or title, and the copy adds no flagged claims. */
export function grounded(copy: string, facts: Record<string, string>, supplierTitle: string): { ok: boolean; problems: string[] } {
  const source = `${supplierTitle} ${Object.entries(facts).map(([k, v]) => `${k} ${v}`).join(" ")}`;
  const allowed = new Set(numbers(source));
  const problems = numbers(copy).filter((n) => !allowed.has(n)).map((n) => `unverified number "${n}"`);
  const srcFlags = new Set(screen(source).flags);
  for (const f of screen(copy).flags) if (!srcFlags.has(f)) problems.push(`new claim type "${f}"`);
  return { ok: problems.length === 0, problems };
}

function cleanTitle(t: string) {
  return t.replace(/\b(hot sale|new arrival|free shipping|wholesale|dropshipping|20\d\d)\b/gi, "").replace(/\s{2,}/g, " ").trim().slice(0, 70);
}

export function templateListing(supplierTitle: string, facts: Record<string, string>): Listing {
  const title = cleanTitle(supplierTitle);
  const factLine = Object.entries(facts).map(([k, v]) => `${k}: ${v}`).join(". ");
  return {
    title,
    summary: title,
    description: `${title}.${factLine ? `\n\n${factLine}.` : ""}\n\nShips from our partner supplier with tracking. See the delivery estimate above for current timing.`,
    seoDescription: `${title}. Shipped across Canada with tracking and 30-day returns.`.slice(0, 155),
    generatedBy: "template",
  };
}

export async function writeListing(supplierTitle: string, facts: Record<string, string>): Promise<Listing> {
  const out = await llmJson("merchandising", SYSTEM, `Supplier title: ${supplierTitle}\nVerified facts (JSON): ${JSON.stringify(facts)}`, ListingSchema, "low");
  if (!out) return templateListing(supplierTitle, facts);
  const all = `${out.title} ${out.summary} ${out.description} ${out.seoDescription}`;
  if (!grounded(all, facts, supplierTitle).ok) return templateListing(supplierTitle, facts);
  return { ...out, title: out.title.slice(0, 70), generatedBy: "llm" };
}
