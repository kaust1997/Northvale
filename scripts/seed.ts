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
  // ---- Phase 2: research keywords, the real CJ supplier (unapproved until the owner approves it), simulated market ----
  const kw: Record<string, string[]> = { kitchen: ["silicone utensils", "knife sharpener", "spice rack"], organization: ["closet organizer", "cable organizer", "shoe rack"], "winter-comfort": ["boot dryer", "thermal curtains", "ice scraper"] };
  for (const [slug, words] of Object.entries(kw)) await q("UPDATE categories SET research_keywords=$2 WHERE slug=$1 AND cardinality(research_keywords)=0", [slug, words]);
  await q("INSERT INTO suppliers (code, name, adapter, approved, country, rating) VALUES ('cj','CJdropshipping','cj',false,'CN',4.0) ON CONFLICT (code) DO NOTHING");
  const up = (base: number, n = 12) => Array.from({ length: n }, (_, i) => Math.round(base + i * 3 + (i % 3)));
  const flat = (base: number, n = 12) => Array.from({ length: n }, (_, i) => base + (i % 2 ? 2 : -2));
  const down = (base: number, n = 12) => Array.from({ length: n }, (_, i) => Math.max(5, base - i * 5));
  const winter = (n = 12) => Array.from({ length: n }, (_, i) => [90, 80, 50, 20, 8, 5, 5, 8, 25, 55, 85, 100][i]);
  // [id, supplier, title, keyword, category, cost, ship, dmin, dmax, stock, listed, rating, reviews, competitor, trend, facts]
  const market: [string, string, string, string, string, number, number, number, number, number, number, number | null, number, number | null, number[], Record<string, string>][] = [
    ["SM-001", "maple", "Silicone Cooking Utensil Set, 6 Pieces", "silicone utensils", "kitchen", 780, 450, 2, 5, 300, 420, 4.6, 380, 2999, up(55), { Pieces: "6", Material: "Food-grade silicone heads, wooden handles", "Heat resistance": "230 °C" }],
    ["SM-002", "harbour", "Silicone Utensil Set 12pcs with Holder", "silicone utensils", "kitchen", 1050, 900, 4, 8, 150, 6200, 4.3, 2100, 2499, flat(60), { Pieces: "12", Material: "Silicone, nylon core" }],
    ["SM-003", "maple", "Two-Stage Manual Knife Sharpener", "knife sharpener", "kitchen", 520, 380, 2, 5, 220, 310, 4.5, 260, 1999, up(40), { Stages: "2 (coarse, fine)", Material: "ABS body, tungsten carbide and ceramic rods" }],
    ["SM-004", "harbour", "Electric Knife Sharpener USB Rechargeable", "knife sharpener", "kitchen", 1400, 900, 5, 10, 80, 900, 4.1, 300, 3999, flat(30), { Power: "USB rechargeable lithium battery" }],
    ["SM-005", "maple", "Magnetic Spice Rack for Fridge, 3 Shelves", "spice rack", "kitchen", 1150, 1100, 3, 6, 120, 180, 4.4, 95, 3499, up(35), { Shelves: "3", Material: "Powder-coated steel", "Max load per shelf": "3 kg" }],
    ["SM-006", "maple", "Hanging Closet Organizer, 6 Shelves", "closet organizer", "organization", 890, 700, 2, 6, 260, 640, 4.5, 820, 2999, up(50), { Shelves: "6", Material: "Non-woven fabric, cardboard inserts", Dimensions: "30 × 30 × 120 cm" }],
    ["SM-007", "harbour", "Closet Organizer Bins Disney Frozen Edition", "closet organizer", "organization", 700, 600, 4, 8, 400, 350, 4.6, 200, 2499, up(45), { Material: "Fabric" }],
    ["SM-008", "maple", "Cable Management Box, Large", "cable organizer", "organization", 640, 600, 2, 5, 340, 280, 4.4, 410, 2499, up(42), { Material: "ABS plastic", Dimensions: "40 × 15.5 × 13.5 cm" }],
    ["SM-009", "harbour", "Reusable Cable Ties 100 Pack", "cable organizer", "organization", 210, 350, 6, 14, 900, 9800, 4.2, 5000, 899, flat(40), { Quantity: "100", Material: "Nylon hook and loop" }],
    ["SM-010", "maple", "Stackable Shoe Rack, 4 Tiers", "shoe rack", "organization", 1350, 1400, 3, 7, 90, 510, 4.3, 330, 3999, flat(48), { Tiers: "4", Material: "Steel tubes, plastic connectors", "Pairs held": "12" }],
    ["SM-011", "maple", "Boot and Glove Dryer, 4 Pairs", "boot dryer", "winter-comfort", 2400, 1500, 3, 6, 70, 140, 4.5, 160, 6999, winter(), { Capacity: "4 pairs", Power: "Plug-in, 120 V" }],
    ["SM-012", "maple", "Thermal Blackout Curtains, 2 Panels", "thermal curtains", "winter-comfort", 1650, 1100, 3, 6, 180, 760, 4.6, 940, 4999, winter(), { Panels: "2", Size: "132 × 213 cm each", Material: "Triple-weave polyester" }],
    ["SM-013", "harbour", "Snow Brush and Ice Scraper, Extendable", "ice scraper", "winter-comfort", 820, 700, 3, 7, 300, 430, 4.4, 520, 2799, winter(), { Length: "68–100 cm extendable", Material: "Aluminium pole, foam grip" }],
    ["SM-014", "harbour", "Ice Scraper Mitt", "ice scraper", "winter-comfort", 310, 450, 15, 25, 500, 2200, 3.7, 140, 999, down(70), { Material: "Polyester lining, ABS scraper" }],
    ["SM-015", "maple", "Miracle Detox Spice Rack Tea Set", "spice rack", "kitchen", 600, 500, 3, 6, 100, 50, 4.0, 10, 2499, up(30), { Contents: "Tea" }],
    ["SM-016", "harbour", "Premium Knife Sharpener Stone 1000/6000", "knife sharpener", "kitchen", 2600, 1400, 4, 9, 60, 1200, 4.7, 900, 3499, flat(35), { Grit: "1000 / 6000", Material: "Corundum whetstone, bamboo base" }],
  ];
  for (const m of market) {
    await q(`INSERT INTO sim_market (product_id, supplier_code, title, keyword, category_slug, cost_cents, shipping_cents, ship_days_min, ship_days_max, stock, listed_count, rating, review_count, competitor_price_cents, trend, facts)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) ON CONFLICT (product_id) DO NOTHING`, [...m.slice(0, 14), JSON.stringify(m[14]), JSON.stringify(m[15])]);
  }
  console.log("seeded sample data");
  await pool().end();
})();
