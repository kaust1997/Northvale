/**
 * Seeds SAMPLE data for test mode: categories, two simulated suppliers, demonstration products.
 * Sample products are marked is_sample and are not real offers.
 */
import { pool, q, one } from "../src/lib/db";
import { computePrice, defaultPolicy } from "../src/lib/engine/pricing";

const categories = [
  { slug: "kitchen", name: "Kitchen", description: "Durable tools for everyday cooking.", auto: true },
  { slug: "organization", name: "Home Organization", description: "Storage that keeps small spaces tidy.", auto: true },
  { slug: "winter-comfort", name: "Winter Comfort", description: "Warm layers and cozy essentials for Canadian winters.", auto: true },
  { slug: "bath", name: "Bath", description: "Simple, well-made bathroom basics.", auto: false },
];

// [slug, title, category, summary, specs, supplier cost, shipping, stock A, stock B (alt supplier, identical item) ]
const products: [string, string, string, string, Record<string, string>, number, number, number, number | null][] = [
  ["cast-iron-skillet-10", "Pre-Seasoned Cast Iron Skillet, 10 in", "kitchen", "A heavy skillet that goes from stovetop to oven to campfire.", { Diameter: "10 in (25.4 cm)", Material: "Cast iron", Weight: "2.3 kg" }, 1450, 650, 40, 25],
  ["bamboo-utensil-set", "Bamboo Cooking Utensil Set (5 pieces)", "kitchen", "Gentle on non-stick pans; includes a spatula, spoons and a turner.", { Pieces: "5", Material: "Bamboo" }, 520, 380, 120, null],
  ["glass-meal-prep-containers", "Glass Meal Prep Containers, Set of 5", "kitchen", "Oven-safe glass with snap-lock lids.", { Capacity: "850 mL each", Material: "Borosilicate glass, PP lids" }, 1380, 900, 60, 30],
  ["stackable-pantry-bins", "Stackable Clear Pantry Bins, Set of 4", "organization", "See what you have at a glance and stack to save shelf space.", { Material: "PET plastic", Dimensions: "30 × 20 × 15 cm" }, 1100, 800, 75, null],
  ["drawer-dividers", "Adjustable Drawer Dividers, Pack of 4", "organization", "Spring-loaded dividers that fit drawers 32–44 cm deep.", { Material: "Bamboo", Range: "32–44 cm" }, 900, 500, 0, 0],
  ["entryway-boot-tray", "Entryway Boot Tray, 75 cm", "winter-comfort", "Catches slush and salt before it reaches your floor.", { Length: "75 cm", Material: "Recycled rubber" }, 950, 1100, 50, null],
  ["sherpa-throw-blanket", "Sherpa Fleece Throw Blanket", "winter-comfort", "Soft fleece on one side, sherpa on the other.", { Size: "127 × 152 cm", Material: "100% polyester" }, 1500, 900, 45, 20],
  ["merino-wool-socks-3pk", "Merino Wool Blend Socks, 3 Pack", "winter-comfort", "Warm, breathable everyday socks.", { Material: "50% merino wool, 30% nylon, 20% acrylic", Sizes: "M / L" }, 1050, 300, 200, null],
];

(async () => {
  for (const [i, c] of categories.entries())
    await q("INSERT INTO categories (slug, name, description, approved_for_auto_listing, sort) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (slug) DO NOTHING", [c.slug, c.name, c.description, c.auto, i]);
  await q(`INSERT INTO suppliers (code, name, adapter, approved, country, rating, avg_processing_days, on_time_rate, defect_rate)
           VALUES ('maple', 'Maple Wholesale (simulated)', 'sim:maple', true, 'CA', 4.6, 1.5, 0.96, 0.01),
                  ('harbour', 'Harbour Fulfilment (simulated)', 'sim:harbour', true, 'CA', 4.2, 2.5, 0.91, 0.02)
           ON CONFLICT (code) DO NOTHING`);
  const maple = (await one<{ id: number }>("SELECT id FROM suppliers WHERE code='maple'"))!.id;
  const harbour = (await one<{ id: number }>("SELECT id FROM suppliers WHERE code='harbour'"))!.id;

  for (const [slug, title, cat, summary, specs, cost, ship, stockA, stockB] of products) {
    const catId = (await one<{ id: number }>("SELECT id FROM categories WHERE slug=$1", [cat]))!.id;
    const p = await one<{ id: number }>(
      `INSERT INTO products (slug, title, summary, description, specs, category_id, status, is_sample) VALUES ($1,$2,$3,$4,$5,$6,$7,true)
       ON CONFLICT (slug) DO UPDATE SET title=EXCLUDED.title RETURNING id`,
      [slug, title, summary, `${summary}\n\nThis is a sample product used while the store runs in test mode. Specifications shown are placeholders and will be replaced with supplier-verified data before any real listing.`,
       JSON.stringify(specs), catId, stockA + (stockB ?? 0) > 0 ? "active" : "paused"]);
    const price = computePrice({ supplierCostCents: cost, shippingCostCents: ship, policy: defaultPolicy }).priceCents;
    const sku = `NV-${slug.toUpperCase().slice(0, 18)}`;
    const v = await one<{ id: number }>(
      "INSERT INTO variants (product_id, sku, price_cents, available_qty) VALUES ($1,$2,$3,$4) ON CONFLICT (sku) DO UPDATE SET price_cents=EXCLUDED.price_cents RETURNING id",
      [p!.id, sku, price, stockA + (stockB ?? 0)]);
    if (stockA + (stockB ?? 0) === 0) await q("UPDATE products SET pause_reason='out_of_stock' WHERE id=$1", [p!.id]);
    await q("INSERT INTO sim_supplier_catalog (supplier_code, sku, stock, cost_cents, shipping_cents, ship_days_min, ship_days_max) VALUES ('maple',$1,$2,$3,$4,3,6) ON CONFLICT DO NOTHING", [`M-${slug}`, stockA, cost, ship]);
    await q("INSERT INTO supplier_offers (variant_id, supplier_id, supplier_sku, cost_cents, shipping_cents, ship_days_min, ship_days_max, stock_qty, priority) VALUES ($1,$2,$3,$4,$5,3,6,$6,10) ON CONFLICT DO NOTHING",
      [v!.id, maple, `M-${slug}`, cost, ship, stockA]);
    if (stockB != null) {
      await q("INSERT INTO sim_supplier_catalog (supplier_code, sku, stock, cost_cents, shipping_cents, ship_days_min, ship_days_max) VALUES ('harbour',$1,$2,$3,$4,4,8) ON CONFLICT DO NOTHING", [`H-${slug}`, stockB, cost + 80, ship + 50]);
      await q("INSERT INTO supplier_offers (variant_id, supplier_id, supplier_sku, cost_cents, shipping_cents, ship_days_min, ship_days_max, stock_qty, priority) VALUES ($1,$2,$3,$4,$5,4,8,$6,20) ON CONFLICT DO NOTHING",
        [v!.id, harbour, `H-${slug}`, cost + 80, ship + 50, stockB]);
    }
  }
  console.log("seeded sample data");
  await pool().end();
})();
