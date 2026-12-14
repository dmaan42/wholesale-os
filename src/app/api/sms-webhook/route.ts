import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { validateTwilioSignature, isStopKeyword } from "@/lib/twilio-sms";

export const runtime = "nodejs";

// POST /api/sms-webhook
// Twilio webhook for inbound SMS and delivery status callbacks.
// Configure in the Twilio Console on the sending number:
//   Messaging → Phone number → "A message comes in" → this URL.
//
// Handles:
// - Inbound STOP / UNSUBSCRIBE / CANCEL / END / QUIT → marks the sender's
//   lead sms_unsubscribed=true and any queued/sent recipient rows
//   unsubscribed, so future campaigns skip them.
// - Delivery status callbacks (MessageStatus=delivered/failed/undelivered)
//   → updates the matching sms_recipients row by Twilio SID.
//
// Signature validation: the inbound To number identifies the owner's
// profile (twilio_phone_number); that profile's auth token validates the
// X-Twilio-Signature header. Requests that fail validation are rejected
// with 403 — except status callbacks, which Twilio retries, so we still
// return 200 for malformed (non-Twilio-shaped) posts to avoid retry storms.
export async function POST(req: Request) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    return NextResponse.json({ error: "Server not configured" }, { status: 500 });
  }

  const form = await req.formData().catch(() => null);
  if (!form) {
    return NextResponse.json({ received: true });
  }
  const params: Record<string, string> = {};
  form.forEach((v, k) => {
    params[k] = String(v);
  });

  const from = params.From || "";
  const to = params.To || "";
  const body = params.Body || "";
  const messageSid = params.MessageSid || "";
  const messageStatus = (params.MessageStatus || "").toLowerCase();

  const supabase = createClient(supabaseUrl, serviceKey);

  // Find the owner by the Twilio number that received the message.
  const { data: profile } = await supabase
    .from("profiles")
    .select("id, twilio_auth_token")
    .eq("twilio_phone_number", to)
    .maybeSingle();

  if (profile) {
    const signature = req.headers.get("x-twilio-signature");
    // Reconstruct the exact URL Twilio signed (strip query string).
    const url = req.url.split("?")[0];
    const valid = validateTwilioSignature(
      (profile as any).twilio_auth_token || "",
      url,
      params,
      signature
    );
    if (!valid) {
      return NextResponse.json({ error: "Invalid signature" }, { status: 403 });
    }
  }
  // If no profile matched the To number, accept-and-ignore (prevents
  // retry storms from Twilio for numbers no longer in the system).

  // 1) Delivery status callbacks.
  if (messageStatus && messageSid) {
    const status =
      messageStatus === "delivered"
        ? "delivered"
        : messageStatus === "failed" || messageStatus === "undelivered"
          ? "failed"
          : null;
    if (status) {
      await supabase
        .from("sms_recipients")
        .update({
          status,
          error:
            status === "failed"
              ? `Carrier status: ${messageStatus}` +
                (params.ErrorCode ? ` (code ${params.ErrorCode})` : "")
              : null,
        })
        .eq("twilio_sid", messageSid);
      if (status === "delivered") {
        // Best-effort delivered counter bump.
        const { data: recip } = await supabase
          .from("sms_recipients")
          .select("campaign_id")
          .eq("twilio_sid", messageSid)
          .maybeSingle();
        if (recip) {
          await supabase.rpc("increment_sms_delivered", {
            campaign_id: (recip as any).campaign_id,
          });
        }
      }
    }
    return NextResponse.json({ received: true });
  }

  // 2) Inbound message — check for opt-out keywords.
  if (from && isStopKeyword(body)) {
    // Mark every lead owned by anyone with this phone number as unsubscribed.
    // (Use the service role — the sender is not authenticated.)
    const { data: leads } = await supabase
      .from("leads")
      .select("id, user_id")
      .eq("phone", from);
    // Also try E.164-normalized match: strip non-digits and compare loosely.
    const digits = from.replace(/\D/g, "");
    const { data: leadsAlt } =
      digits.length >= 10
        ? await supabase
            .from("leads")
            .select("id")
            .ilike("phone", `%${digits.slice(-10)}`)
        : { data: [] as any[] };
    const ids = new Set<string>();
    for (const l of [...((leads as any[]) ?? []), ...((leadsAlt as any[]) ?? [])]) {
      ids.add((l as any).id);
    }
    if (ids.size > 0) {
      const idList = [...ids];
      await supabase
        .from("leads")
        .update({ sms_unsubscribed: true })
        .in("id", idList);
      await supabase
        .from("sms_recipients")
        .update({ status: "unsubscribed" })
        .in("lead_id", idList)
        .in("status", ["queued", "sent"]);
    }
  }

  // Twilio expects an empty 200 (or TwiML). Empty 200 = no reply sent.
  return NextResponse.json({ received: true });
}
