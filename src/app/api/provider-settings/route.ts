import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { getServiceSupabase } from "@/lib/server-supabase";

export const runtime = "nodejs";

// The only profile columns a signed-in user may save through the server.
// Billing, identity, and subscription columns are deliberately absent.
const ALLOWED = new Set([
  "bland_api_key", "bland_from_number",
  "elevenlabs_api_key", "elevenlabs_agent_id", "elevenlabs_phone_number_id",
  "batchdata_api_key",
  "twilio_account_sid", "twilio_auth_token", "twilio_caller_number",
  "twilio_phone_number",
  "resend_api_key", "resend_from_email", "resend_from_name", "business_address",
  "lob_api_key",
]);
const SECRETS = {
  bland: "bland_api_key",
  elevenlabs: "elevenlabs_api_key",
  batchdata: "batchdata_api_key",
  twilio: "twilio_auth_token",
  resend: "resend_api_key",
  lob: "lob_api_key",
} as const;

/** Which accounts are saved — booleans only, secrets never leave the server. */
export async function GET(req: Request) {
  try {
    const { user } = await requireApiUser(req);
    const { data, error } = await getServiceSupabase()
      .from("profiles")
      .select(Object.values(SECRETS).join(", "))
      .eq("id", user.id)
      .single();
    if (error) throw error;
    const configured = Object.fromEntries(
      Object.entries(SECRETS).map(([name, column]) => [
        name,
        Boolean((data as any)?.[column]),
      ])
    );
    return NextResponse.json({ configured });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Could not load settings" },
      { status: err?.status || 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const { user } = await requireApiUser(req);
    const body = await req.json().catch(() => ({}));
    const input = body?.updates;
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return NextResponse.json({ error: "Nothing to save." }, { status: 400 });
    }
    const updates: Record<string, string | null> = {};
    for (const [column, value] of Object.entries(input)) {
      if (!ALLOWED.has(column)) {
        return NextResponse.json({ error: "That setting can't be saved here." }, { status: 400 });
      }
      if (value !== null && typeof value !== "string") {
        return NextResponse.json({ error: "Check the values and try again." }, { status: 400 });
      }
      const clean = typeof value === "string" ? value.trim() : null;
      if (clean && clean.length > 1000) {
        return NextResponse.json({ error: "That value is too long." }, { status: 400 });
      }
      updates[column] = clean || null;
    }
    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: "Nothing to save." }, { status: 400 });
    }
    const { error } = await getServiceSupabase()
      .from("profiles")
      .update(updates)
      .eq("id", user.id);
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Could not save settings" },
      { status: err?.status || 500 }
    );
  }
}
