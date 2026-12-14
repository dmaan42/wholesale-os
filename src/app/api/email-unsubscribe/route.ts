import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

// GET /api/email-unsubscribe?r=<recipient_id>
// Public endpoint hit from the unsubscribe link in every campaign email.
// Marks the recipient unsubscribed and opts the lead out of future emails.
// The recipient ID is an unguessable UUID; the actual update runs through a
// SECURITY DEFINER function so no broad RLS policies are needed.
export async function GET(req: Request) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const { searchParams } = new URL(req.url);
  const recipientId = searchParams.get("r") || "";

  const done = (message: string) =>
    new NextResponse(
      `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head>` +
        `<body style="font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#0f172a;color:#e2e8f0;">` +
        `<div style="text-align:center;padding:24px;"><p style="font-size:18px;">${message}</p></div>` +
        `</body></html>`,
      { headers: { "Content-Type": "text/html" } }
    );

  if (!supabaseUrl || !supabaseAnonKey) {
    return done("Something went wrong. Please try again later.");
  }
  if (!recipientId) {
    return done("This unsubscribe link is missing its identifier.");
  }

  try {
    const supabase = createClient(supabaseUrl, supabaseAnonKey);
    const { error } = await supabase.rpc("unsubscribe_email_recipient", {
      recipient_id: recipientId,
    });
    if (error) throw error;
    return done(
      "You've been unsubscribed. You won't receive these emails anymore."
    );
  } catch {
    return done("Something went wrong. Please try again later.");
  }
}
