import { NextResponse } from "next/server";
import { requireFeature } from "@/lib/feature-flags";
import { requireApiUser, requireActiveSubscription } from "@/lib/api-auth";
import { resolveBatchDataCreds, getComps } from "@/lib/batchdata";

export const runtime = "nodejs";

// POST /api/comps
// Comparable sold properties + ARV estimate for a subject address,
// powered by the CALLER'S OWN BatchData account (connected in Settings →
// Data & Skip Tracing). Each BatchData record returned is billable to
// their account: 1 for the subject lookup + up to 100 for the comp pull.
//
// Body: {
//   street: string (required), city: string (required),
//   state: string (required), zip?: string,
//   radiusMiles?: number (default 1, max 10),
//   monthsBack?: number (default 12, max 36),
//   maxComps?: number (default 10, max 20)
// }
//
// Response: {
//   ok: true,
//   subject: { street, city, state, zip, beds, baths, sqft, yearBuilt,
//              propertyType, estimatedValue },
//   comps: [{ street, city, state, zip, salePrice, saleDate, beds, baths,
//             sqft, yearBuilt, distanceMiles, pricePerSqft }],
//   arv: { average, median, sqftBased, count },
//   billedRecords: number
// }
export async function POST(req: Request) {
  try {
    requireFeature("data");
    const { user, supabase } = await requireApiUser(req);

    // Paywall: comp lookups cost the user money per BatchData record.
    try {
      await requireActiveSubscription(supabase, user.id, user.email);
    } catch (e: any) {
      return NextResponse.json(
        { error: e.message },
        { status: e.status || 402 }
      );
    }

    // The caller's own BatchData credentials — billed to their account.
    let creds;
    try {
      creds = await resolveBatchDataCreds(supabase, user.id);
    } catch (e: any) {
      return NextResponse.json({ error: e.message }, { status: 503 });
    }

    const body = await req.json().catch(() => ({}));
    const street = String(body.street || "").trim();
    const city = String(body.city || "").trim();
    const state = String(body.state || "").trim().toUpperCase();
    const zip = String(body.zip || "").trim();
    if (!street || !city || !state) {
      return NextResponse.json(
        { error: "Enter a street address, city, and state." },
        { status: 400 }
      );
    }

    let result;
    try {
      result = await getComps(creds, {
        street,
        city,
        state,
        zip,
        radiusMiles: Number(body.radiusMiles) || 1,
        monthsBack: Number(body.monthsBack) || 12,
        maxComps: Number(body.maxComps) || 10,
      });
    } catch (e: any) {
      return NextResponse.json(
        { error: e.message || "Comps lookup failed" },
        { status: e.batchDataStatus === 401 ? 503 : 502 }
      );
    }

    return NextResponse.json({
      ok: true,
      subject: result.subject,
      comps: result.comps,
      arv: result.arv,
      billedRecords: result.billedRecords,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Comps lookup failed" },
      { status: err.status || 500 }
    );
  }
}
