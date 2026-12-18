"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Sidebar from "@/components/Sidebar";
import SubscriptionGate from "@/components/SubscriptionGate";
import { useAuth } from "@/lib/auth";
import { getLeads, getProfile, lobConnected } from "@/lib/db";
import type { Lead } from "@/lib/types";
import { MAIL_TEMPLATES } from "@/lib/mail-templates";
import { POSTCARD_COST_CENTS, LETTER_COST_CENTS } from "@/lib/lob";

interface MailCampaign {
  id: string;
  name: string;
  type: string;
  status: string;
  total_pieces: number;
  sent_count: number;
  failed_count: number;
  estimated_cost_cents: number;
  test_mode: boolean;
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

function fmtCost(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export default function MailPage() {
  const router = useRouter();
  const { user, session, loading: authLoading } = useAuth();
  const [campaigns, setCampaigns] = useState<MailCampaign[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [mailSetup, setMailSetup] = useState<boolean | null>(null);

  // Compose state
  const [name, setName] = useState("");
  const [type, setType] = useState<"postcard" | "letter">("postcard");
  const [templateId, setTemplateId] = useState(MAIL_TEMPLATES[0].id);
  const [frontHtml, setFrontHtml] = useState(MAIL_TEMPLATES[0].frontHtml ?? "");
  const [backHtml, setBackHtml] = useState(MAIL_TEMPLATES[0].backHtml ?? "");
  const [letterHtml, setLetterHtml] = useState(
    MAIL_TEMPLATES.find((t) => t.type === "letter")?.letterHtml ?? ""
  );
  const [fromName, setFromName] = useState("");
  const [fromLine1, setFromLine1] = useState("");
  const [fromCity, setFromCity] = useState("");
  const [fromState, setFromState] = useState("");
  const [fromZip, setFromZip] = useState("");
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
      setMailSetup(lobConnected(p));
      const res = await fetch("/api/direct-mail", {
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

  // Only leads with a complete property address can receive mail.
  const mailableLeads = useMemo(
    () =>
      leads.filter(
        (l) => l.address?.trim() && l.city?.trim() && l.state?.trim() && l.zip?.trim()
      ),
    [leads]
  );
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return mailableLeads;
    return mailableLeads.filter((l) =>
      `${l.ownerName} ${l.address} ${l.city}`.toLowerCase().includes(q)
    );
  }, [mailableLeads, query]);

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

  const applyTemplate = (id: string) => {
    setTemplateId(id);
    const t = MAIL_TEMPLATES.find((x) => x.id === id);
    if (!t) return;
    setType(t.type);
    if (t.frontHtml) setFrontHtml(t.frontHtml);
    if (t.backHtml) setBackHtml(t.backHtml);
    if (t.letterHtml) setLetterHtml(t.letterHtml);
  };

  const costPerPiece = type === "postcard" ? POSTCARD_COST_CENTS : LETTER_COST_CENTS;
  const estimatedTotal = selected.size * costPerPiece;

  // Preview uses the first selected lead (or the first match).
  const previewLead: Lead | undefined = useMemo(() => {
    const firstId = [...selected][0];
    return leads.find((l) => l.id === firstId) ?? filtered[0];
  }, [selected, leads, filtered]);

  const previewHtml = useMemo(() => {
    const v = {
      owner_name: previewLead?.ownerName ?? "[name]",
      address: previewLead?.address ?? "[address]",
      city: previewLead?.city ?? "[city]",
    };
    const apply = (t: string) =>
      t
        .replace(/\{\{\s*owner_name\s*\}\}/gi, v.owner_name)
        .replace(/\{\{\s*address\s*\}\}/gi, v.address)
        .replace(/\{\{\s*city\s*\}\}/gi, v.city);
    return {
      front: apply(frontHtml),
      back: apply(backHtml),
      letter: apply(letterHtml),
    };
  }, [frontHtml, backHtml, letterHtml, previewLead]);

  const send = async () => {
    setError("");
    if (selected.size === 0) {
      setError("Select at least one lead.");
      setConfirmArmed(false);
      return;
    }
    if (type === "postcard" && (!frontHtml.trim() || !backHtml.trim())) {
      setError("Design both sides of the postcard first.");
      setConfirmArmed(false);
      return;
    }
    if (type === "letter" && !letterHtml.trim()) {
      setError("Write your letter first.");
      setConfirmArmed(false);
      return;
    }
    if (!fromName.trim() || !fromLine1.trim() || !fromCity.trim() || !fromState.trim() || !fromZip.trim()) {
      setError("Add your complete return address (name + street + city + state + ZIP).");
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
      const res = await fetch("/api/direct-mail", {
        method: "POST",
        headers: authHeaders(session),
        body: JSON.stringify({
          name: name || "Untitled mail campaign",
          type,
          leadIds: [...selected],
          frontHtml: frontHtml.trim(),
          backHtml: backHtml.trim(),
          letterHtml: letterHtml.trim(),
          fromName: fromName.trim(),
          fromAddress: {
            address_line1: fromLine1.trim(),
            address_city: fromCity.trim(),
            address_state: fromState.trim(),
            address_zip: fromZip.trim(),
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Send failed");
      if (data.testMode) {
        alert(
          "Test mode: Lob validated the pieces but nothing was printed or mailed (and you weren't charged). Connect a live Lob key in Settings → Direct Mail to send real mail."
        );
      }
      setModalOpen(false);
      setName("");
      setSelected(new Set());
      setQuery("");
      setShowPreview(false);
      setFromName("");
      setFromLine1("");
      setFromCity("");
      setFromState("");
      setFromZip("");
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
              <h1 className="text-2xl font-bold">📬 Direct Mail</h1>
              <p className="text-sm text-slate-500">
                Send postcards and letters to property owners. Personalize with{" "}
                <code className="text-slate-300">{"{{owner_name}}"}</code>,{" "}
                <code className="text-slate-300">{"{{address}}"}</code>,{" "}
                <code className="text-slate-300">{"{{city}}"}</code>.
              </p>
            </div>
            <button
              onClick={() => setModalOpen(true)}
              className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500"
            >
              + New mail campaign
            </button>
          </div>

          {mailSetup === false && (
            <div className="mb-6 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
              Direct mail isn&apos;t connected yet.{" "}
              <a href="/settings" className="font-semibold underline">
                Connect Lob in Settings → Direct Mail
              </a>{" "}
              to send postcards and letters.
            </div>
          )}

          {campaigns.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-12 text-center">
              <p className="text-lg text-slate-400">No mail campaigns yet.</p>
              <p className="mt-1 text-sm text-slate-500">
                Click &ldquo;New mail campaign&rdquo; to send your first postcards.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {campaigns.map((c) => (
                <div
                  key={c.id}
                  className="rounded-xl border border-slate-800 bg-slate-900 p-5"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-semibold">
                        {c.name}{" "}
                        <span className="text-xs font-normal text-slate-500">
                          ({c.type})
                        </span>
                      </p>
                      <p className="text-sm text-slate-500">
                        {new Date(c.created_at).toLocaleDateString()}
                        {c.test_mode && (
                          <span className="ml-2 rounded-full bg-slate-700 px-2 py-0.5 text-xs text-slate-300">
                            test mode
                          </span>
                        )}
                      </p>
                    </div>
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${STATUS_STYLES[c.status] ?? STATUS_STYLES.completed}`}
                    >
                      {c.status}
                    </span>
                  </div>
                  <div className="mt-3 flex gap-6 text-sm">
                    <span className="text-slate-400">
                      Pieces:{" "}
                      <span className="font-semibold text-white">
                        {c.total_pieces}
                      </span>
                    </span>
                    <span className="text-slate-400">
                      Sent:{" "}
                      <span className="font-semibold text-emerald-400">
                        {c.sent_count}
                      </span>
                    </span>
                    {c.failed_count > 0 && (
                      <span className="text-slate-400">
                        Failed:{" "}
                        <span className="font-semibold text-red-400">
                          {c.failed_count}
                        </span>
                      </span>
                    )}
                    <span className="text-slate-400">
                      Est. cost:{" "}
                      <span className="font-semibold text-white">
                        {fmtCost(c.estimated_cost_cents)}
                      </span>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {modalOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
              <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 p-6">
                <h2 className="mb-4 text-lg font-bold">New mail campaign</h2>

                <label className="text-xs text-slate-500">Campaign name</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Youngstown postcards — Oct 2026"
                  className="mb-4 mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                />

                <div className="mb-4 grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-slate-500">Type</label>
                    <div className="mt-1 flex gap-2">
                      {(["postcard", "letter"] as const).map((t) => (
                        <button
                          key={t}
                          onClick={() => setType(t)}
                          className={`flex-1 rounded-lg border px-4 py-2.5 text-sm font-semibold capitalize ${
                            type === t
                              ? "border-emerald-500 bg-emerald-500/15 text-emerald-300"
                              : "border-slate-700 bg-slate-800 text-slate-400 hover:bg-slate-700"
                          }`}
                        >
                          {t === "postcard" ? "📮 Postcard" : "✉️ Letter"}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="text-xs text-slate-500">
                      Start from a template
                    </label>
                    <select
                      value={templateId}
                      onChange={(e) => applyTemplate(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                    >
                      {MAIL_TEMPLATES.filter((t) => t.type === type).map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <label className="text-xs text-slate-500">
                  Recipients ({mailableLeads.length} leads have complete addresses)
                </label>
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search leads…"
                  className="mb-2 mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                />
                <div className="mb-4 max-h-40 overflow-y-auto rounded-lg border border-slate-700">
                  <button
                    onClick={toggleAll}
                    className="w-full border-b border-slate-700 px-4 py-2 text-left text-xs font-semibold text-emerald-400 hover:bg-slate-800"
                  >
                    {selected.size === filtered.length && filtered.length > 0
                      ? "Deselect all"
                      : `Select all (${filtered.length})`}
                  </button>
                  {filtered.map((l) => (
                    <label
                      key={l.id}
                      className="flex cursor-pointer items-center gap-3 border-b border-slate-800 px-4 py-2 text-sm hover:bg-slate-800/50"
                    >
                      <input
                        type="checkbox"
                        checked={selected.has(l.id)}
                        onChange={() => toggle(l.id)}
                        className="h-4 w-4 accent-emerald-500"
                      />
                      <div className="min-w-0">
                        <p className="truncate font-medium">
                          {l.ownerName || "Unknown"}
                        </p>
                        <p className="truncate text-xs text-slate-500">
                          {l.address}, {l.city}, {l.state} {l.zip}
                        </p>
                      </div>
                    </label>
                  ))}
                  {filtered.length === 0 && (
                    <p className="px-4 py-6 text-center text-sm text-slate-500">
                      No leads with complete addresses. Add addresses to your leads first.
                    </p>
                  )}
                </div>

                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs text-slate-500">
                    {type === "postcard" ? "Postcard design (HTML)" : "Letter (HTML)"}
                  </label>
                  <button
                    onClick={() => setShowPreview(!showPreview)}
                    className="text-xs font-semibold text-emerald-400 hover:underline"
                  >
                    {showPreview ? "Hide preview" : "Show preview"}
                  </button>
                </div>
                {type === "postcard" ? (
                  <div className="mb-4 grid grid-cols-2 gap-3">
                    <div>
                      <p className="mb-1 text-xs text-slate-500">Front</p>
                      <textarea
                        value={frontHtml}
                        onChange={(e) => setFrontHtml(e.target.value)}
                        rows={10}
                        className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <p className="mb-1 text-xs text-slate-500">Back</p>
                      <textarea
                        value={backHtml}
                        onChange={(e) => setBackHtml(e.target.value)}
                        rows={10}
                        className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 font-mono text-xs"
                      />
                    </div>
                  </div>
                ) : (
                  <textarea
                    value={letterHtml}
                    onChange={(e) => setLetterHtml(e.target.value)}
                    rows={12}
                    className="mb-4 w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 font-mono text-xs"
                  />
                )}
                <p className="mb-4 mt-1 text-xs text-slate-500">
                  Use {"{{owner_name}}"}, {"{{address}}"}, {"{{city}}"} to
                  personalize each piece.
                </p>

                {showPreview && (
                  <div className="mb-4 rounded-lg border border-slate-700 bg-slate-950 p-4">
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Preview{previewLead ? ` — ${previewLead.ownerName || previewLead.address}` : ""}
                    </p>
                    {type === "postcard" ? (
                      <div className="space-y-3">
                        <div className="overflow-hidden rounded border border-slate-700">
                          <div dangerouslySetInnerHTML={{ __html: previewHtml.front }} />
                        </div>
                        <div className="overflow-hidden rounded border border-slate-700">
                          <div dangerouslySetInnerHTML={{ __html: previewHtml.back }} />
                        </div>
                      </div>
                    ) : (
                      <div
                        className="rounded bg-white p-4 text-slate-900"
                        dangerouslySetInnerHTML={{ __html: previewHtml.letter }}
                      />
                    )}
                  </div>
                )}

                <div className="mb-4 rounded-lg border border-slate-700 bg-slate-800/50 p-4">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Return address
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    <input
                      value={fromName}
                      onChange={(e) => setFromName(e.target.value)}
                      placeholder="Your name"
                      className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                    />
                    <input
                      value={fromLine1}
                      onChange={(e) => setFromLine1(e.target.value)}
                      placeholder="Street address"
                      className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                    />
                    <input
                      value={fromCity}
                      onChange={(e) => setFromCity(e.target.value)}
                      placeholder="City"
                      className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                    />
                    <div className="flex gap-3">
                      <input
                        value={fromState}
                        onChange={(e) => setFromState(e.target.value)}
                        placeholder="State"
                        className="w-1/2 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                      />
                      <input
                        value={fromZip}
                        onChange={(e) => setFromZip(e.target.value)}
                        placeholder="ZIP"
                        className="w-1/2 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                      />
                    </div>
                  </div>
                </div>

                <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm">
                  <p className="text-amber-200">
                    Estimated cost:{" "}
                    <span className="font-bold">
                      {fmtCost(estimatedTotal)}
                    </span>{" "}
                    <span className="text-amber-200/70">
                      ({selected.size} × {fmtCost(costPerPiece)} per {type})
                    </span>
                  </p>
                  <p className="mt-1 text-xs text-amber-200/70">
                    Billed to your Lob account. Prices shown are Lob&apos;s Developer tier.
                  </p>
                </div>

                {error && (
                  <p className="mb-3 rounded-lg bg-red-500/10 px-4 py-2 text-sm text-red-300">
                    {error}
                  </p>
                )}

                <div className="flex gap-3">
                  <button
                    onClick={() => {
                      setModalOpen(false);
                      setError("");
                      setConfirmArmed(false);
                    }}
                    className="flex-1 rounded-lg border border-slate-700 py-2.5 text-sm text-slate-300 hover:bg-slate-800"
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
                        ? `Click again to mail ${selected.size} ${type}${selected.size === 1 ? "" : "s"} (${fmtCost(estimatedTotal)})`
                        : `Mail ${selected.size} ${type}${selected.size === 1 ? "" : "s"} (${fmtCost(estimatedTotal)})`}
                  </button>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
    </SubscriptionGate>
  );
}
