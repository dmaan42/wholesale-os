import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { requireFeature } from "@/lib/feature-flags";

export const runtime = "nodejs";

const DRIVE_SOURCE = "driving-for-dollars";

/** Stored values are private object paths. Legacy public URLs are reduced
 * to their path; anything outside the user's own folder is dropped. */
function ownPath(value: unknown, userId: string): string | null {
  let path = String(value || "").trim();
  const marker = "/drive-photos/";
  if (path.includes(marker)) path = decodeURIComponent(path.split(marker)[1].split("?")[0]);
  return path.startsWith(`${userId}/`) && !path.includes("..") ? path : null;
}

async function withSignedPhotos(supabase: any, userId: string, rows: any[]) {
  return Promise.all(rows.map(async (row) => ({
    ...row,
    photo_urls: (await Promise.all(
      (row.photo_urls ?? []).map(async (value: unknown) => {
        const path = ownPath(value, userId);
        if (!path) return null;
        const { data } = await supabase.storage
          .from("drive-photos").createSignedUrl(path, 3600);
        return data?.signedUrl ?? null;
      })
    )).filter(Boolean),
  })));
}

// GET /api/drive/captures — list the signed-in user's driving-for-dollars leads.
export async function GET(req: Request) {
  try {
    requireFeature("drive");
    const { user, supabase } = await requireApiUser(req);
    // The UI calls this before uploading a photo, so a switched-off
    // tool can never leave an orphaned object in Storage.
    if (new URL(req.url).searchParams.get("check") === "1") {
      return NextResponse.json({ ok: true });
    }
    const { data, error } = await supabase
      .from("leads")
      .select(
        "id, address, city, state, zip, photo_urls, tags, latitude, longitude, captured_at, notes, created_at"
      )
      .eq("user_id", user.id)
      .eq("source", DRIVE_SOURCE)
      .order("captured_at", { ascending: false, nullsFirst: false });
    if (error) throw error;
    return NextResponse.json({ captures: await withSignedPhotos(supabase, user.id, data ?? []) });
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
    requireFeature("drive");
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
      ? body.photoUrls.map((u: unknown) => ownPath(u, user.id)).filter(Boolean).slice(0, 5)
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
    return NextResponse.json({ capture: (await withSignedPhotos(supabase, user.id, [data]))[0] });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to save capture" },
      { status: err?.status || 500 }
    );
  }
}

// DELETE /api/drive/captures?id=<lead id> — delete one of the signed-in
// user's own driving captures and its private photos. Photos go first:
// if Storage refuses, the lead stays so the user can simply try again.
export async function DELETE(req: Request) {
  try {
    requireFeature("drive");
    const { user, supabase } = await requireApiUser(req);
    const id = new URL(req.url).searchParams.get("id") || "";
    if (!id) {
      return NextResponse.json({ error: "Capture id is required." }, { status: 400 });
    }
    const { data: lead, error: loadError } = await supabase
      .from("leads")
      .select("id, photo_urls")
      .eq("id", id)
      .eq("user_id", user.id)
      .eq("source", DRIVE_SOURCE)
      .single();
    if (loadError || !lead) {
      return NextResponse.json({ error: "Capture not found." }, { status: 404 });
    }
    const paths = [
      ...new Set(
        ((lead as any).photo_urls ?? [])
          .map((value: unknown) => ownPath(value, user.id))
          .filter(Boolean) as string[]
      ),
    ];
    if (paths.length) {
      const { error: storageError } = await supabase.storage
        .from("drive-photos")
        .remove(paths);
      if (storageError) {
        return NextResponse.json(
          { error: "The photo could not be deleted, so the capture was kept. Please try again." },
          { status: 500 }
        );
      }
    }
    const { error: deleteError } = await supabase
      .from("leads")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id)
      .eq("source", DRIVE_SOURCE);
    if (deleteError) {
      return NextResponse.json(
        { error: "The photo was deleted, but the capture could not be removed. Please try again." },
        { status: 500 }
      );
    }
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to delete capture" },
      { status: err?.status || 500 }
    );
  }
}
