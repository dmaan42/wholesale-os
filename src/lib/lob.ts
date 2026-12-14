/**
 * Server-only Lob API helpers (direct mail: postcards + letters).
 * Never import from client components — these handle private API keys.
 *
 * Credentials are per-user: each customer connects their own Lob
 * account in Settings → Direct Mail, and printing + postage are billed
 * to THEIR Lob account, never the app owner's. Use resolveLobCreds()
 * to load the caller's key.
 *
 * Lob API docs: https://docs.lob.com/
 * Auth: HTTP Basic — API key as username, empty password.
 * Postcard: POST https://api.lob.com/v1/postcards
 *   body: { description, to: {...}, from: {...}, front: "<html>", back: "<html>" }
 * Letter: POST https://api.lob.com/v1/letters
 *   body: { description, to: {...}, from: {...}, file: "<html>", color: true }
 *
 * Test keys start with `test_` — Lob accepts the request but never
 * prints or mails anything (and never charges).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { getServiceSupabase } from "./server-supabase";

const LOB_BASE = "https://api.lob.com/v1";

/** Developer-tier per-piece cost (print + postage), in cents. */
export const POSTCARD_COST_CENTS = 77;
export const LETTER_COST_CENTS = 89;

export interface LobCreds {
  apiKey: string;
  testMode: boolean;
}

/**
 * Load the calling user's Lob API key from their profile.
 * Throws a clear, user-actionable error when direct mail isn't connected.
 */
export async function resolveLobCreds(
  supabase: SupabaseClient,
  userId: string
): Promise<LobCreds> {
  const { data, error } = await getServiceSupabase()
    .from("profiles")
    .select("lob_api_key")
    .eq("id", userId)
    .single();
  const key = (data as any)?.lob_api_key as string | null;
  if (error || !key) {
    throw new Error(
      "Direct mail isn't connected — open Settings → Direct Mail and connect your Lob account first."
    );
  }
  return { apiKey: key, testMode: isTestKey(key) };
}

/** Lob test keys start with `test_` — requests are validated but never mailed. */
export function isTestKey(apiKey: string): boolean {
  return String(apiKey || "").startsWith("test_");
}

async function lobFetch(
  path: string,
  creds: { apiKey: string },
  body: Record<string, any>
): Promise<any> {
  const basic = Buffer.from(`${creds.apiKey}:`).toString("base64");
  const res = await fetch(`${LOB_BASE}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      (data as { error?: { message?: string } })?.error?.message ||
      `Lob API error ${res.status}`;
    const err = new Error(msg) as Error & { lobStatus?: number };
    err.lobStatus = res.status;
    throw err;
  }
  return data;
}

export interface LobAddress {
  name: string;
  address_line1: string;
  address_line2?: string;
  address_city: string;
  address_state: string;
  address_zip: string;
  address_country?: string;
}

function toLobAddress(a: LobAddress): Record<string, string> {
  return {
    name: a.name,
    address_line1: a.address_line1,
    ...(a.address_line2 ? { address_line2: a.address_line2 } : {}),
    address_city: a.address_city,
    address_state: a.address_state,
    address_zip: a.address_zip,
    address_country: a.address_country || "US",
  };
}

export interface SendPostcardOptions {
  description?: string;
  to: LobAddress;
  from: LobAddress;
  front: string; // HTML
  back: string; // HTML
  size?: string; // e.g. "4x6" (default) or "6x9" / "6x11"
  mailType?: string; // "usps_first_class" (default) or "usps_standard"
}

/** Send a single postcard via Lob. Returns the Lob postcard id. */
export async function sendPostcard(
  creds: { apiKey: string },
  opts: SendPostcardOptions
): Promise<{ id: string; expectedDeliveryDate?: string }> {
  const data = await lobFetch("/postcards", creds, {
    description: opts.description || "wholesaleOS postcard",
    to: toLobAddress(opts.to),
    from: toLobAddress(opts.from),
    front: opts.front,
    back: opts.back,
    ...(opts.size ? { size: opts.size } : {}),
    ...(opts.mailType ? { mail_type: opts.mailType } : {}),
  });
  return {
    id: String((data as { id?: string }).id || ""),
    expectedDeliveryDate: (data as { expected_delivery_date?: string })
      .expected_delivery_date,
  };
}

export interface SendLetterOptions {
  description?: string;
  to: LobAddress;
  from: LobAddress;
  file: string; // HTML
  color?: boolean;
  mailType?: string;
  doubleSided?: boolean;
}

/** Send a single letter via Lob. Returns the Lob letter id. */
export async function sendLetter(
  creds: { apiKey: string },
  opts: SendLetterOptions
): Promise<{ id: string; expectedDeliveryDate?: string }> {
  const data = await lobFetch("/letters", creds, {
    description: opts.description || "wholesaleOS letter",
    to: toLobAddress(opts.to),
    from: toLobAddress(opts.from),
    file: opts.file,
    color: opts.color ?? true,
    ...(opts.doubleSided !== undefined
      ? { double_sided: opts.doubleSided }
      : {}),
    ...(opts.mailType ? { mail_type: opts.mailType } : {}),
  });
  return {
    id: String((data as { id?: string }).id || ""),
    expectedDeliveryDate: (data as { expected_delivery_date?: string })
      .expected_delivery_date,
  };
}

/**
 * Replace {{owner_name}}, {{address}}, {{city}} (case-insensitive,
 * with or without spaces) in a template string.
 */
export function personalize(
  template: string,
  vars: { owner_name?: string; address?: string; city?: string }
): string {
  return String(template || "")
    .replace(/\{\{\s*owner_name\s*\}\}/gi, vars.owner_name || "")
    .replace(/\{\{\s*address\s*\}\}/gi, vars.address || "")
    .replace(/\{\{\s*city\s*\}\}/gi, vars.city || "");
}

/** Escape user text for safe insertion into HTML. */
export function escapeHtml(s: string): string {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
