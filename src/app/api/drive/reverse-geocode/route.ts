import { NextResponse } from "next/server";
import { requireFeature } from "@/lib/feature-flags";
import { requireApiUser } from "@/lib/api-auth";

export const runtime = "nodejs";

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/reverse";
// Nominatim usage policy requires a descriptive User-Agent.
const USER_AGENT = "wholesaleOS/1.0 (driving-for-dollars lead capture)";

interface NominatimAddress {
  house_number?: string;
  road?: string;
  suburb?: string;
  neighbourhood?: string;
  city?: string;
  town?: string;
  village?: string;
  county?: string;
  state?: string;
  postcode?: string;
  country?: string;
}

// POST /api/drive/reverse-geocode — { lat, lon } -> { street, city, state, zip, displayName }
// Server-side so the browser never hits Nominatim directly (no CORS issues)
// and we can set the required User-Agent header.
export async function POST(req: Request) {
  try {
    requireFeature("drive");
    await requireApiUser(req);

    const body = await req.json().catch(() => ({}));
    const lat = Number(body.lat);
    const lon = Number(body.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      return NextResponse.json(
        { error: "lat and lon are required" },
        { status: 400 }
      );
    }

    const url =
      `${NOMINATIM_URL}?lat=${encodeURIComponent(lat)}` +
      `&lon=${encodeURIComponent(lon)}&format=jsonv2&addressdetails=1`;
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    });
    if (!res.ok) {
      throw new Error(`Geocoder responded ${res.status}`);
    }
    const data = (await res.json()) as {
      display_name?: string;
      address?: NominatimAddress;
    };
    const a = data.address ?? {};
    const street = [a.house_number, a.road].filter(Boolean).join(" ");
    const city = a.city || a.town || a.village || a.suburb || a.county || "";
    const state = a.state || "";
    // US postcodes can be "12345-6789"; keep the 5-digit part.
    const zip = (a.postcode || "").split("-")[0];

    return NextResponse.json({
      street,
      city,
      state,
      zip,
      displayName: data.display_name || "",
    });
  } catch (err: any) {
    const status = err?.status || 502;
    return NextResponse.json(
      { error: err?.message || "Reverse geocoding failed" },
      { status }
    );
  }
}
