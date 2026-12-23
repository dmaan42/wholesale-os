import { NextResponse } from "next/server";
import { ALL_FEATURES, featureEnabled } from "@/lib/feature-flags";

export const runtime = "nodejs";

// GET /api/features
// Reports which optional modules the operator has turned on, so the
// client UI can show or hide them. Booleans only — no secrets, no
// per-user data — so this is safe to call signed-out.
export async function GET() {
  const features: Record<string, boolean> = {};
  for (const f of ALL_FEATURES) features[f] = featureEnabled(f);
  return NextResponse.json({ features });
}
