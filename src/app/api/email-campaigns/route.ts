import { NextResponse } from "next/server";
import { requireFeature } from "@/lib/feature-flags";
import { requireApiUser, requireActiveSubscription } from "@/lib/api-auth";
import { emailEligible } from "@/lib/contact-safety";
import {
  resolveResendCreds,
  sendEmail,
  delayMs,
  personalize,
  escapeHtml,
  buildCanSpamFooter,
  RESEND_SEND_DELAY_MS,
} from "@/lib/resend";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET /api/email-campaigns — list the signed-in user's email campaigns
// with per-campaign recipient stats.
export async function GET(req: Request) {
  try {
    const { user, supabase } = await requireApiUser(req);
    const { data, error } = await supabase
      .from("email_campaigns")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return NextResponse.json({ campaigns: data ?? [] });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Failed to load email campaigns" },
      { status: err.status || 500 }
    );
  }
}

// POST /api/email-campaigns — create and send a bulk email campaign.
// Body: { name, subject, bodyHtml, leadIds: string[], fromName?, fromEmail? }
// Sends sequentially with a rate-limit delay. Each email gets a CAN-SPAM
// footer (business address + per-recipient unsubscribe link).
// Template variables in subject/body: {{owner_name}}, {{address}}, {{city}}.
export async function POST(req: Request) {
  let campaignId: string | null = null;
  let supabase: Awaited<ReturnType<typeof requireApiUser>>["supabase"] | null =
    null;

  try {
    requireFeature("email");
    const auth = await requireApiUser(req);
    supabase = auth.supabase;
    const { user } = auth;

    // Paywall: sending campaigns requires an active subscription or trial.
    await requireActiveSubscription(supabase, user.id, user.email);

    // The caller's own Resend account — billed to them, never to us.
    const creds = await resolveResendCreds(supabase, user.id);

    const body = await req.json().catch(() => ({}));
    const name = String(body.name || "Untitled email campaign").slice(0, 120);
    const subject = String(body.subject || "").trim();
    const bodyHtml = String(body.bodyHtml || "").trim();
    const leadIds: string[] = Array.isArray(body.leadIds) ? body.leadIds : [];
    const fromName = String(body.fromName || creds.fromName || "").trim();
    const fromEmail = String(body.fromEmail || creds.fromEmail || "").trim();

    if (!subject) throw new Error("Add a subject line.");
    if (!bodyHtml) throw new Error("Write your message first.");
    if (leadIds.length === 0) throw new Error("Pick at least one lead.");
    if (leadIds.length > 100)
      throw new Error("Email campaigns are limited to 100 recipients at a time.");
    if (!fromEmail) {
      throw new Error(
        "Set your sending email address in Settings → Email first."
      );
    }
    if (!creds.businessAddress) {
      throw new Error(
        "Add your business address in Settings → Email first (required by law in every email footer)."
      );
    }

    const from = fromName ? `${fromName} <${fromEmail}>` : fromEmail;

    // Load the user's leads — must have an email and not be unsubscribed.
    const { data: leads, error: leadsErr } = await supabase
      .from("leads")
      .select("id, owner_name, email, email_unsubscribed, email_consent_status, address, city")
      .eq("user_id", user.id)
      .in("id", leadIds);
    if (leadsErr) throw leadsErr;

    const seen = new Set<string>();
    const audience: {
      leadId: string;
      email: string;
      owner_name: string;
      address: string;
      city: string;
    }[] = [];
    for (const lead of leads ?? []) {
      const email = String((lead as any).email || "").trim().toLowerCase();
      if (!email || !email.includes("@")) continue;
      if (!emailEligible(lead)) continue; // unknown consent is ineligible
      if (seen.has(email)) continue; // one email per address
      seen.add(email);
      audience.push({
        leadId: (lead as any).id,
        email,
        owner_name: String((lead as any).owner_name || ""),
        address: String((lead as any).address || ""),
        city: String((lead as any).city || ""),
      });
    }
    if (audience.length === 0) {
      throw new Error(
        "No selected lead is an eligible opted-in/existing email contact with a usable address."
      );
    }

    // 1) Campaign row.
    const { data: campaign, error: campErr } = await supabase
      .from("email_campaigns")
      .insert({
        user_id: user.id,
        name,
        subject,
        body_html: bodyHtml,
        from_email: fromEmail,
        from_name: fromName,
        status: "sending",
        total_recipients: audience.length,
      })
      .select()
      .single();
    if (campErr || !campaign) throw campErr || new Error("Campaign not created");
    campaignId = campaign.id as string;

    // 2) Recipient rows, queued.
    const { data: recipients, error: recipErr } = await supabase
      .from("email_recipients")
      .insert(
        audience.map((a) => ({
          campaign_id: campaignId,
          lead_id: a.leadId,
          email: a.email,
          status: "queued",
        }))
      )
      .select("id, lead_id");
    if (recipErr || !recipients) throw recipErr || new Error("Recipients not created");
    const recipientByLead = new Map(
      (recipients as any[]).map((r: any) => [r.lead_id, r.id])
    );

    // 3) Send sequentially with rate-limit delay.
    const origin = new URL(req.url).origin;
    let sent = 0;
    let failed = 0;
    for (const a of audience) {
      const recipientId = recipientByLead.get(a.leadId);
      const vars = {
        owner_name: a.owner_name,
        address: a.address,
        city: a.city,
      };
      const html =
        personalize(bodyHtml, vars).replace(/\n/g, "<br>") +
        buildCanSpamFooter(
          creds.businessAddress,
          `${origin}/api/email-unsubscribe?r=${recipientId}`
        );
      try {
        const resendId = await sendEmail(
          creds,
          {
            from,
            to: a.email,
            subject: personalize(subject, vars),
            html,
          }
        );
        await supabase
          .from("email_recipients")
          .update({ status: "sent", resend_id: resendId })
          .eq("id", recipientId);
        sent++;
      } catch (e: any) {
        await supabase
          .from("email_recipients")
          .update({ status: "failed", error: String(e.message || "Send failed") })
          .eq("id", recipientId);
        failed++;
      }
      await delayMs(RESEND_SEND_DELAY_MS);
    }

    // 4) Finalize campaign.
    await supabase
      .from("email_campaigns")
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
      await supabase.from("email_recipients").delete().eq("campaign_id", campaignId);
      await supabase.from("email_campaigns").delete().eq("id", campaignId);
    }
    const status = err.status || (err.resendStatus ? 502 : 500);
    return NextResponse.json(
      { error: err.message || "Email campaign failed" },
      { status }
    );
  }
}
