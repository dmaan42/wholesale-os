"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Sidebar from "@/components/Sidebar";
import SubscriptionGate from "@/components/SubscriptionGate";
import { useAuth } from "@/lib/auth";
import { getSupabase } from "@/lib/supabase";

function authHeaders(session: any): HeadersInit {
  return {
    "Content-Type": "application/json",
    ...(session?.access_token
      ? { Authorization: `Bearer ${session.access_token}` }
      : {}),
  };
}

const DISTRESS_TAGS = [
  "Vacant",
  "Boarded Up",
  "Overgrown Yard",
  "Damaged Roof",
  "Fire Damage",
  "Peeling Paint",
  "Broken Windows",
  "Abandoned",
  "Tarp on Roof",
  "FSBO Sign",
];

interface Capture {
  id: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  photo_urls: string[];
  tags: string[];
  latitude: number | null;
  longitude: number | null;
  captured_at: string | null;
  notes: string;
  created_at: string;
}

type Stage = "idle" | "photo" | "locating" | "ready" | "saving";

/** Resize an image to max 1600px on the long edge, return a JPEG blob. */
function resizePhoto(file: File, maxDim = 1600): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.round(img.width * scale);
      const h = Math.round(img.height * scale);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Canvas not supported"));
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("Resize failed"))),
        "image/jpeg",
        0.85
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not read photo"));
    };
    img.src = url;
  });
}

function getGps(): Promise<{ lat: number; lon: number; accuracy: number }> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) {
      reject(new Error("GPS not available on this device"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        }),
      (err) => reject(new Error(err.message || "GPS lookup failed")),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 }
    );
  });
}

