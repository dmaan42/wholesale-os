/**
 * Server-only Twilio SMS API helpers (bulk SMS campaigns).
 * Never import from client components — these handle private credentials.
 *
 * Credentials are per-user: each customer connects their own Twilio
 * account in Settings → SMS, and usage is billed to THEIR Twilio
 * account, never the app owner's. Use resolveTwilioSmsCreds() to load
 * the caller's credentials.
 *
 * Twilio API docs: https://www.twilio.com/docs/sms/api
 * Auth: HTTP Basic — Account SID as username, Auth Token as password.
 * Send: POST https://api.twilio.com/2010-04-01/Accounts/{SID}/Messages.json
 *   form fields: To, From, Body
 *
 * COMPLIANCE: US carriers require A2P 10DLC registration for application
 * SMS. Every message sent through this module appends "Reply STOP to opt
 * out" (see OPT_OUT_SUFFIX). Inbound STOP is handled by /api/sms-webhook,
 * which marks the lead sms_unsubscribed. Registration itself must be done
 * by the user in the Twilio Console — it requires business verification
 * and cannot be automated.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { getServiceSupabase } from "./server-supabase";
import { createHmac, timingSafeEqual } from "crypto";
import { toE164 } from "./elevenlabs";

/** Twilio long-code throughput: 1 message per second. Stay under it. */
export const TWILIO_SEND_DELAY_MS = 1100;

/** Auto-appended to every outbound campaign message (TCPA). */
export const OPT_OUT_SUFFIX = "Reply STOP to opt out";

/** Inbound keywords treated as opt-out (case-insensitive, trimmed). */
const STOP_KEYWORDS = new Set([
  "stop",
  "stopall",
  "unsubscribe",
  "cancel",
  "end",
  "quit",
]);

export interface TwilioSmsCreds {
  accountSid: string;
  authToken: string;
  phoneNumber: string;
}

/**
 * Load the calling user's Twilio SMS credentials from their profile.
 * Throws a clear, user-actionable error when SMS isn't connected.
 */
export async function resolveTwilioSmsCreds(
  supabase: SupabaseClient,
  userId: string
): Promise<TwilioSmsCreds> {
  const { data, error } = await getServiceSupabase()
    .from("profiles")
    .select("twilio_account_sid, twilio_auth_token, twilio_phone_number")
    .eq("id", userId)
    .single();
  const row = data as any;
  if (error || !row?.twilio_account_sid || !row?.twilio_auth_token) {
    throw new Error(
      "SMS isn't connected — open Settings → SMS and connect your Twilio account first."
    );
  }
  return {
    accountSid: row.twilio_account_sid as string,
    authToken: row.twilio_auth_token as string,
    phoneNumber: (row.twilio_phone_number as string) || "",
  };
}

/** Normalize a stored phone to E.164 for Twilio. Returns null if undialable. */
export function toSmsE164(raw: string | null | undefined): string | null {
  return toE164(raw || "");
}

/** Template variables: {{owner_name}}, {{address}}, {{city}} (case-insensitive). */
export function personalizeSms(
  template: string,
  lead: { owner_name?: string | null; address?: string | null; city?: string | null }
): string {
  return template
    .replace(/\{\{\s*owner_name\s*\}\}/gi, (lead.owner_name || "there").trim() || "there")
    .replace(/\{\{\s*address\s*\}\}/gi, (lead.address || "").trim())
    .replace(/\{\{\s*city\s*\}\}/gi, (lead.city || "").trim());
}

/** Append the TCPA opt-out suffix (idempotent — won't double-append). */
export function withOptOut(body: string): string {
  const trimmed = body.trim();
  if (/reply stop to opt out\.?$/i.test(trimmed)) return trimmed;
  return `${trimmed} ${OPT_OUT_SUFFIX}`;
}

/** True when an inbound message body is an opt-out keyword. */
export function isStopKeyword(body: string): boolean {
  return STOP_KEYWORDS.has((body || "").trim().toLowerCase());
}

export interface TwilioSendResult {
  sid: string;
  status: string;
}

async function twilioFetch(
  creds: TwilioSmsCreds,
  path: string,
  form: Record<string, string>
): Promise<any> {
  const url = `https://api.twilio.com/2010-04-01/Accounts/${creds.accountSid}${path}`;
  const basic = Buffer.from(`${creds.accountSid}:${creds.authToken}`).toString("base64");
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(form).toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      (data as { message?: string })?.message ||
      `Twilio API error ${res.status}`;
    const err = new Error(msg) as Error & {
      twilioStatus?: number;
      twilioCode?: number;
    };
    err.twilioStatus = res.status;
    err.twilioCode = (data as { code?: number })?.code;
    throw err;
  }
  return data;
}

/**
 * Send a single SMS via the user's Twilio account.
 * `to` must already be E.164 (use toSmsE164). Throws on Twilio errors —
 * notably 21211 (invalid number), 21408 (no permission), 21610 (the
 * recipient previously opted out — treat as unsubscribed, not a retry).
 */
export async function sendSms(
  creds: TwilioSmsCreds,
  opts: { to: string; body: string }
): Promise<TwilioSendResult> {
  if (!creds.phoneNumber) {
    throw new Error(
      "No Twilio sending number saved — add your Twilio phone number in Settings → SMS."
    );
  }
  const data = await twilioFetch(creds, "/Messages.json", {
    To: opts.to,
    From: creds.phoneNumber,
    Body: opts.body,
  });
  return { sid: data.sid as string, status: data.status as string };
}

/** Simple promise delay (rate limiting). */
export function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Validate an inbound Twilio webhook request signature.
 * Twilio signs with HMAC-SHA1 of (full URL + sorted POST params),
 * base64-encoded, in the X-Twilio-Signature header.
 */
export function validateTwilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string>,
  signature: string | null
): boolean {
  if (!signature) return false;
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const expected = createHmac("sha1", authToken).update(data).digest("base64");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}
