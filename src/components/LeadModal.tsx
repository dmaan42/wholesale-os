"use client";

import { useState, useEffect } from "react";
import {
  Lead,
  LeadStatus,
  PIPELINE_STAGES,
  FOLLOW_UP_BUCKETS,
  type FollowUpBucket,
  type FollowUpTask,
} from "@/lib/types";
import {
  getCallLogs,
  getFollowUpTasks,
  generateFollowUpPlan,
  stopFollowUps,
  completeFollowUpTask,
  type CallLog,
} from "@/lib/db";
import { DISTRESS_SIGNALS } from "@/lib/distress-signals";
import { useAuth } from "@/lib/auth";

interface TracePhone {
  number: string;
  type: string | null;
  dnc: boolean;
  litigator: boolean;
}

interface TracePerson {
  name: string | null;
  phones: TracePhone[];
  emails: string[];
}

interface CompItem {
  street: string;
  city: string;
  state: string;
  zip: string;
  salePrice: number;
  saleDate: string | null;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  yearBuilt: number | null;
  distanceMiles: number | null;
  pricePerSqft: number | null;
}

interface CompsData {
  subject: {
    street: string;
    city: string;
    state: string;
    zip: string;
    beds: number | null;
    baths: number | null;
    sqft: number | null;
    yearBuilt: number | null;
    propertyType: string | null;
    estimatedValue: number | null;
  };
  comps: CompItem[];
  arv: { average: number; median: number; sqftBased: number | null; count: number };
  billedRecords: number;
}

interface Props {
  lead: Lead | null;
  open: boolean;
  onClose: () => void;
  /** Must reject on failure: the modal stays open and shows the error
   * instead of closing over an unsaved change. */
  onSave: (lead: Lead) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

export default function LeadModal({ lead, open, onClose, onSave, onDelete }: Props) {
  const [form, setForm] = useState<Partial<Lead>>({});
  const [calling, setCalling] = useState(false);
  const [callingOwn, setCallingOwn] = useState(false);
  const [callMsg, setCallMsg] = useState("");
  const [callLogs, setCallLogs] = useState<CallLog[]>([]);
  // Recording playback: fetched via the authenticated proxy
  // (/api/call-logs/recording) and played from a blob URL — a raw
  // provider URL can't be played directly (Twilio URLs need Basic Auth,
  // ElevenLabs URLs are short-lived signed URLs).
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioFor, setAudioFor] = useState<string | null>(null);
  const [tracing, setTracing] = useState(false);
  const [traceMsg, setTraceMsg] = useState("");
  const [tracePersons, setTracePersons] = useState<TracePerson[]>([]);
  const [compsLoading, setCompsLoading] = useState(false);
  const [compsMsg, setCompsMsg] = useState("");
  const [compsData, setCompsData] = useState<CompsData | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [saveError, setSaveError] = useState("");
  // Follow-up cadence (Brain Phase 1) — only shown when the operator
  // has turned the module on (WHOLESALEOS_FEATURE_FOLLOWUPS).
  const [fuEnabled, setFuEnabled] = useState(false);
  const [fuTasks, setFuTasks] = useState<FollowUpTask[]>([]);
  const [fuBucket, setFuBucket] = useState<FollowUpBucket>("needs_time");
  const [fuMsg, setFuMsg] = useState("");
  const [fuBusy, setFuBusy] = useState(false);
  const { session } = useAuth();

  useEffect(() => {
    if (lead && open) {
      setForm({ ...lead });
      setCallMsg("");
      setTraceMsg("");
      setTracePersons([]);
      setCompsMsg("");
      setCompsData(null);
      setConfirmDelete(false);
      setSaveError("");
      setFuTasks([]);
      setFuMsg("");
      setFuBucket(lead.followUpBucket ?? "needs_time");
      getCallLogs(lead.id).then(setCallLogs).catch(() => {});
      fetch("/api/features")
        .then((r) => r.json())
        .then((d) => {
          const on = !!d?.features?.followups;
          setFuEnabled(on);
          if (on) {
            getFollowUpTasks(lead.id).then(setFuTasks).catch(() => {});
          }
        })
        .catch(() => {});
    }
  }, [lead, open]);