export default function DrivePage() {
  const router = useRouter();
  const { user, session, loading: authLoading } = useAuth();

  const [captures, setCaptures] = useState<Capture[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"list" | "map">("list");

  // Capture form state
  const [stage, setStage] = useState<Stage>("idle");
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [gps, setGps] = useState<{ lat: number; lon: number; accuracy: number } | null>(null);
  const [gpsNote, setGpsNote] = useState("");
  const [street, setStreet] = useState("");
  const [city, setCity] = useState("");
  const [stateCode, setStateCode] = useState("");
  const [zip, setZip] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [savedFlash, setSavedFlash] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const fileRef = useRef<HTMLInputElement>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInitRef = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/drive/captures", {
        headers: authHeaders(session),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load captures");
      setCaptures(data.captures ?? []);
    } catch (e: any) {
      setError(e.message || "Failed to load captures");
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user) refresh();
  }, [user, authLoading, router, refresh]);

  // Manual entry: open the capture form directly with no photo. The photo
  // is optional — saveCapture() already accepts a photo-less capture — and
  // the form offers a "Take / upload photo" button for those who want one.
  const startCapture = () => {
    setError("");
    setSavedFlash("");
    if (photoPreview) URL.revokeObjectURL(photoPreview);
    setPhotoPreview(null);
    setPhotoBlob(null);
    setTags([]);
    setNotes("");
    setGps(null);
    setGpsNote("✏️ Manual entry — add a photo if you have one, or just type the address.");
    setStreet("");
    setCity("");
    setStateCode("");
    setZip("");
    setStage("ready");
  };

  const onPhotoPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-picking the same file
    if (!file) return;
    // Snapshot whatever the user already typed. Nothing in the photo/GPS
    // flow below may blank a typed field; at the end, any snapshot value
    // that somehow got lost is restored (blank-fill only, never overwrite).
    const typed = { street, city, stateCode, zip };
    try {
      setStage("photo");
      const blob = await resizePhoto(file);
      setPhotoBlob(blob);
      setPhotoPreview(URL.createObjectURL(blob));
      // Preserve anything the user already typed in the manual-entry form.
      // Picking a photo mid-entry used to wipe the address, tags and notes;
      // only GPS state resets, and the geocode below only fills fields
      // that come back non-empty.
      setGps(null);
      setGpsNote("");

      // Grab GPS, then reverse-geocode to prefill the address.
      setStage("locating");
      try {
        const pos = await getGps();
        setGps(pos);
        setGpsNote(
          `📍 GPS ±${Math.round(pos.accuracy)}m — looking up address…`
        );
        try {
          const res = await fetch("/api/drive/reverse-geocode", {
            method: "POST",
            headers: authHeaders(session),
            body: JSON.stringify({ lat: pos.lat, lon: pos.lon }),
          });
          const data = await res.json();
          if (res.ok) {
            // Fill BLANK fields only. A geocode result must never replace
            // or blank out an address the user already typed — a typed
            // value always wins over the lookup.
            setStreet((prev) => (prev.trim() ? prev : data.street || prev));
            setCity((prev) => (prev.trim() ? prev : data.city || prev));
            setStateCode((prev) => (prev.trim() ? prev : data.state || prev));
            setZip((prev) => (prev.trim() ? prev : data.zip || prev));
            setGpsNote(
              `📍 GPS ±${Math.round(pos.accuracy)}m` +
                (data.street ? "" : " — address lookup came up empty, enter it manually")
            );
          } else {
            setGpsNote(
              `📍 GPS ±${Math.round(pos.accuracy)}m — address lookup failed, enter it manually`
            );
          }
        } catch {
          setGpsNote(
            `📍 GPS ±${Math.round(pos.accuracy)}m — address lookup failed, enter it manually`
          );
        }
      } catch (g: any) {
        setGpsNote(
          "⚠️ Couldn't get GPS (" + (g.message || "denied") + ") — enter the address manually"
        );
      }
      // Restore any typed field that was lost along the way (e.g. the
      // form remounting during the GPS wait). Blank-fill only: a field
      // that currently holds a value is never touched.
      if (typed.street) setStreet((prev) => prev || typed.street);
      if (typed.city) setCity((prev) => prev || typed.city);
      if (typed.stateCode) setStateCode((prev) => prev || typed.stateCode);
      if (typed.zip) setZip((prev) => prev || typed.zip);
      setStage("ready");
    } catch (e: any) {
      setError(e.message || "Could not process photo");
      setStage("idle");
    }
  };

  const toggleTag = (t: string) =>
    setTags((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));

  const cancelCapture = () => {
    if (photoPreview) URL.revokeObjectURL(photoPreview);
    setPhotoPreview(null);
    setPhotoBlob(null);
    setStage("idle");
    setError("");
  };

  const saveCapture = async () => {
    if (!street.trim()) {
      setError("Street address is required.");
      return;
    }
    if (!user) {
      setError("Not signed in.");
      return;
    }
    setError("");
    setStage("saving");
    let uploadedPath: string | null = null;
    try {
      // Check the tool is on before uploading anything, so a switched-off
      // Drive can never leave an orphaned photo in Storage.
      const check = await fetch("/api/drive/captures?check=1", {
        headers: authHeaders(session),
      });
      if (!check.ok) {
        const data = await check.json().catch(() => ({}));
        throw new Error(data.error || "This tool isn't turned on yet.");
      }
      // 1) Upload the photo to the user's own drive-photos folder.
      let photoUrls: string[] = [];
      if (photoBlob) {
        const path = `${user.id}/${crypto.randomUUID()}.jpg`;
        const { error: upErr } = await getSupabase()
          .storage.from("drive-photos")
          .upload(path, photoBlob, { contentType: "image/jpeg" });
        if (upErr) throw new Error("Photo upload failed: " + upErr.message);
        // Private photo: save only its path; the server hands back a
        // short-lived viewing link when this user loads their captures.
        photoUrls = [path];
        uploadedPath = path;
      }

      // 2) Save the lead.
      const res = await fetch("/api/drive/captures", {
        method: "POST",
        headers: authHeaders(session),
        body: JSON.stringify({
          address: street.trim(),
          city: city.trim(),
          state: stateCode.trim(),
          zip: zip.trim(),
          photoUrls,
          tags,
          latitude: gps?.lat ?? null,
          longitude: gps?.lon ?? null,
          notes: notes.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Save failed");

      cancelCapture();
      setSavedFlash("✅ Property saved as a lead");
      // Show the capture the POST just returned right away. Relying only
      // on the follow-up list fetch left the list looking empty ("No
      // properties captured yet") until a manual reload.
      if (data.capture) {
        setCaptures((prev) => [
          data.capture,
          ...prev.filter((c) => c.id !== data.capture.id),
        ]);
      }
      await refresh();
      setTimeout(() => setSavedFlash(""), 4000);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e: any) {
      // Best effort: do not leave the photo behind if saving the lead failed.
      if (uploadedPath) {
        await getSupabase().storage.from("drive-photos").remove([uploadedPath]).catch(() => null);
      }
      setError(e.message || "Save failed");
      setStage("ready");
    }
  };

  // Two-click delete, mirroring the lead/buyer delete pattern: the first
  // click arms the confirmation, the second click actually deletes. (The old
  // window.confirm() popup never surfaced in some browsers, so the button
  // appeared to do nothing.)
  const deleteCapture = async (capture: Capture) => {
    if (confirmDeleteId !== capture.id) {
      setConfirmDeleteId(capture.id);
      return;
    }
    setConfirmDeleteId(null);
    setError("");
    setDeletingId(capture.id);
    try {
      const res = await fetch(`/api/drive/captures?id=${encodeURIComponent(capture.id)}`, {
        method: "DELETE",
        headers: authHeaders(session),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Delete failed");
      setCaptures((prev) => prev.filter((c) => c.id !== capture.id));
    } catch (e: any) {
      setError(e.message || "Delete failed");
    } finally {
      setDeletingId(null);
    }
  };

  // Leaflet map (client-only, loaded on demand — no API key needed for OSM tiles).
  useEffect(() => {
    if (tab !== "map" || !mapRef.current || mapInitRef.current) return;
    const withCoords = captures.filter(
      (c) => c.latitude != null && c.longitude != null
    );
    if (withCoords.length === 0) return;
    let map: any = null;
    let cancelled = false;
    (async () => {
      const L = await import("leaflet");
      await import("leaflet/dist/leaflet.css");
      if (cancelled || !mapRef.current) return;
      mapInitRef.current = true;
      map = L.map(mapRef.current).setView(
        [withCoords[0].latitude as number, withCoords[0].longitude as number],
        13
      );
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        maxZoom: 19,
      }).addTo(map);
      const pin = L.divIcon({
        html: '<div style="font-size:28px;line-height:1">📍</div>',
        className: "",
        iconSize: [28, 28],
        iconAnchor: [14, 26],
      });
      const bounds = L.latLngBounds([]);
      withCoords.forEach((c) => {
        const m = L.marker([c.latitude as number, c.longitude as number], { icon: pin }).addTo(map);
        m.bindPopup(
          `<b>${c.address}</b><br/>${[c.city, c.state, c.zip].filter(Boolean).join(" ")}` +
            (c.tags?.length ? `<br/>${c.tags.join(", ")}` : "")
        );
        bounds.extend([c.latitude as number, c.longitude as number]);
      });
      if (withCoords.length > 1) map.fitBounds(bounds.pad(0.2));
    })();
    return () => {
      cancelled = true;
      if (map) map.remove();
      mapInitRef.current = false;
    };
  }, [tab, captures]);

  const capturing = stage !== "idle";

  return (
    <SubscriptionGate>
      <div className="min-h-screen bg-slate-950 text-white">
        <div className="hidden md:block">
          <Sidebar />
        </div>
        {/* Mobile top bar (sidebar hidden on phones for one-handed use) */}
        <div className="sticky top-0 z-30 flex items-center gap-3 border-b border-slate-800 bg-slate-950/95 p-4 backdrop-blur md:hidden">
          <Link href="/dashboard" className="text-xl" aria-label="Back to dashboard">
            ←
          </Link>
          <div>
            <h1 className="text-lg font-bold">🚗 Drive</h1>
            <p className="text-xs text-slate-400">Driving-for-dollars capture</p>
          </div>
        </div>

        <main className="pb-32 md:ml-64 md:pb-12 md:p-8">
          <div className="hidden md:mb-6 md:block">
            <h1 className="text-2xl font-bold">🚗 Drive</h1>
            <p className="mt-1 text-sm text-slate-400">
              Spot a distressed property while driving? Snap it, tag it, save it as a lead.
            </p>
          </div>

          {error && (
            <div className="mx-4 mb-4 rounded-lg border border-red-600/40 bg-red-500/10 p-3 text-sm text-red-300 md:mx-0">
              {error}
            </div>
          )}
          {savedFlash && (
            <div className="mx-4 mb-4 rounded-lg border border-emerald-600/40 bg-emerald-500/10 p-3 text-sm text-emerald-300 md:mx-0">
              {savedFlash}
            </div>
          )}

          {!capturing ? (
            <>
              {/* Tabs */}
              <div className="mx-4 mb-4 flex gap-2 md:mx-0">
                {(["list", "map"] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => setTab(t)}
                    className={`flex-1 rounded-xl px-4 py-3 text-sm font-semibold md:flex-none md:px-6 ${
                      tab === t
                        ? "bg-emerald-600 text-white"
                        : "bg-slate-800 text-slate-300"
                    }`}
                  >
                    {t === "list" ? "📋 List" : "🗺️ Map"}
                  </button>
                ))}
              </div>

              {loading ? (
                <p className="px-4 text-slate-400 md:px-0">Loading captures…</p>
              ) : tab === "map" ? (
                <div className="mx-4 md:mx-0">
                  {captures.some((c) => c.latitude != null) ? (
                    <div
                      ref={mapRef}
                      className="h-[60vh] w-full overflow-hidden rounded-xl border border-slate-700"
                    />
                  ) : (
                    <p className="rounded-xl border border-slate-700 bg-slate-900 p-6 text-center text-sm text-slate-400">
                      No captures with GPS yet. Snap a property with location on to see it on the map.
                    </p>
                  )}
                </div>
              ) : captures.length === 0 ? (
                <div className="mx-4 rounded-xl border border-slate-700 bg-slate-900 p-8 text-center md:mx-0">
                  <p className="text-4xl">🚗</p>
                  <p className="mt-3 font-semibold">No properties captured yet</p>
                  <p className="mt-1 text-sm text-slate-400">
                    Hit the big green button below when you spot a distressed house.
                  </p>
                </div>
              ) : (
                <div className="space-y-3 px-4 md:mx-0 md:grid md:grid-cols-2 md:gap-4 md:space-y-0 md:px-0 xl:grid-cols-3">
                  {captures.map((c) => (
                    <div
                      key={c.id}
                      className="overflow-hidden rounded-xl border border-slate-700 bg-slate-900"
                    >
                      {c.photo_urls?.[0] && (
                        <img
                          src={c.photo_urls[0]}
                          alt={c.address}
                          className="h-44 w-full object-cover"
                          loading="lazy"
                        />
                      )}
                      <div className="p-4">
                        <p className="font-semibold">{c.address}</p>
                        <p className="text-sm text-slate-400">
                          {[c.city, c.state, c.zip].filter(Boolean).join(" ")}
                        </p>
                        {c.tags?.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {c.tags.map((t) => (
                              <span
                                key={t}
                                className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-300"
                              >
                                {t}
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="mt-3 flex items-center justify-between">
                          <span className="text-xs text-slate-500">
                            {c.captured_at
                              ? new Date(c.captured_at).toLocaleDateString()
                              : ""}
                          </span>
                          <button
                            onClick={() => deleteCapture(c)}
                            disabled={deletingId === c.id}
                            className={`rounded-lg px-3 py-2 text-xs font-semibold disabled:opacity-50 ${
                              confirmDeleteId === c.id
                                ? "bg-red-500/20 text-red-300"
                                : "bg-slate-800 text-red-300 hover:bg-slate-700"
                            }`}
                          >
                            {deletingId === c.id
                              ? "Deleting…"
                              : confirmDeleteId === c.id
                                ? "⚠️ Click again to confirm delete"
                                : "🗑️ Delete"}
                          </button>
                          <Link
                            href="/leads"
                            className="rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-slate-700"
                          >
                            Open in Leads →
                          </Link>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            /* Capture form */
            <div className="mx-4 space-y-4 md:mx-0 md:max-w-2xl">
              {photoPreview && (
                <div className="relative">
                  <img
                    src={photoPreview}
                    alt="Captured property"
                    className="max-h-72 w-full rounded-xl object-cover"
                  />
                  <button
                    onClick={cancelCapture}
                    className="absolute right-2 top-2 rounded-lg bg-black/60 px-3 py-2 text-sm font-semibold"
                  >
                    ✕ Retake
                  </button>
                </div>
              )}

              {stage === "locating" || stage === "photo" ? (
                <div className="rounded-xl border border-slate-700 bg-slate-900 p-6 text-center">
                  <p className="animate-pulse text-lg">📍 Getting location…</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Stand near the property for best GPS accuracy
                  </p>
                </div>
              ) : null}
              {/* The form stays MOUNTED (just hidden) while the locating
                  panel shows. Swapping it out used to unmount the inputs
                  for the whole GPS wait, discarding any field value that
                  had not been committed to state yet (autofill, in-flight
                  entry) — the typed address came back empty afterwards. */}
              <div
                className={`space-y-4 ${
                  stage === "locating" || stage === "photo" ? "hidden" : ""
                }`}
              >
                <>
                  {!photoPreview && (
                    <button
                      type="button"
                      onClick={() => fileRef.current?.click()}
                      className="w-full rounded-xl border border-slate-600 px-4 py-3 font-semibold text-slate-200 hover:bg-slate-800"
                    >
                      📸 Take / upload photo
                    </button>
                  )}
                  {gpsNote && (
                    <p className="rounded-lg bg-slate-900 p-3 text-xs text-slate-300">
                      {gpsNote}
                    </p>
                  )}
                  <div>
                    <label className="mb-1 block text-sm font-semibold text-slate-300">
                      Street address *
                    </label>
                    <input
                      value={street}
                      onChange={(e) => setStreet(e.target.value)}
                      placeholder="123 Main St"
                      className="w-full rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-base"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-sm font-semibold text-slate-300">
                        City
                      </label>
                      <input
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        placeholder="Youngstown"
                        className="w-full rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-base"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="mb-1 block text-sm font-semibold text-slate-300">
                          State
                        </label>
                        <input
                          value={stateCode}
                          onChange={(e) => setStateCode(e.target.value)}
                          placeholder="OH"
                          className="w-full rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-base"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-sm font-semibold text-slate-300">
                          ZIP
                        </label>
                        <input
                          value={zip}
                          onChange={(e) => setZip(e.target.value)}
                          placeholder="44502"
                          inputMode="numeric"
                          className="w-full rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-base"
                        />
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="mb-2 block text-sm font-semibold text-slate-300">
                      What do you see? (tap all that apply)
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {DISTRESS_TAGS.map((t) => {
                        const active = tags.includes(t);
                        return (
                          <button
                            key={t}
                            type="button"
                            onClick={() => toggleTag(t)}
                            className={`rounded-full px-4 py-2.5 text-sm font-semibold transition-colors ${
                              active
                                ? "bg-amber-500 text-black"
                                : "bg-slate-800 text-slate-300"
                            }`}
                          >
                            {active ? "✓ " : ""}{t}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-sm font-semibold text-slate-300">
                      Notes
                    </label>
                    <textarea
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="e.g. Blue tarp on roof, mail piling up…"
                      rows={3}
                      className="w-full rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-base"
                    />
                  </div>

                  <div className="flex gap-3">
                    <button
                      onClick={cancelCapture}
                      className="flex-1 rounded-xl border border-slate-600 px-4 py-4 font-semibold text-slate-300"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={saveCapture}
                      disabled={stage === "saving"}
                      className="flex-[2] rounded-xl bg-emerald-600 px-4 py-4 text-lg font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                    >
                      {stage === "saving" ? "Saving…" : "💾 Save as Lead"}
                    </button>
                  </div>
                </>
              </div>
            </div>
          )}

          {/* Hidden camera/file input */}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={onPhotoPicked}
          />
        </main>

        {/* Big thumb-friendly capture button */}
        {!capturing && (
          <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-slate-800 bg-slate-950/95 p-4 backdrop-blur md:left-64">
            <button
              onClick={startCapture}
              className="w-full rounded-2xl bg-emerald-600 py-4 text-xl font-bold text-white shadow-lg shadow-emerald-900/40 hover:bg-emerald-500 active:scale-[0.99] md:mx-auto md:max-w-md"
            >
              📸 Add Property
            </button>
          </div>
        )}
      </div>
    </SubscriptionGate>
  );
}
