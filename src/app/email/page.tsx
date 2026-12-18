"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Sidebar from "@/components/Sidebar";
import SubscriptionGate from "@/components/SubscriptionGate";
import { useAuth } from "@/lib/auth";
import { getLeads, getProfile, resendConnected } from "@/lib/db";
import type { Lead } from "@/lib/types";

interface EmailCampaign {
  id: string;
  name: string;
  subject: string;
  status: string;
  total_recipients: number;
  sent_count: number;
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

export default function EmailPage() {
  const router = useRouter();
  const { user, session, loading: authLoading } = useAuth();
  const [campaigns, setCampaigns] = useState<EmailCampaign[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [emailSetup, setEmailSetup] = useState<boolean | null>(null);

  // Compose state
  const [name, setName] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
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
      setEmailSetup(resendConnected(p));
      const res = await fetch("/api/email-campaigns", {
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

  // Only leads with an email address can receive campaigns.
  const emailableLeads = useMemo(
    () => leads.filter((l) => (l.email || "").includes("@")),
    [leads]
  );
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return emailableLeads;
    return emailableLeads.filter((l) =>
      `${l.ownerName} ${l.email} ${l.address} ${l.city}`.toLowerCase().includes(q)
    );
  }, [emailableLeads, query]);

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
    return (
      leads.find((l) => l.id === firstId) ?? filtered[0]
    );
  }, [selected, leads, filtered]);

  const previewHtml = useMemo(() => {
    const v = {
      owner_name: previewLead?.ownerName ?? "",
      address: previewLead?.address ?? "",
      city: previewLead?.city ?? "",
    };
    const apply = (t: string) =>
      t
        .replace(/\{\{\s*owner_name\s*\}\}/gi, v.owner_name || "[name]")
        .replace(/\{\{\s*address\s*\}\}/gi, v.address || "[address]")
        .replace(/\{\{\s*city\s*\}\}/gi, v.city || "[city]");
    return { subject: apply(subject), body: apply(body).replace(/\n/g, "<br>") };
  }, [subject, body, previewLead]);

  const send = async () => {
    setError("");
    if (selected.size === 0) {
      setError("Select at least one lead.");
      setConfirmArmed(false);
      return;
    }
    if (!subject.trim()) {
      setError("Add a subject line.");
      setConfirmArmed(false);
      return;
    }
    if (!body.trim()) {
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
      const res = await fetch("/api/email-campaigns", {
        method: "POST",
        headers: authHeaders(session),
        body: JSON.stringify({
          name: name || "Untitled email campaign",
          subject: subject.trim(),
          bodyHtml: body.trim(),
          leadIds: [...selected],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Send failed");
      setModalOpen(false);
      setName("");
      setSubject("");
      setBody("");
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
              <h1 className="text-2xl font-bold">📧 Email Campaigns</h1>
              <p className="text-sm text-slate-500">
                Send bulk emails to your leads. Personalize with{" "}
                <code className="text-slate-300">{"{{owner_name}}"}</code>,{" "}
                <code className="text-slate-300">{"{{address}}"}</code>,{" "}
                <code className="text-slate-300">{"{{city}}"}</code>.
              </p>
            </div>
            <button
              onClick={() => setModalOpen(true)}
              className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500"
            >
              + New email campaign
            </button>
          </div>

          {emailSetup === false && (
            <div className="mb-6 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
              Email isn&apos;t connected yet.{" "}
              <a href="/settings" className="font-semibold underline">
                Connect Resend in Settings → Email
              </a>{" "}
              to send campaigns.
            </div>
          )}

          {campaigns.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-12 text-center">
              <p className="text-lg text-slate-400">No email campaigns yet.</p>
              <p className="mt-1 text-sm text-slate-500">
                Click &ldquo;New email campaign&rdquo; to send your first blast.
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
                      <p className="font-semibold">{c.name}</p>
                      <p className="text-sm text-slate-500">
                        {c.subject} ·{" "}
                        {new Date(c.created_at).toLocaleDateString()}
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
                      Recipients:{" "}
                      <span className="font-semibold text-white">
                        {c.total_recipients}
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
                  </div>
                </div>
              ))}
            </div>
          )}

          {modalOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
              <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 p-6">
                <h2 className="mb-4 text-lg font-bold">New email campaign</h2>

                <label className="text-xs text-slate-500">Campaign name</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Youngstown sellers — Oct 2026"
                  className="mb-4 mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                />

                <label className="text-xs text-slate-500">
                  Recipients ({emailableLeads.length} leads have emails)
                </label>
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search leads…"
                  className="mb-2 mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                />
                <div className="mb-4 max-h-48 overflow-y-auto rounded-lg border border-slate-700">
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
                          {l.email} · {l.address}, {l.city}
                        </p>
                      </div>
                    </label>
                  ))}
                  {filtered.length === 0 && (
                    <p className="px-4 py-6 text-center text-sm text-slate-500">
                      No leads with email addresses. Add emails to your leads
                      first.
                    </p>
                  )}
                </div>

                <label className="text-xs text-slate-500">Subject line</label>
                <input
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Quick question about your property"
                  className="mb-4 mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                />

                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs text-slate-500">Message</label>
                  <button
                    onClick={() => setShowPreview(!showPreview)}
                    className="text-xs font-semibold text-emerald-400 hover:underline"
                  >
                    {showPreview ? "Hide preview" : "Show preview"}
                  </button>
                </div>
                <textarea
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  rows={8}
                  placeholder={"Hi {{owner_name}},\n\nI noticed your property at {{address}} in {{city}}…"}
                  className="w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                />
                <p className="mb-4 mt-1 text-xs text-slate-500">
                  Use {"{{owner_name}}"}, {"{{address}}"}, {"{{city}}"} to
                  personalize each email. Your business address and an
                  unsubscribe link are added automatically.
                </p>

                {showPreview && (
                  <div className="mb-4 rounded-lg border border-slate-700 bg-slate-950 p-4">
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Preview{previewLead ? ` — ${previewLead.ownerName || previewLead.email}` : ""}
                    </p>
                    <p className="mb-2 text-sm font-semibold">{previewHtml.subject || "(no subject)"}</p>
                    <div
                      className="text-sm text-slate-300"
                      dangerouslySetInnerHTML={{
                        __html: previewHtml.body || "(empty message)",
                      }}
                    />
                  </div>
                )}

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
                        ? `Click again to send to ${selected.size} recipient${selected.size === 1 ? "" : "s"}`
                        : `Send to ${selected.size} recipient${selected.size === 1 ? "" : "s"}`}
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