  const refreshFuTasks = async () => {
    if (!lead) return;
    try {
      setFuTasks(await getFollowUpTasks(lead.id));
    } catch {
      /* follow-up tables may not exist yet — leave the list as-is */
    }
  };

  const handleGeneratePlan = async () => {
    if (!lead) return;
    setFuBusy(true);
    setFuMsg("");
    try {
      const tasks = await generateFollowUpPlan(lead.id, fuBucket);
      setFuTasks(tasks);
      setForm((prev) => ({
        ...prev,
        followUpBucket: fuBucket,
        followUpStoppedReason: null,
      }));
      setFuMsg(
        `📅 Plan started: ${tasks.length} follow-ups scheduled (calls and letters, weekly). Nothing sends itself — work them from the Follow-Ups page.`
      );
    } catch (e: any) {
      setFuMsg(e.message || "Could not start the follow-up plan.");
    } finally {
      setFuBusy(false);
    }
  };

  const handleStopPlan = async () => {
    if (!lead) return;
    setFuBusy(true);
    setFuMsg("");
    try {
      await stopFollowUps(lead.id, "manual");
      setForm((prev) => ({ ...prev, followUpStoppedReason: "manual" }));
      await refreshFuTasks();
      setFuMsg("Follow-ups stopped for this lead.");
    } catch (e: any) {
      setFuMsg(e.message || "Could not stop follow-ups.");
    } finally {
      setFuBusy(false);
    }
  };

  const handleTaskOutcome = async (
    task: FollowUpTask,
    outcome: "done" | "no_answer" | "replied" | "opt_out" | "skipped"
  ) => {
    setFuBusy(true);
    try {
      await completeFollowUpTask(task.id, outcome);
      if (outcome === "replied" || outcome === "opt_out") {
        setForm((prev) => ({ ...prev, followUpStoppedReason: outcome }));
      }
      await refreshFuTasks();
    } catch (e: any) {
      setFuMsg(e.message || "Could not update that task.");
    } finally {
      setFuBusy(false);
    }
  };

  const handleCallAI = async () => {
    if (!lead) return;
    if (!lead.phone) {
      setCallMsg("Add a phone number to the lead first.");
      return;
    }
    setCalling(true);
    setCallMsg("");
    try {
      const res = await fetch("/api/dial", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token
            ? { Authorization: `Bearer ${session.access_token}` }
            : {}),
        },
        body: JSON.stringify({ leadId: lead.id, phone: lead.phone }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Call failed");
      setCallMsg("📞 Calling now — the outcome and recording will appear here when it finishes.");
      getCallLogs(lead.id).then(setCallLogs).catch(() => {});
    } catch (e: any) {
      setCallMsg(e.message || "Call failed");
    } finally {
      setCalling(false);
    }
  };

  // Own dialer: Twilio + our own TwiML agent, no ElevenLabs. Mirrors
  // handleCallAI's authenticated fetch, but posts to /api/own-dial and
  // surfaces the server's error verbatim (including any Twilio error
  // code/message) instead of a generic failure.
  const handleCallOwnDialer = async () => {
    if (!lead) return;
    if (!lead.phone) {
      setCallMsg("Add a phone number to the lead first.");
      return;
    }
    setCallingOwn(true);
    setCallMsg("");
    try {
      const res = await fetch("/api/own-dial", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token
            ? { Authorization: `Bearer ${session.access_token}` }
            : {}),
        },
        body: JSON.stringify({ leadId: lead.id, phone: lead.phone }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Own dialer call failed");
      setCallMsg("📞 Calling now with Own Dialer — the outcome and recording will appear here when it finishes.");
      getCallLogs(lead.id).then(setCallLogs).catch(() => {});
    } catch (e: any) {
      setCallMsg(e.message || "Own dialer call failed");
    } finally {
      setCallingOwn(false);
    }
  };

