import { NextResponse } from "next/server";
import { requireFeature } from "@/lib/feature-flags";
import { requireApiUser, requireActiveSubscription } from "@/lib/api-auth";
import { smsEligible } from "@/lib/contact-safety";
import {
  resolveTwilioSmsCreds,
  sendSms,
  delayMs,
  personalizeSms,
  withOptOut,
  toSmsE164,
  TWILIO_SEND_DELAY_MS,
} from "@/lib/twilio-sms";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET /api/sms-campaigns — list the signed-in user's SMS campaigns
// with per-campaign recipient stats.
export async function GET(req: Request) {
  try {
    const { user, supabase } = await requireApiUser(req);
    const { data, error } = await supabase
      .from("sms_campaigns")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return NextResponse.json({ campaigns: data ?? [] });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Failed to load SMS campaigns" },
      { status: err.status || 500 }
    );
  }
}

// POST /api/sms-campaigns — create and send a bulk SMS campaign.
// Body: { name, message, leadIds: string[] }
// Sends sequentially (Twilio long-code limit: 1 msg/sec). Every message gets
// "Reply STOP to opt out" auto-appended (TCPA). Leads with invalid numbers
// or sms_unsubscribed=true are skipped.
// Template variables in message: {{owner_name}}, {{address}}, {{city}}.
export async function POST(req: Request) {
  let campaignId: string | null = null;
  let supabase: Awaited<ReturnType<typeof requireApiUser>>["supabase"] | null =
    null;

  try {
    requireFeature("sms");
    const auth = await requireApiUser(req);
    supabase = auth.supabase;
    const { user } = auth;

    // Paywall: sending campaigns requires an active subscription or trial.
    await requireActiveSubscription(supabase, user.id, user.email);

    // The caller's own Twilio account — billed to them, never to us.
    const creds = await resolveTwilioSmsCreds(supabase, user.id);

    const body = await req.json().catch(() => ({}));
    const name = String(body.name || "Untitled SMS campaign").slice(0, 120);
    const message = String(body.message || "").trim();
    const leadIds: string[] = Array.isArray(body.leadIds) ? body.leadIds : [];

    if (!message) throw new Error("Write your message first.");
    if (leadIds.length === 0) throw new Error("Pick at least one lead.");
    if (leadIds.length > 100)
      throw new Error("SMS campaigns are limited to 100 recipients at a time.");
    if (!creds.phoneNumber) {
      throw new Error(
        "Add your Twilio phone number in Settings → SMS first."
      );
    }
    // 160-char SMS segment warning (message + opt-out suffix must fit well).
    const fullSample = withOptOut(message);
    if (fullSample.length > 320) {
      throw new Error(
        "Message is too long — keep it under ~300 characters so it stays readable."
      );
    }

    // Load the user's leads — must have a dialable number and not be unsubscribed.
    // Note: leads have no DNC registry flag (BatchData skip-trace returns DNC
    // per lookup, but it isn't stored on the lead). sms_unsubscribed covers STOP.
    const { data: leads, error: leadsErr } = await supabase
      .from("leads")
      .select("id, owner_name, phone, sms_unsubscribed, sms_consent_status, do_not_call, address, city")
      .eq("user_id", user.id)
      .in("id", leadIds);
    if (leadsErr) throw leadsErr;

    const seen = new Set<string>();
    const audience: {
      leadId: string;
      phone: string;
      owner_name: string;
      address: string;
      city: string;
    }[] = [];
    for (const lead of leads ?? []) {
      if (!smsEligible(lead)) continue; // SMS requires recorded opt-in
      const e164 = toSmsE164((lead as any).phone || "");
      if (!e164) continue; // not a dialable number
      if (seen.has(e164)) continue; // one SMS per number
      seen.add(e164);
      audience.push({
        leadId: (lead as any).id,
        phone: e164,
        owner_name: String((lead as any).owner_name || ""),
        address: String((lead as any).address || ""),
        city: String((lead as any).city || ""),
      });
    }
    if (audience.length === 0) {
      throw new Error(
        "No selected lead has recorded SMS opt-in and a usable mobile number."
      );
    }

    // 1) Campaign row.
    const { data: campaign, error: campErr } = await supabase
      .from("sms_campaigns")
      .insert({
        user_id: user.id,
        name,
        message,
        status: "sending",
        total_recipients: audience.length,
      })
      .select()
      .single();
    if (campErr || !campaign) throw campErr || new Error("Campaign not created");
    campaignId = campaign.id as string;

    // 2) Recipient rows, queued.
    const { data: recipients, error: recipErr } = await supabase
      .from("sms_recipients")
      .insert(
        audience.map((a) => ({
          campaign_id: campaignId,
          lead_id: a.leadId,
          phone: a.phone,
          status: "queued",
        }))
      )
      .select("id, lead_id");
    if (recipErr || !recipients) throw recipErr || new Error("Recipients not created");
    const recipientByLead = new Map(
      (recipients as any[]).map((r: any) => [r.lead_id, r.id])
    );

    // 3) Send sequentially with rate-limit delay.
    let sent = 0;
    let failed = 0;
    for (const a of audience) {
      const recipientId = recipientByLead.get(a.leadId);
      const text = withOptOut(
        personalizeSms(message, {
          owner_name: a.owner_name,
          address: a.address,
          city: a.city,
        })
      );
      try {
        const { sid } = await sendSms(creds, { to: a.phone, body: text });
        await supabase
          .from("sms_recipients")
          .update({ status: "sent", twilio_sid: sid })
          .eq("id", recipientId);
        sent++;
      } catch (e: any) {
        // 21610 = recipient previously opted out at the carrier level.
        // Mark unsubscribed so we never try them again.
        const twilioCode = (e as any)?.twilioCode;
        const updates: Record<string, string> = {
          status: "failed",
          error: String(e.message || "Send failed"),
        };
        if (twilioCode === 21610) {
          updates.status = "unsubscribed";
          await supabase
            .from("leads")
            .update({ sms_unsubscribed: true })
            .eq("id", a.leadId);
        }
        await supabase
          .from("sms_recipients")
          .update(updates)
          .eq("id", recipientId);
        failed++;
      }
      await delayMs(TWILIO_SEND_DELAY_MS);
    }

    // 4) Finalize campaign.
    await supabase
      .from("sms_campaigns")
      .update({
        status: "completed",
        sent_count: sent,
        failed_count: failed,
        updated_at: new Date().toISOString(),
      })
      .eq("id", campaignId);

    return NextResponse.json({ ok: true, campaignId, sent, failed });
  } catch (err: any) {
    // Roll back so a failed launch leaves no orphan campaign.
    if (supabase && campaignId) {
      await supabase.from("sms_recipients").delete().eq("campaign_id", campaignId);
      await supabase.from("sms_campaigns").delete().eq("id", campaignId);
    }
    const status = err.status || ((err as any)?.twilioStatus ? 502 : 500);
    return NextResponse.json(
      { error: err.message || "SMS campaign failed" },
      { status }
    );
  }
}
