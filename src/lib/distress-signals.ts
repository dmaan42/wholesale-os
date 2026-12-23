/**
 * Canonical distress-signal taxonomy (Brain Phase 1).
 *
 * One list of signal ids used everywhere a lead's distress is shown,
 * tagged, filtered or counted: Find Deals, the Leads list builder,
 * the lead editor and imports. `signalCount` on a lead is simply how
 * many of these ids it carries — the super-stack score.
 *
 * `quickList` is set only where the data provider (BatchData) really
 * has a matching flag — verified against BatchData's published
 * quicklist table. Signals with no quickList (eviction, water
 * shut-off, fire damage, pre-lien, code violation) come from court /
 * city records and are tagged on the lead by hand or by import; they
 * are first-class categories here even though no provider search
 * filter exists for them.
 */
export interface DistressSignal {
  id: string;
  label: string;
  /** Where this signal normally comes from. */
  source: "batchdata" | "records";
  /** BatchData quickList value, when one exists. */
  quickList?: string;
}

export const DISTRESS_SIGNALS: DistressSignal[] = [
  { id: "absentee-owner", label: "Absentee Owner", source: "batchdata", quickList: "absentee-owner" },
  { id: "out-of-state-absentee-owner", label: "Out-of-State Owner", source: "batchdata", quickList: "out-of-state-absentee-owner" },
  { id: "vacant", label: "Vacant", source: "batchdata", quickList: "vacant" },
  { id: "preforeclosure", label: "Pre-Foreclosure", source: "batchdata", quickList: "preforeclosure" },
  { id: "tax-default", label: "Tax Delinquent", source: "batchdata", quickList: "tax-default" },
  { id: "notice-of-default", label: "Notice of Default", source: "batchdata", quickList: "notice-of-default" },
  { id: "notice-of-sale", label: "Notice of Sale", source: "batchdata", quickList: "notice-of-sale" },
  { id: "notice-of-lis-pendens", label: "Lis Pendens", source: "batchdata", quickList: "notice-of-lis-pendens" },
  { id: "active-auction", label: "Active Auction", source: "batchdata", quickList: "active-auction" },
  { id: "involuntary-lien", label: "Involuntary Lien", source: "batchdata", quickList: "involuntary-lien" },
  { id: "inherited", label: "Inherited", source: "batchdata", quickList: "inherited" },
  { id: "tired-landlord", label: "Tired Landlord", source: "batchdata", quickList: "tired-landlord" },
  { id: "high-equity", label: "High Equity", source: "batchdata", quickList: "high-equity" },
  { id: "free-and-clear", label: "Free & Clear", source: "batchdata", quickList: "free-and-clear" },
  // Court / city-record lists. No provider quicklist exists for these;
  // they are sourced from clerk, court, utility and fire-department
  // records and tagged onto leads directly.
  { id: "eviction", label: "Eviction / Unlawful Detainer", source: "records" },
  { id: "water-shutoff", label: "Water Shut-Off", source: "records" },
  { id: "fire-damage", label: "Fire Damage", source: "records" },
  { id: "pre-lien", label: "Pre-Lien (open case, fines accruing)", source: "records" },
  { id: "code-violation", label: "Code Violation", source: "records" },
];

const BY_ID = new Map(DISTRESS_SIGNALS.map((s) => [s.id, s]));
const BY_LABEL = new Map(
  DISTRESS_SIGNALS.map((s) => [s.label.toLowerCase(), s])
);
const BY_QUICKLIST = new Map(
  DISTRESS_SIGNALS.filter((s) => s.quickList).map((s) => [
    s.quickList as string,
    s,
  ])
);

export function signalLabel(id: string): string {
  return BY_ID.get(id)?.label ?? id;
}

/** Keep only known signal ids, de-duplicated. */
export function normalizeSignals(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const out: string[] = [];
  for (const v of ids) {
    if (typeof v === "string" && BY_ID.has(v) && !out.includes(v)) {
      out.push(v);
    }
  }
  return out;
}

/**
 * Canonicalize stored signal values on READ: accept canonical ids and
 * human-readable labels (any casing), return canonical ids only.
 * Rows written outside the app's write paths (manual SQL, older
 * imports) can carry label-form values like "Vacant" or
 * "Pre-Foreclosure"; without this, the Leads signal filter — which
 * compares against canonical ids — silently misses those leads even
 * though the row displays the signal. Unknown values are dropped.
 */
export function canonicalizeSignals(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  for (const v of values) {
    if (typeof v !== "string") continue;
    const sig =
      BY_ID.get(v) ?? BY_LABEL.get(v.trim().toLowerCase()) ?? null;
    if (sig && !out.includes(sig.id)) out.push(sig.id);
  }
  return out;
}

/**
 * Map human-readable flag labels (as returned by the property search)
 * back to canonical signal ids.
 */
export function signalIdsFromLabels(labels: unknown): string[] {
  if (!Array.isArray(labels)) return [];
  const out: string[] = [];
  for (const v of labels) {
    if (typeof v !== "string") continue;
    const sig = BY_LABEL.get(v.trim().toLowerCase());
    if (sig && !out.includes(sig.id)) out.push(sig.id);
  }
  return out;
}

/** Map BatchData quickList values to canonical signal ids. */
export function signalIdsFromQuickLists(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  for (const v of values) {
    if (typeof v !== "string") continue;
    const sig = BY_QUICKLIST.get(v);
    if (sig && !out.includes(sig.id)) out.push(sig.id);
  }
  return out;
}
