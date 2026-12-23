"use client";

import { useEffect, useState } from "react";
import Sidebar from "@/components/Sidebar";
import SubscriptionGate from "@/components/SubscriptionGate";
import { Buyer } from "@/lib/types";
import { getBuyers, addBuyer, deleteBuyer } from "@/lib/db";
import { useAuth } from "@/lib/auth";
import { useRouter } from "next/navigation";

const PROPERTY_TYPES = [
  "Single Family Residential",
  "Multi-Family",
  "Condo",
  "Vacant Land",
];

const EMPTY_FORM = {
  name: "",
  phone: "",
  email: "",
  buyBox: "",
  preferredAreas: "",
  proofOfFunds: true,
  notes: "",
  areas: "",
  minPrice: "",
  maxPrice: "",
  propertyTypes: [] as string[],
  takesAssignments: false,
};

export default function BuyersPage() {
  const [buyers, setBuyers] = useState<Buyer[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();

  const refresh = async () => {
    try {
      setBuyers(await getBuyers());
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

  // Two-click delete, mirroring the lead delete in LeadModal: the first
  // click arms the confirmation, the second click actually deletes.
  const handleDelete = async (buyer: Buyer) => {
    if (confirmDeleteId !== buyer.id) {
      setConfirmDeleteId(buyer.id);
      return;
    }
    setConfirmDeleteId(null);
    setDeletingId(buyer.id);
    try {
      await deleteBuyer(buyer.id);
      await refresh();
    } finally {
      setDeletingId(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await addBuyer({
      name: form.name,
      phone: form.phone,
      email: form.email,
      buyBox: form.buyBox,
      preferredAreas: form.preferredAreas,
      proofOfFunds: form.proofOfFunds,
      notes: form.notes,
      areas: form.areas
        .split(",")
        .map((a) => a.trim())
        .filter(Boolean),
      minPrice: form.minPrice ? Number(form.minPrice) : null,
      maxPrice: form.maxPrice ? Number(form.maxPrice) : null,
      propertyTypes: form.propertyTypes,
      takesAssignments: form.takesAssignments,
    });
    await refresh();
    setShowForm(false);
    setForm(EMPTY_FORM);
  };

  const toggleType = (t: string) => {
    setForm((prev) => ({
      ...prev,
      propertyTypes: prev.propertyTypes.includes(t)
        ? prev.propertyTypes.filter((x) => x !== t)
        : [...prev.propertyTypes, t],
    }));
  };

  return (
    <SubscriptionGate>
    <div className="min-h-screen bg-slate-950">
      <Sidebar />
      <main className="ml-64 min-h-screen p-6">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-white">Cash Buyers</h1>
            <p className="text-sm text-slate-400">{buyers.length} buyers in your network</p>
          </div>
          <button
            onClick={() => setShowForm(true)}
            className="flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500"
          >
            ➕ Add Buyer
          </button>
        </div>

        {showForm && (
          <div className="mb-6 rounded-xl border border-slate-800 bg-slate-900 p-6">
            <h2 className="mb-4 font-semibold">New Cash Buyer</h2>
            <form onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-2">
              <input required placeholder="Name / Company" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none" />
              <input placeholder="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none" />
              <input placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none" />
              <input placeholder="Preferred Areas" value={form.preferredAreas} onChange={(e) => setForm({ ...form, preferredAreas: e.target.value })} className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none" />
              <input placeholder="Buy Box (e.g. SFH $100-250k)" value={form.buyBox} onChange={(e) => setForm({ ...form, buyBox: e.target.value })} className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none sm:col-span-2" />
              <input placeholder="ZIPs / areas they buy (comma-separated, e.g. 38118, Memphis)" value={form.areas} onChange={(e) => setForm({ ...form, areas: e.target.value })} className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none sm:col-span-2" />
              <input placeholder="Lowest price they'll pay ($)" value={form.minPrice} onChange={(e) => setForm({ ...form, minPrice: e.target.value })} inputMode="numeric" className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none" />
              <input placeholder="Highest price they'll pay ($)" value={form.maxPrice} onChange={(e) => setForm({ ...form, maxPrice: e.target.value })} inputMode="numeric" className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none" />
              <div className="sm:col-span-2">
                <p className="mb-2 text-xs text-slate-400">Property types they buy (leave empty = any)</p>
                <div className="flex flex-wrap gap-2">
                  {PROPERTY_TYPES.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => toggleType(t)}
                      className={`rounded-full border px-3 py-1.5 text-xs font-medium ${
                        form.propertyTypes.includes(t)
                          ? "border-emerald-500 bg-emerald-500/20 text-emerald-300"
                          : "border-slate-700 bg-slate-800 text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {form.propertyTypes.includes(t) ? "✓ " : ""}{t}
                    </button>
                  ))}
                </div>
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-300">
                <input type="checkbox" checked={form.takesAssignments} onChange={(e) => setForm({ ...form, takesAssignments: e.target.checked })} className="h-4 w-4 accent-emerald-500" />
                Takes assignments
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-300">
                <input type="checkbox" checked={form.proofOfFunds} onChange={(e) => setForm({ ...form, proofOfFunds: e.target.checked })} className="h-4 w-4 accent-emerald-500" />
                Proof of funds on file
              </label>
              <textarea placeholder="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none sm:col-span-2" rows={2} />
              <div className="flex gap-2 sm:col-span-2">
                <button type="submit" className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500">Save Buyer</button>
                <button type="button" onClick={() => setShowForm(false)} className="rounded-lg border border-slate-600 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800">Cancel</button>
              </div>
            </form>
          </div>
        )}

        {loading ? (
          <p className="py-12 text-center text-slate-500">Loading buyers…</p>
        ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {buyers.map((b) => (
            <div key={b.id} className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <div className="mb-3 flex items-start justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-xl">🏢</span>
                  <h3 className="font-semibold text-white">{b.name}</h3>
                </div>
                {b.proofOfFunds && (
                  <span className="flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-medium text-emerald-400">
                    ✓ POF
                  </span>
                )}
              </div>
              <div className="space-y-1.5 text-sm text-slate-400">
                <div>📞 {b.phone}</div>
                <div>✉️ {b.email}</div>
              </div>
              <div className="mt-3 border-t border-slate-800 pt-3 text-xs text-slate-500">
                <p><span className="text-slate-400">Buy Box:</span> {b.buyBox}</p>
                <p className="mt-1"><span className="text-slate-400">Areas:</span> {(b.areas && b.areas.length > 0 ? b.areas.join(", ") : b.preferredAreas) || "—"}</p>
                {(b.minPrice != null || b.maxPrice != null) && (
                  <p className="mt-1"><span className="text-slate-400">Pays:</span> {b.minPrice != null ? `$${b.minPrice.toLocaleString()}` : "$0"} – {b.maxPrice != null ? `$${b.maxPrice.toLocaleString()}` : "no top"}</p>
                )}
                {b.propertyTypes && b.propertyTypes.length > 0 && (
                  <p className="mt-1"><span className="text-slate-400">Types:</span> {b.propertyTypes.join(", ")}</p>
                )}
                {b.takesAssignments && (
                  <p className="mt-1 text-emerald-400">✓ Takes assignments</p>
                )}
                {b.notes && <p className="mt-1 italic">{b.notes}</p>}
              </div>
              <div className="mt-3 border-t border-slate-800 pt-3">
                <button
                  type="button"
                  onClick={() => handleDelete(b)}
                  disabled={deletingId === b.id}
                  className={`rounded-lg px-3 py-2 text-xs disabled:opacity-50 ${
                    confirmDeleteId === b.id
                      ? "bg-red-500/20 font-semibold text-red-300"
                      : "text-red-400 hover:bg-slate-800"
                  }`}
                >
                  {deletingId === b.id
                    ? "Deleting…"
                    : confirmDeleteId === b.id
                      ? "⚠️ Click again to confirm delete"
                      : "🗑️ Delete"}
                </button>
              </div>
            </div>
          ))}
        </div>
        )}
      </main>
    </div>
    </SubscriptionGate>
  );
}
