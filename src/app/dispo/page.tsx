"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Sidebar from "@/components/Sidebar";
import SubscriptionGate from "@/components/SubscriptionGate";
import { useAuth } from "@/lib/auth";
import type { Lead, Buyer } from "@/lib/types";
import { getLeads, getBuyers } from "@/lib/db";
import { matchBuyersForDeal, type BuyerMatch } from "@/lib/dispo";
import { formatCurrency } from "@/lib/utils";

const PROPERTY_TYPES = [
  "Single Family Residential",
  "Multi-Family",
  "Condo",
  "Vacant Land",
];

type Gate = "checking" | "on" | "off";

export default function DispoPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const [gate, setGate] = useState<Gate>("checking");
  const [leads, setLeads] = useState<Lead[]>([]);
  const [buyers, setBuyers] = useState<Buyer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [leadId, setLeadId] = useState("");
  const [zip, setZip] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [price, setPrice] = useState("");
  const [arv, setArv] = useState("");
  const [propertyType, setPropertyType] = useState("");

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (!user) return;
    fetch("/api/features")
      .then((r) => r.json())
      .then(async (d) => {
        if (!d?.features?.dispo) {
          setGate("off");
          setLoading(false);
          return;
        }
        setGate("on");
        try {
          const [ls, bs] = await Promise.all([getLeads(), getBuyers()]);
          setLeads(ls);
          setBuyers(bs);
        } catch (e: any) {
          setError(e.message || "Failed to load buyers");
        } finally {
          setLoading(false);
        }
      })
      .catch(() => {
        setGate("off");
        setLoading(false);
      });
  }, [user, authLoading, router]);

  const pickLead = (id: string) => {
    setLeadId(id);
    const lead = leads.find((l) => l.id === id);
    if (!lead) return;
    setZip(lead.zip);
    setCity(lead.city);
    setState(lead.state);
    setPrice(lead.offerPrice > 0 ? String(lead.offerPrice) : "");
    setArv(lead.arv > 0 ? String(lead.arv) : "");
  };

  const matches: BuyerMatch[] = useMemo(() => {
    if (gate !== "on") return [];
    return matchBuyersForDeal(buyers, {
      zip,
      city,
      state,
      price: Number(price) || 0,
      arv: Number(arv) || 0,
      propertyType,
    });
  }, [gate, buyers, zip, city, state, price, arv, propertyType]);

  const inputCls =
    "w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2.5 text-white placeholder:text-slate-500";

  return (
    <SubscriptionGate>
      <div className="min-h-screen bg-slate-950 text-white">
        <Sidebar />
        <main className="ml-64 p-8">
          <div className="mb-8">
            <h1 className="text-2xl font-bold">🤝 Dispo Board</h1>
            <p className="mt-1 text-sm text-slate-400">
              Pick a deal and see which of your buyers fit it best, ranked,
              with the reasons shown. Research only — nobody gets contacted
              from here. You make the calls.
            </p>
          </div>

          {gate === "off" ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-900 p-10 text-center text-slate-400">
              This tool isn&apos;t turned on yet.
            </div>
          ) : loading ? (
            <p className="py-12 text-center text-slate-500">Loading…</p>
          ) : (
            <>
              {error && (
                <div className="mb-4 rounded-lg border border-red-600/40 bg-red-500/10 p-4 text-sm text-red-300">
                  {error}
                </div>
              )}

              <div className="mb-8 rounded-2xl border border-slate-800 bg-slate-900 p-6">
                <h2 className="mb-4 text-sm font-semibold uppercase tracking-widest text-slate-400">
                  The deal
                </h2>
                <div className="mb-4">
                  <label className="mb-1 block text-sm text-slate-400">
                    Start from one of your leads (optional)
                  </label>
                  <select
                    value={leadId}
                    onChange={(e) => pickLead(e.target.value)}
                    className={inputCls}
                  >
                    <option value="">— Type the deal in below —</option>
                    {leads.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.address}, {l.city}, {l.state} {l.zip} ({l.status})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-sm text-slate-400">ZIP</label>
                    <input value={zip} onChange={(e) => setZip(e.target.value)} placeholder="38118" className={inputCls} />
                  </div>
                  <div>
                    <label className="mb-1 block text-sm text-slate-400">City</label>
                    <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Memphis" className={inputCls} />
                  </div>
                  <div>
                    <label className="mb-1 block text-sm text-slate-400">State</label>
                    <input value={state} onChange={(e) => setState(e.target.value)} placeholder="TN" maxLength={2} className={inputCls} />
                  </div>
                  <div>
                    <label className="mb-1 block text-sm text-slate-400">
                      Contract / asking price $
                    </label>
                    <input value={price} onChange={(e) => setPrice(e.target.value)} placeholder="85,000" inputMode="numeric" className={inputCls} />
                  </div>
                  <div>
                    <label className="mb-1 block text-sm text-slate-400">ARV $</label>
                    <input value={arv} onChange={(e) => setArv(e.target.value)} placeholder="140,000" inputMode="numeric" className={inputCls} />
                  </div>
                  <div>
                    <label className="mb-1 block text-sm text-slate-400">
                      Property type
                    </label>
                    <select
                      value={propertyType}
                      onChange={(e) => setPropertyType(e.target.value)}
                      className={inputCls}
                    >
                      <option value="">Any</option>
                      {PROPERTY_TYPES.map((t) => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <h2 className="mb-4 text-xl font-bold">
                Buyer matches
                {matches.length > 0 &&
                  ` — ${matches.filter((m) => m.score > 0).length} fit${matches.filter((m) => m.score > 0).length === 1 ? "s" : ""}`}
              </h2>
              {buyers.length === 0 ? (
                <div className="rounded-2xl border border-slate-800 bg-slate-900 p-10 text-center text-slate-400">
                  No buyers yet.{" "}
                  <Link href="/buyers" className="font-semibold text-emerald-400 underline">
                    Add your buyers
                  </Link>{" "}
                  with their areas and price ranges, then come back here.
                </div>
              ) : (
                <div className="space-y-3">
                  {matches.map((m) => (
                    <div
                      key={m.buyer.id}
                      className={`rounded-xl border p-4 ${
                        m.score > 0
                          ? "border-slate-700 bg-slate-900"
                          : "border-slate-800 bg-slate-900/50 opacity-60"
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="text-lg font-semibold">
                          {m.buyer.name || "Unnamed buyer"}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            m.score >= 70
                              ? "bg-emerald-500/20 text-emerald-300"
                              : m.score >= 40
                                ? "bg-amber-500/20 text-amber-300"
                                : "bg-slate-800 text-slate-400"
                          }`}
                        >
                          Fit {m.score}
                        </span>
                        <span className="text-sm text-slate-400">
                          Likely pay:{" "}
                          {m.likelyPay != null
                            ? formatCurrency(m.likelyPay)
                            : "unknown — ask them"}
                        </span>
                        <span className="ml-auto text-sm text-slate-400">
                          {m.buyer.phone}
                          {m.buyer.email ? ` · ${m.buyer.email}` : ""}
                        </span>
                      </div>
                      {m.reasons.length > 0 && (
                        <p className="mt-2 text-xs text-slate-400">
                          {m.reasons.join(" · ")}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </SubscriptionGate>
  );
}