  const playRecording = async (providerCallId: string) => {
    if (audioFor === providerCallId && audioUrl) {
      setAudioFor(null);
      setAudioUrl(null);
      return;
    }
    try {
      const res = await fetch(
        `/api/call-logs/recording?providerCallId=${encodeURIComponent(providerCallId)}`,
        {
          headers: session?.access_token
            ? { Authorization: `Bearer ${session.access_token}` }
            : {},
        }
      );
      if (!res.ok) throw new Error("Recording unavailable");
      const blob = await res.blob();
      if (audioUrl) URL.revokeObjectURL(audioUrl);
      setAudioUrl(URL.createObjectURL(blob));
      setAudioFor(providerCallId);
    } catch {
      setCallMsg("Recording unavailable for this call.");
    }
  };

  const handleSkipTrace = async () => {
    if (!lead) return;
    setTracing(true);
    setTraceMsg("");
    setTracePersons([]);
    try {
      const res = await fetch("/api/skip-trace", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token
            ? { Authorization: `Bearer ${session.access_token}` }
            : {}),
        },
        body: JSON.stringify({ leadId: lead.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Skip trace failed");
      const persons: TracePerson[] = data.persons || [];
      setTracePersons(persons);
      const parts: string[] = [];
      if (data.matchedCount > 0) {
        parts.push(`Found ${data.matchedCount} contact${data.matchedCount === 1 ? "" : "s"}`);
      } else {
        parts.push("No contacts found for this address");
      }
      if (data.savedOwnerName) parts.push(`owner name saved`);
      if (data.savedPhone) {
        parts.push(`phone saved`);
        setForm((prev) => ({ ...prev, phone: data.savedPhone }));
      }
      setTraceMsg(`🔍 ${parts.join(" · ")}.`);
    } catch (e: any) {
      setTraceMsg(e.message || "Skip trace failed");
    } finally {
      setTracing(false);
    }
  };

  const useTracePhone = (num: string) => {
    setForm((prev) => ({ ...prev, phone: num }));
    setTraceMsg(`📱 ${num} set as lead phone — hit Save Changes to keep it.`);
  };

  const handleGetComps = async () => {
    if (!lead) return;
    const street = (form.address || "").trim();
    const city = (form.city || "").trim();
    const state = (form.state || "").trim();
    if (!street || !city || !state) {
      setCompsMsg("Add the property address, city, and state first.");
      return;
    }
    setCompsLoading(true);
    setCompsMsg("");
    setCompsData(null);
    try {
      const res = await fetch("/api/comps", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token
            ? { Authorization: `Bearer ${session.access_token}` }
            : {}),
        },
        body: JSON.stringify({
          street,
          city,
          state,
          zip: (form.zip || "").trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Comps lookup failed");
      setCompsData(data);
      if (data.comps.length === 0) {
        setCompsMsg("No comparable sales found nearby — try widening the search.");
      }
    } catch (e: any) {
      setCompsMsg(e.message || "Comps lookup failed");
    } finally {
      setCompsLoading(false);
    }
  };

  const useCompsArv = () => {
    if (!compsData) return;
    setForm((prev) => ({ ...prev, arv: compsData.arv.average }));
    setCompsMsg(`💰 ARV set to $${compsData.arv.average.toLocaleString()} — hit Save Changes to keep it.`);
  };

  if (!open || !lead) return null;

  const handleChange = (field: keyof Lead, value: string | number) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveError("");
    try {
      await onSave({ ...lead, ...form } as Lead);
      onClose();
    } catch (e: any) {
      // Stay open with the error visible — closing here used to make a
      // failed save indistinguishable from a successful one.
      setSaveError(e.message || "Could not save this lead.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) {
      // Arm the confirmation and leave it armed until the modal closes
      // or the delete runs. This used to auto-reset after 5 seconds,
      // which silently swallowed the confirm click for anyone who
      // paused to read the warning (staging retest, 2026-12-31: five
      // in-app delete attempts "did nothing" for exactly this reason).
      setConfirmDelete(true);
      return;
    }
    setDeleting(true);
    setSaveError("");
    try {
      await onDelete(lead.id);
      onClose();
    } catch (e: any) {
      setConfirmDelete(false);
      setSaveError(e.message || "Could not delete this lead.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div className="sticky top-0 flex items-center justify-between border-b border-slate-700 bg-slate-900 px-6 py-4">
          <h2 className="text-lg font-semibold text-white">Lead Details</h2>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white text-xl">
            ✕
          </button>
        </div>

        <div className="space-y-4 p-6">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">Property Address</label>
              <input
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                value={form.address || ""}
                onChange={(e) => handleChange("address", e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">City / State / Zip</label>
              <div className="flex gap-2">
                <input
                  className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                  value={form.city || ""}
                  onChange={(e) => handleChange("city", e.target.value)}
                  placeholder="City"
                />
                <input
                  className="w-16 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                  value={form.state || ""}
                  onChange={(e) => handleChange("state", e.target.value)}
                  placeholder="ST"
                />
                <input
                  className="w-24 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                  value={form.zip || ""}
                  onChange={(e) => handleChange("zip", e.target.value)}
                  placeholder="Zip"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">Owner Name</label>
              <input
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                value={form.ownerName || ""}
                onChange={(e) => handleChange("ownerName", e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">Phone</label>
              <input
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                value={form.phone || ""}
                onChange={(e) => handleChange("phone", e.target.value)}
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-400">Contact type</label>
            <select
              className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              value={form.recipientType || "owner"}
              onChange={(e) => handleChange("recipientType", e.target.value)}
            >
              <option value="owner">Property owner</option>
              <option value="agent">Listing agent</option>
            </select>
            <p className="mt-1 text-xs text-slate-500">
              Listing agent uses the agent greeting — it asks about the seller, never “your property”.
            </p>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-400">Email</label>
            <input
              className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              value={form.email || ""}
              onChange={(e) => handleChange("email", e.target.value)}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-400">Motivation</label>
            <input
              className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              value={form.motivation || ""}
              onChange={(e) => handleChange("motivation", e.target.value)}
            />
          </div>

          <div className="grid grid-cols-3 gap-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">ARV</label>
              <input
                type="number"
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                value={form.arv || 0}
                onChange={(e) => handleChange("arv", Number(e.target.value))}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">Repair Estimate</label>
              <input
                type="number"
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                value={form.repairEstimate || 0}
                onChange={(e) => handleChange("repairEstimate", Number(e.target.value))}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">Offer Price</label>
              <input
                type="number"
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                value={form.offerPrice || 0}
                onChange={(e) => handleChange("offerPrice", Number(e.target.value))}
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-400">Status</label>
            <select
              className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              value={form.status || "new"}
              onChange={(e) => handleChange("status", e.target.value as LeadStatus)}
            >
              {PIPELINE_STAGES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-400">Source</label>
            <input
              className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              value={form.source || ""}
              onChange={(e) => handleChange("source", e.target.value)}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-400">Notes</label>
            <textarea
              rows={3}
              className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              value={form.notes || ""}
              onChange={(e) => handleChange("notes", e.target.value)}
            />
          </div>

          {/* Distress signals + per-property score (Brain Phase 1) */}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-400">
              Distress signals{" "}
              <span className="text-slate-500">
                ({(form.distressSignals ?? []).length} stacked — more is better)
              </span>
            </label>
            <div className="flex flex-wrap gap-1.5">
              {DISTRESS_SIGNALS.map((s) => {
                const active = (form.distressSignals ?? []).includes(s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      const cur = form.distressSignals ?? [];
                      setForm((prev) => ({
                        ...prev,
                        distressSignals: active
                          ? cur.filter((x) => x !== s.id)
                          : [...cur, s.id],
                      }));
                    }}
                    className={`rounded-full border px-2.5 py-1 text-xs font-medium ${
                      active
                        ? "border-amber-500 bg-amber-500/20 text-amber-300"
                        : "border-slate-700 bg-slate-800 text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {active ? "✓ " : ""}{s.label}
                  </button>
                );
              })}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Eviction, water shut-off, fire damage and pre-lien come from
              court and city records — tick them when your records pull
              shows them for this property.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-400">
                Distress score (0–100)
              </label>
              <input
                type="number"
                min={0}
                max={100}
                placeholder="Not scored yet"
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                value={form.distressScore ?? ""}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    distressScore:
                      e.target.value === ""
                        ? null
                        : Math.max(0, Math.min(100, Number(e.target.value))),
                  }))
                }
              />
            </div>
            <div className="flex items-end pb-2">
              <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-300">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-emerald-500"
                  checked={!!form.distressScoreVerified}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      distressScoreVerified: e.target.checked,
                    }))
                  }
                />
                I checked this score against the property
              </label>
            </div>
          </div>

          {/* Follow-up cadence (Brain Phase 1, feature-gated) */}
          {fuEnabled && (
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-4">
              <label className="mb-2 block text-xs font-medium text-slate-400">
                Follow-ups — calls &amp; letters only, nothing sends itself
              </label>
              {form.followUpStoppedReason ? (
                <p className="mb-3 text-xs text-amber-300">
                  Follow-ups stopped: {form.followUpStoppedReason === "replied"
                    ? "they replied"
                    : form.followUpStoppedReason === "opt_out"
                      ? "they opted out"
                      : form.followUpStoppedReason === "contract"
                        ? "deal went under contract"
                        : form.followUpStoppedReason === "dead"
                          ? "lead marked dead"
                          : "stopped by hand"}
                  . Starting a new plan clears this.
                </p>
              ) : null}
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <select
                  value={fuBucket}
                  onChange={(e) => setFuBucket(e.target.value as FollowUpBucket)}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                >
                  {FOLLOW_UP_BUCKETS.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleGeneratePlan}
                  disabled={fuBusy}
                  className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {fuTasks.some((t) => t.status === "pending")
                    ? "Restart plan"
                    : "Start follow-up plan"}
                </button>
                {fuTasks.some((t) => t.status === "pending") && (
                  <button
                    type="button"
                    onClick={handleStopPlan}
                    disabled={fuBusy}
                    className="rounded-lg border border-slate-600 px-3 py-2 text-sm text-slate-300 hover:bg-slate-800 disabled:opacity-50"
                  >
                    Stop follow-ups
                  </button>
                )}
              </div>
              {fuMsg && <p className="mb-2 text-xs text-slate-400">{fuMsg}</p>}
              {fuTasks.length > 0 && (
                <div className="space-y-1.5">
                  {fuTasks.map((t) => (
                    <div
                      key={t.id}
                      className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-800/60 px-3 py-2 text-xs"
                    >
                      <span>{t.kind === "call" ? "📞" : "✉️"}</span>
                      <span className="font-medium text-slate-200">
                        {t.dueDate}
                      </span>
                      <span className="flex-1 text-slate-400">{t.note}</span>
                      {t.status === "pending" ? (
                        <>
                          <button
                            type="button"
                            disabled={fuBusy}
                            onClick={() => handleTaskOutcome(t, "done")}
                            className="rounded bg-slate-700 px-2 py-1 text-slate-200 hover:bg-slate-600 disabled:opacity-50"
                          >
                            Done
                          </button>
                          <button
                            type="button"
                            disabled={fuBusy}
                            onClick={() => handleTaskOutcome(t, "replied")}
                            className="rounded bg-emerald-600/30 px-2 py-1 text-emerald-300 hover:bg-emerald-600/50 disabled:opacity-50"
                          >
                            They replied
                          </button>
                          <button
                            type="button"
                            disabled={fuBusy}
                            onClick={() => handleTaskOutcome(t, "opt_out")}
                            className="rounded bg-red-600/20 px-2 py-1 text-red-300 hover:bg-red-600/40 disabled:opacity-50"
                          >
                            Opted out
                          </button>
                          <button
                            type="button"
                            disabled={fuBusy}
                            onClick={() => handleTaskOutcome(t, "skipped")}
                            className="rounded bg-slate-800 px-2 py-1 text-slate-400 hover:bg-slate-700 disabled:opacity-50"
                          >
                            Skip
                          </button>
                        </>
                      ) : (
                        <span className="text-slate-500">
                          {t.status}
                          {t.outcome ? ` · ${t.outcome}` : ""}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {compsMsg && (
            <p className="text-xs text-slate-400">{compsMsg}</p>
          )}
          {compsData && compsData.comps.length > 0 && (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <label className="block text-xs font-medium text-slate-400">
                  Comparable Sales ({compsData.comps.length})
                </label>
                <button
                  onClick={useCompsArv}
                  className="rounded bg-emerald-600/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-400 hover:bg-emerald-600/40"
                >
                  Use ${compsData.arv.average.toLocaleString()} as ARV
                </button>
              </div>
              <div className="mb-2 rounded-lg border border-emerald-800/50 bg-emerald-950/30 px-3 py-2">
                <p className="text-sm font-semibold text-emerald-300">
                  ARV ${compsData.arv.average.toLocaleString()}
                </p>
                <p className="text-[11px] text-slate-400">
                  Median ${compsData.arv.median.toLocaleString()}
                  {compsData.arv.sqftBased !== null &&
                    ` · $/sqft based $${compsData.arv.sqftBased.toLocaleString()}`}
                  {" "}· from {compsData.arv.count} sold{" "}
                  {compsData.arv.count === 1 ? "comp" : "comps"}
                </p>
                {compsData.subject.beds !== null && (
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Subject: {compsData.subject.beds}bd
                    {compsData.subject.baths !== null && `/${compsData.subject.baths}ba`}
                    {compsData.subject.sqft !== null &&
                      ` · ${compsData.subject.sqft.toLocaleString()} sqft`}
                    {compsData.subject.yearBuilt !== null &&
                      ` · built ${compsData.subject.yearBuilt}`}
                  </p>
                )}
              </div>
              <div className="max-h-56 space-y-2 overflow-y-auto">
                {compsData.comps.map((c, i) => (
                  <div
                    key={i}
                    className="rounded-lg border border-slate-800 bg-slate-800/50 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-200">
                        {c.street}, {c.city}, {c.state} {c.zip}
                      </span>
                      <span className="shrink-0 font-semibold text-emerald-400">
                        ${c.salePrice.toLocaleString()}
                      </span>
                    </div>
                    <p className="mt-0.5 text-slate-500">
                      {c.saleDate
                        ? new Date(c.saleDate).toLocaleDateString()
                        : "Date unknown"}
                      {c.beds !== null && ` · ${c.beds}bd`}
                      {c.baths !== null && `/${c.baths}ba`}
                      {c.sqft !== null && ` · ${c.sqft.toLocaleString()} sqft`}
                      {c.distanceMiles !== null && ` · ${c.distanceMiles} mi`}
                      {c.pricePerSqft !== null && ` · $${c.pricePerSqft}/sqft`}
                    </p>
                  </div>
                ))}
              </div>
              <p className="mt-1 text-[10px] text-slate-600">
                Powered by your BatchData account.
              </p>
            </div>
          )}

          {traceMsg && (
            <p className="text-xs text-slate-400">{traceMsg}</p>
          )}
          {tracePersons.length > 0 && (
            <div>
              <label className="mb-2 block text-xs font-medium text-slate-400">
                Skip Trace Results ({tracePersons.length} contact{tracePersons.length === 1 ? "" : "s"})
              </label>
              <div className="space-y-2">
                {tracePersons.map((p, i) => (
                  <div key={i} className="rounded-lg border border-slate-800 bg-slate-800/50 px-3 py-2 text-xs">
                    {p.name && (
                      <p className="font-medium text-slate-200">{p.name}</p>
                    )}
                    {p.phones.length === 0 && (
                      <p className="mt-1 text-slate-500">No phones found</p>
                    )}
                    {p.phones.map((ph, j) => {
                      const blocked = ph.dnc || ph.litigator;
                      return (
                        <div key={j} className="mt-1.5 flex items-center justify-between gap-2">
                          <span className={blocked ? "text-slate-500 line-through" : "text-slate-300"}>
                            {ph.number}
                            {ph.type ? ` · ${ph.type}` : ""}
                          </span>
                          <span className="flex items-center gap-1.5">
                            {ph.dnc && (
                              <span className="rounded bg-red-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-red-400">
                                DNC
                              </span>
                            )}
                            {ph.litigator && (
                              <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-400">
                                LITIGATOR
                              </span>
                            )}
                            {!blocked && (
                              <button
                                onClick={() => useTracePhone(ph.number)}
                                className="rounded bg-emerald-600/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-400 hover:bg-emerald-600/40"
                              >
                                Use
                              </button>
                            )}
                          </span>
                        </div>
                      );
                    })}
                    {p.emails.length > 0 && (
                      <p className="mt-1 text-slate-500">{p.emails.join(", ")}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <label className="mb-2 block text-xs font-medium text-slate-400">
              AI Call History {callLogs.length > 0 && `(${callLogs.length})`}
            </label>
            {callLogs.length === 0 ? (
              <p className="text-xs text-slate-600">No AI calls yet — hit “Call with AI” below.</p>
            ) : (
              <div className="space-y-2">
                {callLogs.slice(0, 3).map((c) => (
                  <div key={c.id} className="rounded-lg border border-slate-800 bg-slate-800/50 px-3 py-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-slate-300">
                        {new Date(c.createdAt).toLocaleDateString()} · {c.status}
                        {c.durationSeconds > 0 && ` · ${c.durationSeconds}s`}
                      </span>
                      {c.providerCallId ? (
                        <button
                          onClick={() => playRecording(c.providerCallId as string)}
                          className="text-emerald-400 hover:underline"
                        >
                          ▶ Recording
                        </button>
                      ) : (
                        c.recordingUrl && (
                          <a href={c.recordingUrl} target="_blank" rel="noreferrer" className="text-emerald-400 hover:underline">
                            ▶ Recording
                          </a>
                        )
                      )}
                      {audioFor === c.providerCallId && audioUrl && (
                        <audio controls src={audioUrl} className="mt-1 w-full" />
                      )}
                    </div>
                    {(c.outcome || c.summary) && (
                      <p className="mt-1 text-slate-400">{c.outcome || c.summary}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {callMsg && (
          <p className="px-6 pt-1 text-xs text-slate-400">{callMsg}</p>
        )}
        {saveError && (
          <p className="mx-6 mt-3 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {saveError}
          </p>
        )}
        <div className="flex items-center justify-between gap-3 border-t border-slate-700 px-6 py-4">
          <div className="flex items-center gap-2">
            <button
              onClick={handleDelete}
              disabled={deleting}
              className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-red-500/10 disabled:opacity-60 ${
                confirmDelete ? "bg-red-500/20 font-semibold text-red-300" : "text-red-400"
              }`}
            >
              {deleting
                ? "Deleting…"
                : confirmDelete
                  ? "⚠️ Click again to confirm delete"
                  : "🗑️ Delete"}
            </button>
            <button
              onClick={handleCallAI}
              disabled={calling}
              className="flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-60"
            >
              {calling ? "Dialing…" : "📞 Call with AI"}
            </button>
            <button
              onClick={handleCallOwnDialer}
              disabled={callingOwn}
              className="flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-sm font-medium text-white hover:bg-teal-500 disabled:opacity-60"
            >
              {callingOwn ? "Dialing…" : "📞 Call with Own Dialer"}
            </button>
            <button
              onClick={handleSkipTrace}
              disabled={tracing}
              className="flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-500 disabled:opacity-60"
            >
              {tracing ? "Tracing…" : "🔍 Skip Trace"}
            </button>
            <button
              onClick={handleGetComps}
              disabled={compsLoading}
              className="flex items-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-white hover:bg-amber-500 disabled:opacity-60"
            >
              {compsLoading ? "Finding…" : "🏠 Get Comps"}
            </button>
          </div>
          <div className="flex gap-2">
            <button
              onClick={onClose}
              className="rounded-lg border border-slate-600 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={saving}
              className="flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-60"
            >
              {saving ? "Saving…" : "💾 Save Changes"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
