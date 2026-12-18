import { NextResponse } from "next/server";
import { validateTwilioSignature, isStopKeyword } from "@/lib/twilio-sms";
import { getServiceSupabase } from "@/lib/server-supabase";

export const runtime = "nodejs";

// Twilio inbound SMS + delivery callbacks. Fail closed: an unknown or
// ambiguous number, a missing token, a mismatched account, or a bad
// signature means NO database writes at all. Every write is scoped to
// the one verified owner. Delivery counters move through an idempotent
// database function, so Twilio retries cannot double-count.
export async function POST(req: Request) {
  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ received: true });
  const params: Record<string, string> = {};
  form.forEach((v, k) => { params[k] = String(v); });

  const from = params.From || "";
  const to = params.To || "";
  const messageSid = params.MessageSid || params.SmsSid || "";
  const messageStatus = (params.MessageStatus || "").toLowerCase();
  // Inbound: To is our Twilio number. Status callback: From is.
  const ownerNumber = messageStatus ? from : to;
  if (!ownerNumber) return NextResponse.json({ received: true });

  let supabase;
  try { supabase = getServiceSupabase(); }
  catch { return NextResponse.json({ error: "Server not configured" }, { status: 500 }); }

  const { data: profiles, error } = await supabase
    .from("profiles")
    .select("id, twilio_account_sid, twilio_auth_token")
    .eq("twilio_phone_number", ownerNumber)
    .limit(2);
  if (error) return NextResponse.json({ error: "Lookup failed" }, { status: 500 });
  if (!profiles || profiles.length !== 1) {
    // Unknown/ambiguous number: acknowledge to stop retries, write nothing.
    return NextResponse.json({ received: true });
  }
  const profile = profiles[0] as any;
  if (!profile.twilio_auth_token ||
      (params.AccountSid && profile.twilio_account_sid &&
       params.AccountSid !== profile.twilio_account_sid) ||
      !validateTwilioSignature(
        profile.twilio_auth_token,
        req.url,
        params,
        req.headers.get("x-twilio-signature")
      )) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 403 });
  }

  if (messageStatus && messageSid) {
    const status = messageStatus === "delivered" ? "delivered"
      : messageStatus === "failed" || messageStatus === "undelivered" ? "failed"
      : null;
    if (status) {
      const { error: rpcError } = await supabase.rpc("apply_sms_delivery_status", {
        p_owner_id: profile.id,
        p_twilio_sid: messageSid,
        p_status: status,
        p_error: status === "failed"
          ? `Carrier status: ${messageStatus}` +
            (params.ErrorCode ? ` (code ${params.ErrorCode})` : "")
          : null,
      });
      if (rpcError) return NextResponse.json({ error: "Update failed" }, { status: 500 });
    }
    return NextResponse.json({ received: true });
  }

  if (from && isStopKeyword(params.Body || "")) {
    const digits = from.replace(/\D/g, "");
    const { data: leads } = digits.length >= 10
      ? await supabase.from("leads").select("id, phone")
          .eq("user_id", profile.id).ilike("phone", `%${digits.slice(-10)}`)
      : await supabase.from("leads").select("id, phone")
          .eq("user_id", profile.id).eq("phone", from);
    // The ilike above is only a shortlist; keep exact digit matches.
    const ids = ((leads as any[]) ?? [])
      .filter((l) => {
        const d = String(l.phone || "").replace(/\D/g, "");
        return d === digits || d.slice(-10) === digits.slice(-10);
      })
      .map((l) => l.id);
    if (ids.length) {
      await supabase.from("leads").update({ sms_unsubscribed: true })
        .eq("user_id", profile.id).in("id", ids);
      // Tenant trigger guarantees recipients for these leads are this
      // owner's campaigns.
      await supabase.from("sms_recipients").update({ status: "unsubscribed" })
        .in("lead_id", ids).in("status", ["queued", "sent"]);
    }
  }
  return NextResponse.json({ received: true });
}
