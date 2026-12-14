"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Sidebar from "@/components/Sidebar";
import SubscriptionGate from "@/components/SubscriptionGate";
import { useAuth } from "@/lib/auth";
import { getLeads, getProfile, twilioSmsConnected } from "@/lib/db";
import type { Lead } from "@/lib/types";

interface SmsCampaign {
  id: string;
  name: string;
  status: string;
  total_recipients: number;
  sent_count: number;
  delivered_count: number;
  failed_count: number;
  created_at: string;
}

function authHeaders(session: any): HeadersInit {
  return {
    "Content-Type": "application/json",
    ...(session?.access_token
      ? { Authorization: `Bearer ${session.access_token}` }
      : {}),
  };
}

const STATUS_STYLES: Record<string, string> = {
  sending: "bg-amber-500/15 text-amber-400",
  completed: "bg-emerald-500/15 text-emerald-400",
  failed: "bg-red-500/15 text-red-400",
};

const OPT_OUT_SUFFIX = "Reply STOP to opt out";

/** Client-side preview of template variables (mirrors server personalizeSms). */
function applyVars(
  t: string,
  v: { owner_name: string; address: string; city: string }
): string {
  return t
    .replace(/\{\{\s*owner_name\s*\}\}/gi, v.owner_name || "[name]")
    .replace(/\{\{\s*address\s*\}\}/gi, v.address || "[address]")
    .replace(/\{\{\s*city\s*\}\}/gi, v.city || "[city]");
}

