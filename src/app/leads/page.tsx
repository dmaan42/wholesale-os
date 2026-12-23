"use client";

import { useEffect, useState } from "react";
import Sidebar from "@/components/Sidebar";
import SubscriptionGate from "@/components/SubscriptionGate";
import LeadModal from "@/components/LeadModal";
import { Lead, PIPELINE_STAGES } from "@/lib/types";
import { DISTRESS_SIGNALS, signalLabel } from "@/lib/distress-signals";
import { getLeads, addLead, updateLead, deleteLead } from "@/lib/db";
import { useAuth } from "@/lib/auth";
import { formatCurrency } from "@/lib/utils";
import { useRouter } from "next/navigation";


export default function LeadsPage() {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [search, setSearch] = useState("");
  const [signalFilter, setSignalFilter] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<"recent" | "stack" | "score">("recent");
  const [selected, setSelected] = useState<Lead | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();

  const refresh = async () => {
    try {
      setLeads(await getLeads());
    } catch (e: any) {
      setPageError(e.message || "Failed to load leads");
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
  }, [user, authLoading, router]);

  const filtered = leads
    .filter(
      (l) =>
        l.address.toLowerCase().includes(search.toLowerCase()) ||
        l.ownerName.toLowerCase().includes(search.toLowerCase()) ||
        l.city.toLowerCase().includes(search.toLowerCase())
    )
    .filter(
      (l) => !signalFilter || (l.distressSignals ?? []).includes(signalFilter)
    )
    .sort((a, b) => {
      if (sortMode === "stack")
        return (b.signalCount ?? 0) - (a.signalCount ?? 0);
      if (sortMode === "score")
        return (b.distressScore ?? -1) - (a.distressScore ?? -1);
      return 0; // "recent" keeps the server order (newest activity first)
    });

  const handleAdd = async () => {
    setPageError("");
    let newLead: Lead;
    try {
      newLead = await addLead({
        address: "",
        city: "",
        state: "",
        zip: "",
        ownerName: "",
        phone: "",
        email: "",
        motivation: "",
        status: "new",
        source: "Manual",
        arv: 0,
        repairEstimate: 0,
        offerPrice: 0,
        notes: "",
        distressSignals: [],
        distressScore: null,
        distressScoreVerified: false,
        followUpBucket: null,
        followUpStoppedReason: null,
      });
    } catch (e: any) {
      // Previously an unhandled rejection: the button looked dead and
      // no lead (or error) ever appeared.
      setPageError(e.message || "Failed to add lead");
      return;
    }
    await refresh();
    setSelected(newLead);
    setModalOpen(true);
    setShowAdd(false);
  };

  return (
    <SubscriptionGate>
    <div className="min-h-screen bg-slate-950">
      <Sidebar />
      <main className="ml-64 min-h-screen p-6">
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-white">Leads</h1>
            <p className="text-sm text-slate-400">{leads.length} total leads</p>
          </div>
          <div className="flex gap-3">
            <div className="relative">
              🔍
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search address, name, city..."
                className="rounded-lg border border-slate-700 bg-slate-900 py-2 pl-9 pr-4 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <button
              onClick={handleAdd}
              className="flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500"
            >
              ➕
              Add Lead
            </button>
          </div>
        </div>

        {pageError && (
          <p className="mb-4 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-400">
            {pageError}
          </p>
        )}

        {/* List builder: filter by distress signal, sort by stack */}
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <button
            onClick={() => setSignalFilter(null)}
            className={`rounded-full border px-3 py-1.5 text-xs font-medium ${
              signalFilter === null
                ? "border-emerald-500 bg-emerald-500/20 text-emerald-300"
                : "border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200"
            }`}
          >
            All signals
          </button>
          {DISTRESS_SIGNALS.map((s) => (
            <button
              key={s.id}
              onClick={() =>
                setSignalFilter(signalFilter === s.id ? null : s.id)
              }
              className={`rounded-full border px-3 py-1.5 text-xs font-medium ${
                signalFilter === s.id
                  ? "border-emerald-500 bg-emerald-500/20 text-emerald-300"
                  : "border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200"
              }`}
            >
              {s.label}
            </button>
          ))}
          <select
            value={sortMode}
            onChange={(e) =>
              setSortMode(e.target.value as "recent" | "stack" | "score")
            }
            className="ml-auto rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
          >
            <option value="recent">Sort: Recent activity</option>
            <option value="stack">Sort: Most signals stacked</option>
            <option value="score">Sort: Highest distress score</option>
          </select>
        </div>

        {loading ? (
          <p className="py-12 text-center text-slate-500">Loading leads…</p>
        ) : (
        <div className="overflow-hidden rounded-xl border border-slate-800">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-900 text-slate-400">
              <tr>
                <th className="px-4 py-3 font-medium">Property</th>
                <th className="px-4 py-3 font-medium">Owner</th>
                <th className="px-4 py-3 font-medium">Signals</th>
                <th className="px-4 py-3 font-medium">Distress</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Offer</th>
                <th className="px-4 py-3 font-medium">Source</th>
                <th className="px-4 py-3 font-medium">ARV</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {filtered.map((lead) => {
                const stage = PIPELINE_STAGES.find((s) => s.id === lead.status);
                return (
                  <tr
                    key={lead.id}
                    onClick={() => {
                      setSelected(lead);
                      setModalOpen(true);
                    }}
                    className="cursor-pointer bg-slate-950 hover:bg-slate-900"
                  >
                    <td className="px-4 py-3">
                      <div className="font-medium text-white">{lead.address || "—"}</div>
                      <div className="text-xs text-slate-500">
                        {lead.city}, {lead.state}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-slate-200">{lead.ownerName || "—"}</div>
                      <div className="text-xs text-slate-500">{lead.phone}</div>
                    </td>
                    <td className="px-4 py-3">
                      {(lead.signalCount ?? 0) > 0 ? (
                        <div>
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${
                              (lead.signalCount ?? 0) >= 2
                                ? "bg-red-500/15 text-red-300"
                                : "bg-amber-500/15 text-amber-300"
                            }`}
                          >
                            {(lead.signalCount ?? 0) >= 2 ? "🔥 " : ""}
                            {lead.signalCount} signal
                            {lead.signalCount === 1 ? "" : "s"}
                          </span>
                          <div className="mt-1 max-w-[180px] truncate text-xs text-slate-500">
                            {(lead.distressSignals ?? [])
                              .map(signalLabel)
                              .join(", ")}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-600">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {lead.distressScore != null ? (
                        <span className="text-slate-200">
                          {lead.distressScore}
                          {lead.distressScoreVerified ? (
                            <span className="ml-1 text-emerald-400" title="Verified against the property">
                              ✓
                            </span>
                          ) : (
                            <span className="ml-1 text-slate-500" title="Not yet verified">
                              ?
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="text-slate-600">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-800 px-2.5 py-1 text-xs">
                        <span className={`h-1.5 w-1.5 rounded-full ${stage?.color || "bg-gray-400"}`} />
                        {stage?.label || lead.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-200">
                      {lead.offerPrice > 0 ? formatCurrency(lead.offerPrice) : "—"}
                    </td>
                    <td className="px-4 py-3 text-slate-400">{lead.source}</td>
                    <td className="px-4 py-3 text-slate-200">
                      {lead.arv > 0 ? formatCurrency(lead.arv) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {filtered.length === 0 && (
            <p className="py-12 text-center text-slate-500">No leads found</p>
          )}
        </div>
        )}
      </main>

      <LeadModal
        lead={selected}
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onSave={async (updated) => {
          await updateLead(updated.id, updated);
          await refresh();
        }}
        onDelete={async (id) => {
          await deleteLead(id);
          await refresh();
        }}
      />
    </div>
    </SubscriptionGate>
  );
}
