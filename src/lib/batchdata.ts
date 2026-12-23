/**
 * Server-only BatchData API helpers (property data + skip tracing).
 * Never import from client components — these handle private API keys.
 *
 * Credentials are per-user: each customer connects their own BatchData
 * account in Settings → Data & Skip Tracing, and lookups are billed to
 * THEIR BatchData account, never the app owner's. Use resolveBatchDataCreds()
 * to load the caller's key.
 *
 * BatchData API docs: https://docs.batchdata.com/
 * Auth: `Authorization: Bearer <api_key>`.
 * Skip trace: POST /api/v1/property/skip-trace
 *   body: { requests: [{ propertyAddress: { street, city, state, zip } }] }
 * Property search: POST /api/v1/property/search
 *   body: { searchCriteria: {...}, options: { take, skip, sort, datasets } }
 *   Multiple searchCriteria are AND-ed. take: 0 returns count only
 *   (meta.resultsFound), billed at the 1-record minimum.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { getServiceSupabase } from "./server-supabase";

const BATCHDATA_BASE = "https://api.batchdata.com";

/** Estimated billable cost per matched person record, in cents. */
export const SKIP_TRACE_COST_CENTS_PER_MATCH = 15;

export interface BatchDataCreds {
  apiKey: string;
}

/**
 * Load the calling user's BatchData API key from their profile.
 * Throws a clear, user-actionable error when they haven't connected it.
 */
export async function resolveBatchDataCreds(
  supabase: SupabaseClient,
  userId: string
): Promise<BatchDataCreds> {
  const { data, error } = await getServiceSupabase()
    .from("profiles")
    .select("batchdata_api_key")
    .eq("id", userId)
    .single();
  if (error || !data?.batchdata_api_key) {
    throw new Error(
      "Skip tracing isn't connected — open Settings → Data & Skip Tracing and connect your BatchData account first."
    );
  }
  return { apiKey: data.batchdata_api_key as string };
}

