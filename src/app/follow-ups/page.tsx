"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Sidebar from "@/components/Sidebar";
import SubscriptionGate from "@/components/SubscriptionGate";
import { useAuth } from "@/lib/auth";
import type { Lead, FollowUpTask } from "@/lib/types";
import {
  getLeads,
  getFollowUpTasks,
  completeFollowUpTask,
} from "@/lib/db";

type Gate = "checking" | "on" | "off";

export default function FollowUpsPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const [gate, setGate] = useState<Gate>("checking");
  const [tasks, setTasks] = useState<FollowUpTask[]>([]);
  const [leadsById, setLeadsById] = useState<Map<string, Lead>>(new Map());
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const refresh = async () => {
    try {
      const [allTasks, leads] = await Promise.all([
        getFollowUpTasks(),
        getLeads(),
      ]);
      setTasks(allTasks.filter((t) => t.status === "pending"));
      setLeadsById(new Map(leads.map((l) => [l.id, l])));
    } catch (e: any) {
      setError(e.message || "Failed to load follow-ups");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (!user) return;
    fetch("/api/features")
      .then((r) => r.json())
      .then((d) => {
        if (d?.features?.followups) {
          setGate("on");
          refresh();
        } else {
          setGate("off");
          setLoading(false);
        }
      })
      .catch(() => {
        setGate("off");
        setLoading(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, authLoading, router]);

  const act = async (
    task: FollowUpTask,
    outcome: "done" | "no_answer" | "replied" | "opt_out" | "skipped"
  ) => {
    setBusyId(task.id);
    try {
      await completeFollowUpTask(task.id, outcome);
      await refresh();
    } catch (e: any) {
      setError(e.message || "Could not update that task.");
    } finally {
      setBusyId(null);
    }
  };

  const today = new Date().toISOString().slice(0, 10);
  const overdue = tasks.filter((t) => t.dueDate < today);
  const dueToday = tasks.filter((t) => t.dueDate === today);
  const upcoming = tasks.filter((t) => t.dueDate > today);

  const renderTask = (t: FollowUpTask) => {
    const lead = leadsById.get(t.leadId);
    const isOverdue = t.dueDate < today;
    return (
      <div
        key={t.id}
        className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-800 bg-slate-900 px-4 py-3"
      >
        <span className="text-xl">{t.kind === "call" ? "📞" : "✉️"}</span>
        <div className="min-w-[220px] flex-1">
          <p className="font-medium text-white">
            {lead ? `${lead.address}, ${lead.city}, ${lead.state}` : "Lead"}
          </p>
          <p className="text-xs text-slate-400">
            {lead?.ownerName || "Unknown owner"}
            {lead?.phone ? ` · ${lead.phone}` : ""} ·{" "}
            <span className={isOverdue ? "font-semibold text-red-300" : ""}>
              due {t.dueDate}
              {isOverdue ? " (overdue)" : ""}
            </span>
          </p>
          <p className="mt-0.5 text-xs text-slate-500">{t.note}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            onClick={() => act(t, "done")}
            disabled={busyId === t.id}
            className="rounded-lg bg-slate-700 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-600 disabled:opacity-50"
          >
            Done
          </button>
          <button
            onClick={() => act(t, "no_answer")}
            disabled={busyId === t.id}
            className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700 disabled:opacity-50"
          >
            No answer
          </button>
          <button
            onClick={() => act(t, "replied")}
            disabled={busyId === t.id}
            className="rounded-lg bg-emerald-600/30 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-600/50 disabled:opacity-50"
          >
            They replied
          </button>
          <button
            onClick={() => act(t, "opt_out")}
            disabled={busyId === t.id}
            className="rounded-lg bg-red-600/20 px-3 py-1.5 text-xs text-red-300 hover:bg-red-600/40 disabled:opacity-50"
          >
            Opted out
          </button>
          <button
            onClick={() => act(t, "skipped")}
            disabled={busyId === t.id}
            className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-400 hover:bg-slate-700 disabled:opacity-50"
          >
            Skip
          </button>
        </div>
      </div>
    );
  };

  const section = (title: string, list: FollowUpTask[]) =>
    list.length > 0 ? (
      <div className="mb-8">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-widest text-slate-400">
          {title} ({list.length})
        </h2>
        <div className="space-y-2">{list.map(renderTask)}</div>
      </div>
    ) : null;

  return (
    <SubscriptionGate>
      <div className="min-h-screen bg-slate-950 text-white">
        <Sidebar />
        <main className="ml-64 p-8">
          <div className="mb-8">
            <h1 className="text-2xl font-bold">🔁 Follow-Ups</h1>
            <p className="mt-1 text-sm text-slate-400">
              Your call and letter to-dos, on a weekly rhythm. Nothing here
              sends itself — you make the calls and mail the letters. A reply
              or an opt-out stops the rest of that lead&apos;s plan on its own.
            </p>
          </div>

          {gate === "off" ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-900 p-10 text-center text-slate-400">
              This tool isn&apos;t turned on yet.
            </div>
          ) : loading ? (
            <p className="py-12 text-center text-slate-500">
              Loading follow-ups…
            </p>
          ) : (
            <>
              {error && (
                <div className="mb-4 rounded-lg border border-red-600/40 bg-red-500/10 p-4 text-sm text-red-300">
                  {error}
                </div>
              )}
              {tasks.length === 0 ? (
                <div className="rounded-2xl border border-slate-800 bg-slate-900 p-10 text-center text-slate-400">
                  No follow-ups scheduled. Open a lead and choose “Start
                  follow-up plan” to put it on the weekly rhythm.
                </div>
              ) : (
                <>
                  {section("Overdue", overdue)}
                  {section("Due today", dueToday)}
                  {section("Coming up", upcoming)}
                </>
              )}
            </>
          )}
        </main>
      </div>
    </SubscriptionGate>
  );
}
