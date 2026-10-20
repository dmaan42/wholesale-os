import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";

export const runtime = "nodejs";

const DRIVE_SOURCE = "driving-for-dollars";

// GET /api/drive/captures — list the signed-in user's driving-for-dollars leads.
export async function GET(req: Request) {
  try {
    const { user, supabase } = await requireApiUser(req);
    const { data, error } = await supabase
      .from("leads")
      .select(
        "id, address, city, state, zip, photo_urls, tags, latitude, longitude, captured_at, notes, created_at"
      )
      .eq("user_id", user.id)
      .eq("source", DRIVE_SOURCE)
      .order("captured_at", { ascending: false, nullsFirst: false });
    if (error) throw error;
    return NextResponse.json({ captures: data ?? [] });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to load captures" },
      { status: err?.status || 500 }
    );
  }
}

// POST /api/drive/captures — save a driving capture as a lead.
// Body: { address, city, state, zip, photoUrls, tags, latitude, longitude, notes }
export async function POST(req: Request) {
  try {
    const { user, supabase } = await requireApiUser(req);
    const body = await req.json().catch(() => ({}));

    const address = String(body.address || "").trim();
    const city = String(body.city || "").trim();
    const state = String(body.state || "").trim();
    const zip = String(body.zip || "").trim();
    if (!address) {
      return NextResponse.json(
        { error: "A street address is required." },
        { status: 400 }
      );
    }

    const photoUrls = Array.isArray(body.photoUrls)
      ? body.photoUrls.map((u: unknown) => String(u)).filter(Boolean).slice(0, 5)
      : [];
    const tags = Array.isArray(body.tags)
      ? body.tags.map((t: unknown) => String(t)).filter(Boolean).slice(0, 12)
      : [];
    const latitude =
      body.latitude == null || body.latitude === ""
        ? null
        : Number(body.latitude);
    const longitude =
      body.longitude == null || body.longitude === ""
        ? null
        : Number(body.longitude);
    const notes = String(body.notes || "").trim();

    const { data, error } = await supabase
      .from("leads")
      .insert({
        user_id: user.id,
        address,
        city,
        state,
        zip,
        owner_name: "",
        phone: "",
        email: "",
        motivation: tags.length ? `Distress signs: ${tags.join(", ")}` : "",
        status: "new",
        source: DRIVE_SOURCE,
        arv: 0,
        repair_estimate: 0,
        offer_price: 0,
        notes,
        photo_urls: photoUrls,
        tags,
        latitude: Number.isFinite(latitude) ? latitude : null,
        longitude: Number.isFinite(longitude) ? longitude : null,
        captured_at: new Date().toISOString(),
      })
      .select(
        "id, address, city, state, zip, photo_urls, tags, latitude, longitude, captured_at, notes, created_at"
      )
      .single();
    if (error || !data) throw error || new Error("Insert failed");
    return NextResponse.json({ capture: data });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to save capture" },
      { status: err?.status || 500 }
    );
  }
}