async function batchDataFetch(
  path: string,
  creds: BatchDataCreds,
  init?: RequestInit
): Promise<any> {
  const res = await fetch(`${BATCHDATA_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${creds.apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...((init?.headers as Record<string, string>) ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      (data as { message?: string; error?: string })?.message ||
      (data as { error?: string })?.error ||
      `BatchData API error ${res.status}`;
    const err = new Error(msg) as Error & { batchDataStatus?: number };
    err.batchDataStatus = res.status;
    throw err;
  }
  return data;
}

export interface SkipTracePhone {
  number: string;
  type: string | null;
  dnc: boolean;
  litigator: boolean;
}

export interface SkipTracePerson {
  name: string | null;
  phones: SkipTracePhone[];
  emails: string[];
}

export interface SkipTraceResult {
  ownerName: string | null;
  persons: SkipTracePerson[];
  /** Number of matched person records (what BatchData bills on). */
  matchedCount: number;
}

function toBool(v: unknown): boolean {
  return v === true || v === 1 || String(v).toLowerCase() === "true";
}

function cleanDigits(raw: string | null | undefined): string {
  return (raw || "").replace(/\D/g, "");
}

/**
 * Normalize BatchData's skip-trace response into a stable shape.
 * The API has shipped v1/v3 variants with slightly different field names,
 * so this checks several known shapes defensively.
 */
export function normalizeSkipTraceResponse(data: any): SkipTraceResult {
  const out: SkipTraceResult = { ownerName: null, persons: [], matchedCount: 0 };

  const root = data?.results?.[0] ?? data?.result ?? data ?? {};
  const owner = root.owner ?? root ?? {};

  // Owner name candidates across API versions.
  out.ownerName =
    owner.name ??
    owner.ownerName ??
    (owner.firstName || owner.lastName
      ? `${owner.firstName ?? ""} ${owner.lastName ?? ""}`.trim()
      : null) ??
    null;

  const rawPersons: any[] =
    owner.persons ?? owner.people ?? owner.contacts ?? (Array.isArray(root.persons) ? root.persons : []);

  for (const p of rawPersons) {
    const name =
      p.name ??
      p.fullName ??
      (p.firstName || p.lastName
        ? `${p.firstName ?? ""} ${p.lastName ?? ""}`.trim()
        : null);

    const rawPhones: any[] =
      p.phoneNumbers ?? p.phones ?? p.phone_numbers ?? [];
    const phones: SkipTracePhone[] = [];
    for (const ph of rawPhones) {
      const num = cleanDigits(
        typeof ph === "string" ? ph : (ph.number ?? ph.phoneNumber ?? ph.phone ?? "")
      );
      if (!num) continue;
      phones.push({
        number: num,
        type: (typeof ph === "object" ? (ph.type ?? ph.phoneType ?? null) : null) as string | null,
        dnc: typeof ph === "object" ? toBool(ph.dnc ?? ph.doNotCall ?? ph.DNC) : false,
        litigator: typeof ph === "object" ? toBool(ph.litigator ?? ph.isLitigator) : false,
      });
    }

    const rawEmails: any[] = p.emails ?? p.emailAddresses ?? [];
    const emails: string[] = [];
    for (const e of rawEmails) {
      const addr = typeof e === "string" ? e : (e.email ?? e.emailAddress ?? "");
      if (addr && typeof addr === "string" && addr.includes("@")) emails.push(addr);
    }

    // Only count persons that actually have contact data (billable matches).
    if (phones.length > 0 || emails.length > 0 || name) {
      out.persons.push({ name, phones, emails });
    }
  }

  // Fallback: some responses put phones directly on the owner object.
  if (out.persons.length === 0) {
    const directPhones: any[] = owner.phoneNumbers ?? owner.phones ?? [];
    if (directPhones.length > 0) {
      const phones: SkipTracePhone[] = [];
      for (const ph of directPhones) {
        const num = cleanDigits(
          typeof ph === "string" ? ph : (ph.number ?? ph.phoneNumber ?? "")
        );
        if (!num) continue;
        phones.push({
          number: num,
          type: (typeof ph === "object" ? (ph.type ?? null) : null) as string | null,
          dnc: typeof ph === "object" ? toBool(ph.dnc ?? ph.doNotCall) : false,
          litigator: typeof ph === "object" ? toBool(ph.litigator) : false,
        });
      }
      if (phones.length > 0) {
        out.persons.push({ name: out.ownerName, phones, emails: [] });
      }
    }
  }

  out.matchedCount = out.persons.length;
  if (!out.ownerName && out.persons[0]?.name) {
    out.ownerName = out.persons[0].name;
  }
  return out;
}

export interface SkipTraceAddress {
  street: string;
  city?: string;
  state: string;
  zip?: string;
}

/**
 * Skip trace a property address. Returns normalized owner/contact data.
 * Each matched person record counts as billable usage on the user's
 * BatchData account.
 */
export async function skipTraceProperty(
  creds: BatchDataCreds,
  address: SkipTraceAddress
): Promise<SkipTraceResult> {
  const data = await batchDataFetch("/api/v1/property/skip-trace", creds, {
    method: "POST",
    body: JSON.stringify({
      requests: [
        {
          propertyAddress: {
            street: address.street,
            ...(address.city ? { city: address.city } : {}),
            state: address.state,
            ...(address.zip ? { zip: address.zip } : {}),
          },
        },
      ],
    }),
  });
  return normalizeSkipTraceResponse(data);
}

/** First phone that is neither DNC nor litigator-flagged, or null. */
export function firstCallablePhone(result: SkipTraceResult): string | null {
  for (const person of result.persons) {
    for (const phone of person.phones) {
      if (!phone.dnc && !phone.litigator) return phone.number;
    }
  }
  return null;
}

// ==================== Comps ====================

/** Subject property details resolved from BatchData for comp matching. */
export interface CompSubject {
  street: string;
  city: string;
  state: string;
  zip: string;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  yearBuilt: number | null;
  propertyType: string | null;
  latitude: number | null;
  longitude: number | null;
  estimatedValue: number | null;
}

/** A single comparable sold property. */
export interface Comp {
  street: string;
  city: string;
  state: string;
  zip: string;
  salePrice: number;
  saleDate: string | null;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  yearBuilt: number | null;
  /** Miles from the subject property (null when coordinates unavailable). */
  distanceMiles: number | null;
  pricePerSqft: number | null;
}

export interface CompsArv {
  /** Average of comp sale prices. */
  average: number;
  /** Median of comp sale prices. */
  median: number;
  /** Average $/sqft across comps × subject sqft (null when sqft unknown). */
  sqftBased: number | null;
  count: number;
}

export interface CompsResult {
  subject: CompSubject;
  comps: Comp[];
  arv: CompsArv;
  /** Total BatchData records billed for this request. */
  billedRecords: number;
}

export interface GetCompsInput {
  street: string;
  city: string;
  state: string;
  zip: string;
  /** Search radius in miles. Default 1. */
  radiusMiles?: number;
  /** Only sales within this many months. Default 12. */
  monthsBack?: number;
  /** Max comps to return. Default 10. */
  maxComps?: number;
}

function toNum(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function toLatLng(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Great-circle distance in miles between two lat/lng points. */
function haversineMiles(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 3958.8; // Earth radius in miles
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function rawAddress(raw: any) {
  return raw?.address ?? {};
}

function extractSubject(raw: any, fallback: GetCompsInput): CompSubject {
  const address = rawAddress(raw);
  const building = raw?.building ?? {};
  const general = raw?.general ?? {};
  const valuation = raw?.valuation ?? {};
  return {
    street: String(address.street ?? fallback.street),
    city: String(address.city ?? fallback.city),
    state: String(address.state ?? fallback.state),
    zip: String(address.zip ?? fallback.zip),
    beds: toNum(building.bedroomCount),
    baths: toNum(building.bathroomCount ?? building.calculatedBathroomCount),
    sqft: toNum(building.livingAreaSquareFeet ?? building.totalBuildingAreaSquareFeet),
    yearBuilt: toNum(building.yearBuilt),
    propertyType:
      (general.propertyTypeDetail as string | undefined) ??
      (general.propertyTypeCategory as string | undefined) ??
      null,
    latitude: toLatLng(address.latitude ?? address.lat),
    longitude: toLatLng(address.longitude ?? address.lng ?? address.lon),
    estimatedValue: toNum(valuation.estimatedValue),
  };
}

function extractComp(raw: any, subject: CompSubject): Comp | null {
  const address = rawAddress(raw);
  const building = raw?.building ?? {};
  const sale = raw?.sale ?? {};
  const listing = raw?.listing ?? {};

  const salePrice =
    toNum(sale.lastSalePrice) ??
    toNum(listing.soldPrice) ??
    toNum(sale.lastSaleAmount);
  if (salePrice === null) return null;

  const saleDate =
    (sale.lastSaleDate as string | undefined) ??
    (listing.soldDate as string | undefined) ??
    null;

  const lat = toLatLng(address.latitude ?? address.lat);
  const lng = toLatLng(address.longitude ?? address.lng ?? address.lon);
  const distanceMiles =
    subject.latitude !== null &&
    subject.longitude !== null &&
    lat !== null &&
    lng !== null
      ? Math.round(haversineMiles(subject.latitude, subject.longitude, lat, lng) * 10) / 10
      : null;

  const sqft = toNum(
    building.livingAreaSquareFeet ?? building.totalBuildingAreaSquareFeet
  );

  return {
    street: String(address.street ?? ""),
    city: String(address.city ?? ""),
    state: String(address.state ?? ""),
    zip: String(address.zip ?? ""),
    salePrice,
    saleDate,
    beds: toNum(building.bedroomCount),
    baths: toNum(building.bathroomCount ?? building.calculatedBathroomCount),
    sqft,
    yearBuilt: toNum(building.yearBuilt),
    distanceMiles,
    pricePerSqft:
      sqft !== null ? Math.round((salePrice / sqft) * 100) / 100 : null,
  };
}

/**
 * Find comparable sold properties for a subject address and estimate ARV.
 *
 * Two BatchData calls: (1) resolve the subject property for its
 * beds/baths/sqft/coordinates, (2) pull recent sold properties in the
 * same ZIP/city and filter to true comparables locally (distance via
 * haversine, size similarity). Local filtering is used instead of the
 * undocumented geoLocationDistance filter shape so behavior is
 * deterministic.
 *
 * Each returned property record is billable on the user's BatchData
 * account: 1 for the subject lookup + up to `take` for the comp pull.
 */
export async function getComps(
  creds: BatchDataCreds,
  input: GetCompsInput
): Promise<CompsResult> {
  const radiusMiles = Math.min(Math.max(Number(input.radiusMiles) || 1, 0.25), 10);
  const monthsBack = Math.min(Math.max(Number(input.monthsBack) || 12, 1), 36);
  const maxComps = Math.min(Math.max(Number(input.maxComps) || 10, 3), 20);

  // 1) Resolve the subject property.
  const subjectCriteria: PropertySearchCriteria = {
    address: {
      street: { equals: input.street.trim() },
      city: { equals: input.city.trim() },
      state: { equals: input.state.trim().toUpperCase() },
      ...(input.zip.trim() ? { zip: { equals: input.zip.trim() } } : {}),
    },
  };
  let subjectRaw: any | null = null;
  let billed = 0;
  const subjectRes = await searchProperties(creds, subjectCriteria, { take: 1 });
  billed += Math.max(subjectRes.resultCount, 1);
  subjectRaw = subjectRes.properties[0] ?? null;

  // Fallback: looser street match when the exact address doesn't hit.
  if (!subjectRaw) {
    const loose = await searchProperties(
      creds,
      {
        address: {
          street: { contains: input.street.trim() },
          city: { equals: input.city.trim() },
          state: { equals: input.state.trim().toUpperCase() },
        },
      },
      { take: 5 }
    );
    billed += Math.max(loose.resultCount, 1);
    subjectRaw =
      loose.properties.find((p: any) => {
        const z = String(rawAddress(p).zip ?? "");
        return !input.zip.trim() || z.startsWith(input.zip.trim().slice(0, 5));
      }) ?? null;
  }
  if (!subjectRaw) {
    throw new Error(
      "Couldn't find that property in the BatchData database — double-check the address."
    );
  }
  const subject = extractSubject(subjectRaw, input);

  // 2) Pull recent sold properties in the same area.
  const cutoff = new Date();
  cutoff.setMonth(cutoff.getMonth() - monthsBack);
  const compCriteria: PropertySearchCriteria = {
    address: {
      city: { equals: subject.city },
      state: { equals: subject.state },
      ...(subject.zip ? { zip: { equals: subject.zip } } : {}),
    },
    listing: { status: { equals: "Sold" } },
    sale: { lastSaleDate: { minDate: cutoff.toISOString().slice(0, 10) } },
    ...(subject.propertyType
      ? { general: { propertyTypeDetail: { equals: subject.propertyType } } }
      : {}),
  };
  const compRes = await searchProperties(creds, compCriteria, {
    take: 100,
    sort: { "sale.lastSaleDate": "desc" },
  });
  billed += compRes.resultCount;

  // 3) Filter to true comparables.
  const subjectKey = `${subject.street.toLowerCase()}|${subject.zip}`;
  const candidates: Comp[] = [];
  for (const raw of compRes.properties) {
    const comp = extractComp(raw, subject);
    if (!comp) continue;
    // Exclude the subject property itself.
    const key = `${comp.street.toLowerCase()}|${comp.zip}`;
    if (key === subjectKey) continue;
    // Distance gate (skipped when coordinates are unavailable).
    if (comp.distanceMiles !== null && comp.distanceMiles > radiusMiles) continue;
    // Size similarity gates (skipped when a side is unknown).
    if (
      subject.beds !== null &&
      comp.beds !== null &&
      Math.abs(comp.beds - subject.beds) > 1
    )
      continue;
    if (
      subject.baths !== null &&
      comp.baths !== null &&
      Math.abs(comp.baths - subject.baths) > 1
    )
      continue;
    if (
      subject.sqft !== null &&
      comp.sqft !== null &&
      Math.abs(comp.sqft - subject.sqft) / subject.sqft > 0.25
    )
      continue;
    candidates.push(comp);
  }

  // Nearest first; when distances are unknown keep recency order.
  candidates.sort((a, b) => {
    if (a.distanceMiles !== null && b.distanceMiles !== null)
      return a.distanceMiles - b.distanceMiles;
    return 0;
  });
  const comps = candidates.slice(0, maxComps);

  // 4) ARV math.
  const prices = comps.map((c) => c.salePrice).sort((a, b) => a - b);
  const average =
    prices.length > 0
      ? Math.round(prices.reduce((s, p) => s + p, 0) / prices.length)
      : 0;
  const median =
    prices.length > 0
      ? prices.length % 2 === 1
        ? prices[Math.floor(prices.length / 2)]
        : Math.round((prices[prices.length / 2 - 1] + prices[prices.length / 2]) / 2)
      : 0;
  const ppsqft = comps
    .map((c) => c.pricePerSqft)
    .filter((v): v is number => v !== null);
  const avgPpsqft =
    ppsqft.length > 0
      ? ppsqft.reduce((s, v) => s + v, 0) / ppsqft.length
      : null;
  const sqftBased =
    avgPpsqft !== null && subject.sqft !== null
      ? Math.round(avgPpsqft * subject.sqft)
      : null;

  return {
    subject,
    comps,
    arv: { average, median, sqftBased, count: comps.length },
    billedRecords: billed,
  };
}

/** String operators accepted by BatchData search filters. */
export interface StringFilter {
  equals?: string;
  contains?: string;
  startsWith?: string;
  endsWith?: string;
  inList?: string[];
}

/** Number operators accepted by BatchData search filters. */
export interface NumberFilter {
  min?: number;
  max?: number;
}

/** Boolean operator accepted by BatchData search filters. */
export interface BooleanFilter {
  equals?: boolean;
}

/**
 * BatchData property-search criteria. Multiple criteria are AND-ed.
 * See https://docs.batchdata.com/ for the full filter reference.
 */
export interface PropertySearchCriteria {
  quickLists?: string[];
  orQuickLists?: string[];
  address?: {
    street?: StringFilter;
    zip?: StringFilter;
    city?: StringFilter;
    state?: StringFilter;
    county?: StringFilter;
  };
  listing?: {
    status?: StringFilter;
    statusCategory?: StringFilter;
    price?: NumberFilter;
    daysOnMarket?: NumberFilter;
  };
  valuation?: {
    estimatedValue?: NumberFilter;
    equityPercent?: NumberFilter;
    ltv?: NumberFilter;
  };
  building?: {
    bedroomCount?: NumberFilter;
    bathroomCount?: NumberFilter;
    livingAreaSquareFeet?: NumberFilter;
    yearBuilt?: NumberFilter;
  };
  general?: {
    propertyTypeCategory?: StringFilter;
    propertyTypeDetail?: StringFilter;
  };
  tax?: {
    taxDelinquentYear?: NumberFilter;
  };
  foreclosure?: {
    status?: StringFilter;
    recordingDate?: { minDate?: string; maxDate?: string };
    auctionDate?: { minDate?: string; maxDate?: string };
  };
  owner?: {
    ownerOccupied?: BooleanFilter;
  };
  sale?: {
    lastSalePrice?: NumberFilter;
    lastSaleDate?: { minDate?: string; maxDate?: string };
  };
}

export interface PropertySearchOptions {
  /** 0-100, default 25. Use 0 for count-only (returns meta.resultsFound). */
  take?: number;
  skip?: number;
  sort?: Record<string, "asc" | "desc">;
  datasets?: string[];
}

export interface PropertySearchResult {
  /** Raw property objects as returned by BatchData. */
  properties: any[];
  /** Number of properties in this page. */
  resultCount: number;
  /** Total matches across all pages (from meta.resultsFound). */
  resultsFound: number;
}

/**
 * Search BatchData's property database with distress/investor filters.
 * Each returned property record is billable on the user's BatchData
 * account; use take: 0 first for a count-only check (1-record minimum).
 */
export async function searchProperties(
  creds: BatchDataCreds,
  searchCriteria: PropertySearchCriteria,
  options?: PropertySearchOptions
): Promise<PropertySearchResult> {
  const data = await batchDataFetch("/api/v1/property/search", creds, {
    method: "POST",
    body: JSON.stringify({
      searchCriteria,
      options: {
        take: 25,
        ...(options ?? {}),
      },
    }),
  });
  const properties: any[] = data?.results?.properties ?? [];
  return {
    properties,
    resultCount:
      typeof data?.meta?.resultCount === "number"
        ? data.meta.resultCount
        : properties.length,
    resultsFound:
      typeof data?.meta?.resultsFound === "number"
        ? data.meta.resultsFound
        : properties.length,
  };
}

/** UI-friendly property shape for the Find Deals screen. */
export interface SimplifiedProperty {
  street: string;
  city: string;
  state: string;
  zip: string;
  ownerName: string;
  estimatedValue: number | null;
  equityPercent: number | null;
  listingStatus: string | null;
  /** Human-readable distress labels derived from quickLists flags. */
  distressFlags: string[];
  apn: string | null;
}

const QUICKLIST_LABELS: Record<string, string> = {
  "absentee-owner": "Absentee Owner",
  "in-state-absentee-owner": "In-State Absentee",
  "out-of-state-absentee-owner": "Out-of-State Owner",
  vacant: "Vacant",
  "vacant-lot": "Vacant Lot",
  "mailing-address-vacant": "Vacant Mailing Address",
  preforeclosure: "Pre-Foreclosure",
  "tax-default": "Tax Delinquent",
  "notice-of-default": "Notice of Default",
  "notice-of-sale": "Notice of Sale",
  "notice-of-lis-pendens": "Lis Pendens",
  "active-auction": "Active Auction",
  "involuntary-lien": "Involuntary Lien",
  "corporate-owned": "Corporate Owned",
  inherited: "Inherited",
  "tired-landlord": "Tired Landlord",
  "high-equity": "High Equity",
  "free-and-clear": "Free & Clear",
  "low-equity": "Low Equity",
  "on-market": "On Market",
  "active-listing": "Active Listing",
  "expired-listing": "Expired Listing",
  "failed-listing": "Failed Listing",
  "canceled-listing": "Canceled Listing",
  "pending-listing": "Pending",
  "for-sale-by-owner": "FSBO",
  "owner-occupied": "Owner Occupied",
  "cash-buyer": "Cash Buyer",
  "senior-owner": "Senior Owner",
  "trust-owned": "Trust Owned",
  "has-hoa": "Has HOA",
  "recently-sold": "Recently Sold",
};

/**
 * Reduce a raw BatchData property object to the fields the Find Deals
 * UI needs. Defensive: the API has shipped field-name variants, so this
 * checks several known shapes.
 */
export function simplifyProperty(raw: any): SimplifiedProperty {
  const address = raw?.address ?? {};
  const owner = raw?.owner ?? {};
  const valuation = raw?.valuation ?? {};
  const listing = raw?.listing ?? {};
  const quickLists = raw?.quickLists ?? {};

  const distressFlags: string[] = [];
  for (const [key, label] of Object.entries(QUICKLIST_LABELS)) {
    if (quickLists[key] === true) distressFlags.push(label);
  }

  const num = (v: unknown): number | null => {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  return {
    street: String(address.street ?? address.streetAddress ?? ""),
    city: String(address.city ?? ""),
    state: String(address.state ?? ""),
    zip: String(address.zip ?? address.zipCode ?? address.postalCode ?? ""),
    ownerName: String(
      owner.fullName ?? owner.name ?? owner.ownerName ?? ""
    ),
    estimatedValue: num(
      valuation.estimatedValue ?? valuation.avm ?? valuation.marketValue
    ),
    equityPercent: num(valuation.equityPercent ?? valuation.equity),
    listingStatus: listing.status
      ? String(listing.status)
      : listing.statusCategory
        ? String(listing.statusCategory)
        : null,
    distressFlags,
    apn: raw?.apn ?? address.apn ?? null,
  };
}
