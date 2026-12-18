import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { featureEnabled } from "@/lib/feature-flags";
import { isValidOwnTwilioRequest } from "@/lib/own-dialer";

export const runtime = "nodejs";

/**
 * POST /api/own-agent/recording — Twilio RecordingStatusCallback.
 * Stores the recording URL on the own-dialer call log so the campaign
 * page's recording player has something real to play (previously
 * "Recording unavailable" with no URL stored at all).
 */
export async function POST(req: Request) {
  if (!featureEnabled("dialer")) {
    return NextResponse.json({ error: "This tool isn't turned on yet." }, { status: 503 });
  }
  const form = await req.formData().catch(() => new FormData());
  const fields: Record<string, string> = {};
  form.forEach((v, k) => {
    fields[k] = String(v);
  });
  const callSid = fields.CallSid || "";
  const recordingUrl = fields.RecordingUrl || "";
  if (!callSid || !recordingUrl) {
    return NextResponse.json({ received: true });
  }
  // Only ever store a Twilio API recording URL: the playback proxy
  // sends the owner's Twilio credentials to this address.
  let parsed: URL;
  try {
    parsed = new URL(recordingUrl);
  } catch {
    return NextResponse.json({ error: "Invalid recording URL" }, { status: 400 });
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "api.twilio.com") {
    return NextResponse.json({ error: "Invalid recording URL" }, { status: 400 });
  }
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.SUPABASE_SERVICE_ROLE_KEY as string
  );
  const { data: log } = await supabase
    .from("call_logs")
    .select("id, user_id")
    .eq("provider_call_id", callSid)
    .eq("provider", "own-dialer")
    .order("created_at", { ascending: false })
    .limit(1)
    .single();
  if (!log) return NextResponse.json({ received: true });
  if (!(await isValidOwnTwilioRequest(supabase, (log as any).user_id, req, fields))) {
    return NextResponse.json({ error: "Invalid Twilio signature" }, { status: 403 });
  }
  await supabase
    .from("call_logs")
    .update({ recording_url: recordingUrl })
    .eq("id", (log as any).id);
  return NextResponse.json({ received: true });
}
