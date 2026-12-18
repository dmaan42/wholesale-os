import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

/**
 * Shared fail-closed check for the legacy voice-provider webhooks.
 * Their configured URL must carry ?secret=<VOICE_WEBHOOK_SECRET>.
 * A missing server secret is a configuration error, never permission
 * to accept unauthenticated database writes.
 */
export function voiceWebhookRejection(req: Request): NextResponse | null {
  const secret = process.env.VOICE_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: "Webhook not configured" },
      { status: 500 }
    );
  }
  const provided = new URL(req.url).searchParams.get("secret") || "";
  const a = Buffer.from(secret);
  const b = Buffer.from(provided);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}
