import { NextResponse } from "next/server";
import { requireFeature } from "@/lib/feature-flags";
import { requireApiUser, requireActiveSubscription } from "@/lib/api-auth";
import {
  resolveLobCreds,
  sendPostcard,
  sendLetter,
  personalize,
  POSTCARD_COST_CENTS,
  LETTER_COST_CENTS,
  type LobAddress,
} from "@/lib/lob";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET /api/direct-mail — list the signed-in user's mail campaigns.
export async function GET(req: Request) {
  try {
    const { user, supabase } = await requireApiUser(req);
    const { data, error } = await supabase
      .from("mail_campaigns")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return NextResponse.json({ campaigns: data ?? [] });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Failed to load mail campaigns" },
      { status: err.status || 500 }
    );
  }
}

// POST /api/direct-mail — create and send a direct mail campaign.
// Body: {
//   name, type: "postcard"|"letter", leadIds: string[],
//   frontHtml, backHtml,        // postcard
//   letterHtml,                 // letter
//   fromName, fromAddress: { address_line1, address_city, address_state, address_zip }
// }
// The lead's PROPERTY address is the `to` address. Leads with incomplete
// addresses are skipped. Template variables: {{owner_name}}, {{address}}, {{city}}.
// Each piece is billed to the caller's own Lob account (~$0.77 postcard,
// ~$0.89 letter on the Developer plan).
export async function POST(req: Request) {
  let campaignId: string | null = null;
  let supabase: Awaited<ReturnType<typeof requireApiUser>>["supabase"] | null =
    null;

  try {
    requireFeature("mail");
    const auth = await requireApiUser(req);
    supabase = auth.supabase;
    const { user } = auth;

    // Paywall: sending mail costs real money — requires active subscription.
    await requireActiveSubscription(supabase, user.id, user.email);

    // The caller's own Lob account — billed to them, never to us.
    const creds = await resolveLobCreds(supabase, user.id);

    const body = await req.json().catch(() => ({}));
    const name = String(body.name || "Untitled mail campaign").slice(0, 120);
    const type = body.type === "letter" ? "letter" : "postcard";
    const leadIds: string[] = Array.isArray(body.leadIds) ? body.leadIds : [];
    const frontHtml = String(body.frontHtml || "").trim();
    const backHtml = String(body.backHtml || "").trim();
    const letterHtml = String(body.letterHtml || "").trim();
    const fromName = String(body.fromName || "").trim();
    const fromAddr = (body.fromAddress || {}) as Record<string, string>;

    if (leadIds.length === 0) throw new Error("Pick at least one lead.");
    if (leadIds.length > 500)
      throw new Error("Mail campaigns are limited to 500 pieces at a time.");
    if (type === "postcard") {
      if (!frontHtml) throw new Error("Design the postcard front first.");
      if (!backHtml) throw new Error("Design the postcard back first.");
    } else {
      if (!letterHtml) throw new Error("Write your letter first.");
    }
    if (!fromName) throw new Error("Add your name (the return address).");
    for (const f of ["address_line1", "address_city", "address_state", "address_zip"]) {
      if (!String(fromAddr[f] || "").trim())
        throw new Error("Add your complete return address in Settings → Direct Mail.");
    }

    const from: LobAddress = {
      name: fromName,
      address_line1: String(fromAddr.address_line1).trim(),
      address_line2: String(fromAddr.address_line2 || "").trim() || undefined,
      address_city: String(fromAddr.address_city).trim(),
      address_state: String(fromAddr.address_state).trim(),
      address_zip: String(fromAddr.address_zip).trim(),
    };

    // Load the user's leads — need a complete property address to mail to.
    const { data: leads, error: leadsErr } = await supabase
      .from("leads")
      .select("id, owner_name, address, city, state, zip")
      .eq("user_id", user.id)
      .in("id", leadIds);
    if (leadsErr) throw leadsErr;

    const seen = new Set<string>();
    const audience: {
      leadId: string;
      to: LobAddress;
      vars: { owner_name: string; address: string; city: string };
    }[] = [];
    for (const lead of leads ?? []) {
      const l = lead as any;
      const line1 = String(l.address || "").trim();
      const city = String(l.city || "").trim();
      const state = String(l.state || "").trim();
      const zip = String(l.zip || "").trim();
      if (!line1 || !city || !state || !zip) continue; // incomplete address
      const key = `${line1}|${zip}`.toLowerCase();
      if (seen.has(key)) continue; // one piece per property
      seen.add(key);
      audience.push({
        leadId: l.id,
        to: {
          name: String(l.owner_name || "Property Owner").trim() || "Property Owner",
          address_line1: line1,
          address_city: city,
          address_state: state,
          address_zip: zip,
        },
        vars: {
          owner_name: String(l.owner_name || ""),
          address: line1,
          city,
        },
      });
    }
    if (audience.length === 0) {
      throw new Error(
        "None of the selected leads have a complete mailing address."
      );
    }

    const costPerPiece = type === "postcard" ? POSTCARD_COST_CENTS : LETTER_COST_CENTS;

    // 1) Campaign row.
    const { data: campaign, error: campErr } = await supabase
      .from("mail_campaigns")
      .insert({
        user_id: user.id,
        name,
        type,
        status: "sending",
        total_pieces: audience.length,
        estimated_cost_cents: audience.length * costPerPiece,
        test_mode: creds.testMode,
      })
      .select()
      .single();
    if (campErr || !campaign) throw campErr || new Error("Campaign not created");
    campaignId = campaign.id as string;

    // 2) Piece rows, queued.
    const { data: pieces, error: pieceErr } = await supabase
      .from("mail_pieces")
      .insert(
        audience.map((a) => ({
          campaign_id: campaignId,
          lead_id: a.leadId,
          status: "queued",
        }))
      )
      .select("id, lead_id");
    if (pieceErr || !pieces) throw pieceErr || new Error("Pieces not created");
    const pieceByLead = new Map(
      (pieces as any[]).map((r: any) => [r.lead_id, r.id])
    );

    // 3) Send sequentially. Lob has no strict per-second limit for
    //    postcards/letters, but sequential keeps errors attributable.
    let sent = 0;
    let failed = 0;
    for (const a of audience) {
      const pieceId = pieceByLead.get(a.leadId);
      try {
        let lobId = "";
        let expectedDelivery: string | undefined;
        if (type === "postcard") {
          const r = await sendPostcard(creds, {
            description: `${name} — ${a.to.address_line1}`,
            to: a.to,
            from,
            front: personalize(frontHtml, a.vars),
            back: personalize(backHtml, a.vars),
          });
          lobId = r.id;
          expectedDelivery = r.expectedDeliveryDate;
        } else {
          const r = await sendLetter(creds, {
            description: `${name} — ${a.to.address_line1}`,
            to: a.to,
            from,
            file: personalize(letterHtml, a.vars),
            color: true,
          });
          lobId = r.id;
          expectedDelivery = r.expectedDeliveryDate;
        }
        await supabase
          .from("mail_pieces")
          .update({
            status: "sent",
            lob_id: lobId,
            expected_delivery_date: expectedDelivery
              ? expectedDelivery.slice(0, 10)
              : null,
          })
          .eq("id", pieceId);
        sent++;
      } catch (e: any) {
        await supabase
          .from("mail_pieces")
          .update({ status: "failed", error: String(e.message || "Send failed") })
          .eq("id", pieceId);
        failed++;
      }
    }

    // 4) Finalize campaign.
    await supabase
      .from("mail_campaigns")
      .update({
        status: failed > 0 && sent === 0 ? "failed" : "completed",
        sent_count: sent,
        failed_count: failed,
        updated_at: new Date().toISOString(),
      })
      .eq("id", campaignId);

    return NextResponse.json({
      ok: true,
      campaignId,
      sent,
      failed,
      testMode: creds.testMode,
    });
  } catch (err: any) {
    // Roll back so a failed launch leaves no orphan campaign.
    if (supabase && campaignId) {
      await supabase.from("mail_pieces").delete().eq("campaign_id", campaignId);
      await supabase.from("mail_campaigns").delete().eq("id", campaignId);
    }
    const status = err.status || (err.lobStatus ? 502 : 500);
    return NextResponse.json(
      { error: err.message || "Mail campaign failed" },
      { status }
    );
  }
}
