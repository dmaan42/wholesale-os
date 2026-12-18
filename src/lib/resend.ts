/**
 * Server-only Resend API helpers (bulk email campaigns).
 * Never import from client components — these handle private API keys.
 *
 * Credentials are per-user: each customer connects their own Resend
 * account in Settings → Email, and sending is billed to THEIR Resend
 * account, never the app owner's. Use resolveResendCreds() to load the
 * caller's key.
 *
 * Resend API docs: https://resend.com/docs/api-reference/emails/send-email
 * Auth: `Authorization: Bearer <api_key>`.
 * Send: POST https://api.resend.com/emails
 *   body: { from, to: [email], subject, html }
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { getServiceSupabase } from "./server-supabase";

const RESEND_BASE = "https://api.resend.com";

/** Free-tier rate limit is 2 requests/second — stay comfortably under it. */
export const RESEND_SEND_DELAY_MS = 600;

export interface ResendCreds {
  apiKey: string;
  fromEmail: string;
  fromName: string;
  businessAddress: string;
}

/**
 * Load the calling user's Resend settings from their profile.
 * Throws a clear, user-actionable error when email isn't connected.
 */
export async function resolveResendCreds(
  supabase: SupabaseClient,
  userId: string
): Promise<ResendCreds> {
  const { data, error } = await getServiceSupabase()
    .from("profiles")
    .select("resend_api_key, resend_from_email, resend_from_name, business_address")
    .eq("id", userId)
    .single();
  if (error || !(data as any)?.resend_api_key) {
    throw new Error(
      "Email isn't connected — open Settings → Email and connect your Resend account first."
    );
  }
  const row = data as any;
  return {
    apiKey: row.resend_api_key as string,
    fromEmail: (row.resend_from_email as string) || "",
    fromName: (row.resend_from_name as string) || "",
    businessAddress: (row.business_address as string) || "",
  };
}

async function resendFetch(
  path: string,
  creds: { apiKey: string },
  init?: RequestInit
): Promise<any> {
  const res = await fetch(`${RESEND_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${creds.apiKey}`,
      "Content-Type": "application/json",
      ...((init?.headers as Record<string, string>) ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      (data as { message?: string; error?: string })?.message ||
      (data as { error?: string })?.error ||
      `Resend API error ${res.status}`;
    const err = new Error(msg) as Error & { resendStatus?: number };
    err.resendStatus = res.status;
    throw err;
  }
  return data;
}

export interface SendEmailOptions {
  from: string;
  to: string;
  subject: string;
  html: string;
}

/** Send a single email via Resend. Returns the Resend message id. */
export async function sendEmail(
  creds: { apiKey: string },
  opts: SendEmailOptions
): Promise<string> {
  const data = await resendFetch("/emails", creds, {
    method: "POST",
    body: JSON.stringify({
      from: opts.from,
      to: [opts.to],
      subject: opts.subject,
      html: opts.html,
    }),
  });
  return String((data as { id?: string }).id || "");
}

/** Pause between sends to respect Resend's rate limit. */
export function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

/**
 * Build the CAN-SPAM footer: physical business address + unsubscribe link.
 * unsubscribeUrl must be the per-recipient link.
 */
export function buildCanSpamFooter(
  businessAddress: string,
  unsubscribeUrl: string
): string {
  const addr = escapeHtml(businessAddress || "");
  return (
    `<br><br><hr style="border:none;border-top:1px solid #ddd;margin:16px 0;">` +
    `<p style="font-size:12px;color:#888;margin:0 0 8px 0;">${addr}</p>` +
    `<p style="font-size:12px;color:#888;margin:0;">` +
    `<a href="${unsubscribeUrl}" style="color:#888;">Unsubscribe</a> from these emails.</p>`
  );
}