export default function SmsPage() {
  const router = useRouter();
  const { user, session, loading: authLoading } = useAuth();
  const [campaigns, setCampaigns] = useState<SmsCampaign[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [smsSetup, setSmsSetup] = useState<boolean | null>(null);

  // Compose state
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sending, setSending] = useState(false);
  const [confirmArmed, setConfirmArmed] = useState(false);
  const [error, setError] = useState("");
  const [showPreview, setShowPreview] = useState(false);

  const refresh = async () => {
    try {
      const [l, p] = await Promise.all([getLeads(), getProfile()]);
      setLeads(l);
      setSmsSetup(twilioSmsConnected(p));
      const res = await fetch("/api/sms-campaigns", {
        headers: authHeaders(session),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setCampaigns(data.campaigns ?? []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user) refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, authLoading, router]);

  // Only leads with a plausible phone number can receive SMS.
  // (Leads carry no DNC flag — sms_unsubscribed is enforced server-side.)
  const textableLeads = useMemo(() => {
    const digits = (p: string) => (p || "").replace(/\D/g, "");
    return leads.filter((l) => {
      const d = digits(l.phone);
      return d.length === 10 || (d.length === 11 && d.startsWith("1"));
    });
  }, [leads]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return textableLeads;
    return textableLeads.filter((l) =>
      `${l.ownerName} ${l.phone} ${l.address} ${l.city}`.toLowerCase().includes(q)
    );
  }, [textableLeads, query]);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (selected.size === filtered.length) setSelected(new Set());
    else setSelected(new Set(filtered.map((l) => l.id)));
  };

  // Preview uses the first selected lead (or the first match).
  const previewLead: Lead | undefined = useMemo(() => {
    const firstId = [...selected][0];
    return leads.find((l) => l.id === firstId) ?? filtered[0];
  }, [selected, leads, filtered]);

  const previewText = useMemo(() => {
    const v = {
      owner_name: previewLead?.ownerName ?? "",
      address: previewLead?.address ?? "",
      city: previewLead?.city ?? "",
    };
    const text = applyVars(message, v).trim();
    return text ? `${text} ${OPT_OUT_SUFFIX}` : "";
  }, [message, previewLead]);

  const charCount = previewText.length;
  const segments = charCount === 0 ? 0 : Math.ceil(charCount / 160);

  const send = async () => {
    setError("");
    if (selected.size === 0) {
      setError("Select at least one lead.");
      setConfirmArmed(false);
      return;
    }
    if (!message.trim()) {
      setError("Write your message first.");
      setConfirmArmed(false);
      return;
    }
    // Two-step inline confirmation. First click arms, second click sends.
    if (!confirmArmed) {
      setConfirmArmed(true);
      return;
    }
    setConfirmArmed(false);
    setSending(true);
    try {
      const res = await fetch("/api/sms-campaigns", {
        method: "POST",
        headers: authHeaders(session),
        body: JSON.stringify({
          name: name || "Untitled SMS campaign",
          message: message.trim(),
          leadIds: [...selected],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Send failed");
      setModalOpen(false);
      setName("");
      setMessage("");
      setSelected(new Set());
      setQuery("");
      setShowPreview(false);
      refresh();
    } catch (e: any) {
      setError(e.message || "Send failed");
    } finally {
      setSending(false);
    }
  };

  if (authLoading || loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950">
        <p className="text-slate-500">Loading…</p>
      </div>
    );
  }
  if (!user) return null;

  return (
    <SubscriptionGate>
      <div className="min-h-screen bg-slate-950 text-slate-100">
        <Sidebar />
        <main className="ml-64 p-8">
          <div className="mb-6 flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold">📱 SMS Campaigns</h1>
              <p className="text-sm text-slate-500">
                Send bulk texts to your leads. Personalize with{" "}
                <code className="text-slate-400">{"{{owner_name}}"}</code>,{" "}
                <code className="text-slate-400">{"{{address}}"}</code>,{" "}
                <code className="text-slate-400">{"{{city}}"}</code>.
              </p>
            </div>
            <button
              onClick={() => {
                setModalOpen(true);
                setError("");
                setConfirmArmed(false);
              }}
              className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500"
            >
              + New SMS campaign
            </button>
          </div>

          {smsSetup === false && (
            <div className="mb-6 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
              SMS isn't connected yet. Open{" "}
              <a href="/settings" className="underline font-semibold">
                Settings → SMS
              </a>{" "}
              and connect your Twilio account first. US carriers also require{" "}
              <span className="font-semibold">A2P 10DLC registration</span>{" "}
              before you can send marketing texts — register your number in the
              Twilio Console.
            </div>
          )}

          {/* Campaign list */}
          <div className="space-y-3">
            {campaigns.length === 0 && (
              <p className="rounded-xl border border-slate-800 bg-slate-900 p-6 text-sm text-slate-500">
                No SMS campaigns yet. Click "New SMS campaign" to send your first batch.
              </p>
            )}
            {campaigns.map((c) => (
              <div
                key={c.id}
                className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900 p-4"
              >
                <div>
                  <p className="font-medium">{c.name}</p>
                  <p className="text-xs text-slate-500">
                    {new Date(c.created_at).toLocaleString()} · {c.total_recipients} recipients
                  </p>
                </div>
                <div className="flex items-center gap-4 text-sm">
                  <span className="text-slate-400">
                    <span className="text-emerald-400 font-semibold">{c.sent_count}</span> sent
                  </span>
                  <span className="text-slate-400">
                    <span className="text-sky-400 font-semibold">{c.delivered_count}</span> delivered
                  </span>
                  {c.failed_count > 0 && (
                    <span className="text-slate-400">
                      <span className="text-red-400 font-semibold">{c.failed_count}</span> failed
                    </span>
                  )}
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_STYLES[c.status] ?? "bg-slate-700/40 text-slate-300"}`}
                  >
                    {c.status}
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Compose modal */}
          {modalOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
              <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 p-6">
                <h2 className="mb-4 text-lg font-semibold">New SMS campaign</h2>

                <label className="text-xs text-slate-500">Campaign name</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Youngstown follow-up"
                  className="mb-4 mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                />

                <label className="text-xs text-slate-500">Recipients ({selected.size} selected)</label>
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search leads…"
                  className="mb-2 mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                />
                <div className="mb-4 max-h-48 overflow-y-auto rounded-lg border border-slate-700">
                  <button
                    onClick={toggleAll}
                    className="w-full px-4 py-2 text-left text-xs font-semibold text-emerald-400 hover:bg-slate-800"
                  >
                    {selected.size === filtered.length ? "Deselect all" : "Select all"} ({filtered.length})
                  </button>
                  {filtered.map((l) => (
                    <label
                      key={l.id}
                      className="flex cursor-pointer items-center gap-3 px-4 py-2 text-sm hover:bg-slate-800"
                    >
                      <input
                        type="checkbox"
                        checked={selected.has(l.id)}
                        onChange={() => toggle(l.id)}
                        className="h-4 w-4 accent-emerald-500"
                      />
                      <span className="flex-1">
                        <span className="font-medium">{l.ownerName || "Unknown"}</span>
                        <span className="text-slate-500"> · {l.phone}</span>
                      </span>
                      <span className="text-xs text-slate-500">{l.address}</span>
                    </label>
                  ))}
                  {filtered.length === 0 && (
                    <p className="px-4 py-3 text-xs text-slate-500">
                      No leads with valid mobile numbers. Add phone numbers to your leads first.
                    </p>
                  )}
                </div>

                <label className="text-xs text-slate-500">Message</label>
                <textarea
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  rows={4}
                  placeholder={"Hi {{owner_name}}, interested in selling your property at {{address}}? I buy houses cash in {{city}}. — Darren"}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                />
                <div className="mt-1 flex justify-between text-xs text-slate-500">
                  <span>
                    "{OPT_OUT_SUFFIX}" is added automatically to every message.
                  </span>
                  <span className={charCount > 320 ? "text-red-400 font-semibold" : ""}>
                    {charCount} chars · {segments} segment{segments === 1 ? "" : "s"}
                  </span>
                </div>

                <button
                  onClick={() => setShowPreview(!showPreview)}
                  className="mt-3 text-xs font-semibold text-sky-400 hover:text-sky-300"
                >
                  {showPreview ? "Hide preview" : "Show preview"}
                </button>
                {showPreview && (
                  <div className="mt-2 rounded-lg border border-slate-700 bg-slate-800 p-4">
                    <p className="mb-1 text-xs text-slate-500">
                      Preview for {previewLead?.ownerName || "first lead"}:
                    </p>
                    <div className="inline-block max-w-full rounded-2xl rounded-bl-sm bg-emerald-700 px-4 py-2.5 text-sm text-white">
                      {previewText || <span className="text-slate-300">Type a message to preview…</span>}
                    </div>
                  </div>
                )}

                {error && <p className="mt-3 text-sm text-red-400">{error}</p>}

                <div className="mt-5 flex gap-3">
                  <button
                    onClick={() => {
                      setModalOpen(false);
                      setConfirmArmed(false);
                      setError("");
                    }}
                    className="rounded-lg border border-slate-700 px-5 py-2.5 text-sm text-slate-300 hover:bg-slate-800"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={send}
                    disabled={sending}
                    className={`flex-1 rounded-lg py-2.5 text-sm font-semibold text-white disabled:opacity-50 ${
                      confirmArmed
                        ? "bg-amber-600 hover:bg-amber-500"
                        : "bg-emerald-600 hover:bg-emerald-500"
                    }`}
                  >
                    {sending
                      ? "Sending…"
                      : confirmArmed
                        ? `Tap again to send to ${selected.size} recipient${selected.size === 1 ? "" : "s"}`
                        : `Send to ${selected.size} recipient${selected.size === 1 ? "" : "s"}`}
                  </button>
                </div>
                <p className="mt-3 text-xs text-slate-500">
                  Sends from your Twilio number, billed to your Twilio account (~1 msg/sec).
                  Recipients who reply STOP are automatically opted out of future campaigns.
                </p>
              </div>
            </div>
          )}
        </main>
      </div>
    </SubscriptionGate>
  );
}
