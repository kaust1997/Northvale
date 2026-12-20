/** A product found at a supplier, with only facts the supplier actually published. */
export interface RawCandidate {
  supplierCode: string;
  supplierProductId: string;
  supplierVariantId?: string;
  title: string;
  categorySlug: string;
  keyword: string;
  costCents: number;       // CAD
  shippingCents: number;   // CAD, to Canada
  shipDaysMin: number;
  shipDaysMax: number;
  stockQty: number;
  images: { url: string; alt: string; source: string }[];
  facts: Record<string, string>;
  signals: Signals;
}

export interface Signals {
  trend?: number[];               // recent interest series, oldest -> newest, 0..100
  listedCount?: number;           // how many stores list it at the supplier (demand proof, but also competition)
  rating?: number;                // supplier/marketplace review rating 0..5
  reviewCount?: number;
  competitorPriceCents?: number;  // lowest credible competitor price in CAD
  sources: string[];              // which data sources contributed
}

export interface CandidateSource {
  name: string;
  available(): boolean;
  /** skip() records why an item was left out, so nothing is dropped silently. */
  find(keyword: string, categorySlug: string, skip?: (reason: string) => void): Promise<RawCandidate[]>;
}

/** Demand signal for a keyword (e.g. Google Trends API). Returns null when the source isn't configured. */
export interface DemandSource {
  name: string;
  available(): boolean;
  interest(keyword: string): Promise<number[] | null>;
}
