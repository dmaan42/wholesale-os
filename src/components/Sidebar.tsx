"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth";
import { getSupabase } from "@/lib/supabase";

const navItems = [
  { href: "/dashboard", label: "Pipeline", icon: "📊" },
  { href: "/find-deals", label: "Find Deals", icon: "🎯" },
  { href: "/drive", label: "Drive", icon: "🚗" },
  { href: "/leads", label: "Leads", icon: "👥" },
  { href: "/follow-ups", label: "Follow-Ups", icon: "🔁", feature: "followups" },
  { href: "/campaigns", label: "Campaigns", icon: "📞" },
  { href: "/email", label: "Email", icon: "📧" },
  { href: "/sms", label: "SMS", icon: "📱" },
  { href: "/mail", label: "Direct Mail", icon: "📬" },
  { href: "/call-history", label: "Call History", icon: "🎙️" },
  { href: "/analyzer", label: "Deal Analyzer", icon: "🧮" },
  { href: "/buyers", label: "Cash Buyers", icon: "🏢" },
  { href: "/dispo", label: "Dispo Board", icon: "🤝", feature: "dispo" },
  { href: "/contracts", label: "Contracts", icon: "📄" },
  { href: "/settings", label: "Settings", icon: "⚙️" },
] as const;

function planLabel(status: string, createdAt: string): string {
  const s = status.toLowerCase();
  if (s === "active") return "Pro Plan";
  if (s === "trialing") return "Free Trial";
  if (s === "past_due" || s === "unpaid") return "Past Due";
  if (s === "canceled" || s === "cancelled") return "Canceled";
  // New profiles start as "trial"; access lasts 14 days from signup
  // (see hasActiveAccess in lib/db.ts).
  const ageMs = Date.now() - new Date(createdAt).getTime();
  return ageMs < 14 * 24 * 3600 * 1000 ? "Free Trial" : "Trial Ended";
}

export default function Sidebar() {
  const pathname = usePathname();
  const { user, loading, signOut } = useAuth();
  // Null until the real profile loads, so we never claim a plan we
  // have not verified (this badge used to hardcode "Pro Plan").
  const [plan, setPlan] = useState<string | null>(null);
  // Optional modules the operator has turned on (server env flags via
  // /api/features). Feature-gated nav items stay hidden until enabled.
  const [features, setFeatures] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let cancelled = false;
    fetch("/api/features")
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled && d?.features) setFeatures(d.features);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setPlan(null);
    if (!user) return;
    let cancelled = false;
    try {
      getSupabase()
        .from("profiles")
        .select("subscription_status, created_at")
        .eq("id", user.id)
        .single()
        .then(({ data, error }) => {
          if (cancelled || error || !data) return;
          setPlan(
            planLabel(data.subscription_status ?? "", data.created_at)
          );
        });
    } catch {
      // Supabase not configured — show no plan badge.
    }
    return () => {
      cancelled = true;
    };
  }, [user]);

  const displayName =
    (user?.user_metadata?.full_name as string) ||
    user?.email?.split("@")[0] ||
    "Account";

  const handleLogout = async () => {
    await signOut();
    window.location.href = "/";
  };

  return (
    <aside className="fixed left-0 top-0 z-40 h-screen w-64 border-r border-slate-800 bg-slate-950 text-slate-100">
      <div className="flex h-full flex-col">
        <div className="flex h-16 items-center gap-2 border-b border-slate-800 px-6">
          <span className="text-2xl">🎯</span>
          <div>
            <span className="text-lg font-bold tracking-tight">WholesaleOS</span>
            <p className="text-[10px] uppercase tracking-widest text-emerald-400">All-in-One Platform</p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-4">
          {navItems
            .filter(
              (item) =>
                !("feature" in item && item.feature) ||
                features[item.feature as string]
            )
            .map((item) => {
            const active = pathname === item.href || pathname.startsWith(item.href + "/");
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                  active
                    ? "bg-emerald-500/15 text-emerald-400"
                    : "text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                )}
              >
                <span className="text-lg">{item.icon}</span>
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 p-4">
          {loading ? (
            <div className="h-16 animate-pulse rounded-lg bg-slate-800/60" />
          ) : user ? (
            <div className="space-y-3">
              <div>
                <p className="text-sm font-medium">{displayName}</p>
                <p className="text-xs text-slate-500">{user.email}</p>
                {plan && (
                  <span className="mt-1 inline-block rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold uppercase text-emerald-400">
                    {plan}
                  </span>
                )}
              </div>
              <button
                onClick={handleLogout}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                🚪 Sign out
              </button>
            </div>
          ) : (
            <Link
              href="/login"
              className="flex items-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-500"
            >
              🏠 Sign in
            </Link>
          )}
        </div>
      </div>
    </aside>
  );
}
