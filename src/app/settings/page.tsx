"use client";

import { useEffect, useState } from "react";
import Sidebar from "@/components/Sidebar";
import { useAuth } from "@/lib/auth";
import { useRouter } from "next/navigation";
import {
  getProfile,
  updateElevenLabsKeys,
  updateTwilioKeys,
  updateBatchDataKey,
  updateResendSettings,
  updateLobKey,
  updateTwilioSmsSettings,
  getSkipTraceUsageThisMonth,
  elevenLabsConnected,
  twilioConnected,
  batchdataConnected,
  resendConnected,
  lobConnected,
  twilioSmsConnected,
  hasActiveAccess,
  type Profile,
} from "@/lib/db";

const TRIAL_DAYS = 14;
const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || "").trim().replace(/\/$/, "");

function trialDaysLeft(p: Profile | null): number | null {
  if (!p) return null;
  const s = (p.subscriptionStatus || "").toLowerCase();
  if (s === "active" || s === "trialing") return null;
  const ageDays = Math.floor(
    (Date.now() - new Date(p.createdAt).getTime()) / (24 * 3600 * 1000)
  );
  return Math.max(0, TRIAL_DAYS - ageDays);
}

function statusLabel(p: Profile | null): string {
  if (!p) return "Unknown";
  const s = (p.subscriptionStatus || "").toLowerCase();
  if (s === "active") return "Active";
  if (s === "trialing") return "Trialing";
  if (s === "canceled" || s === "cancelled") return "Canceled";
  if (s === "past_due") return "Past due";
  const left = trialDaysLeft(p);
  if (left !== null && left > 0) return `Free trial (${left} day${left === 1 ? "" : "s"} left)`;
  return "Trial ended";
}

export default function SettingsPage() {
  const { user, session, loading, signOut } = useAuth();
  const router = useRouter();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [showUpgrade, setShowUpgrade] = useState(false);

  // ElevenLabs form state
  const [apiKey, setApiKey] = useState("");
  const [agentId, setAgentId] = useState("");
  const [phoneNumberId, setPhoneNumberId] = useState("");
  const [elevenMsg, setElevenMsg] = useState("");
  const [elevenSaving, setElevenSaving] = useState(false);

  // Own dialer (Twilio) form state
  const [twilioSid, setTwilioSid] = useState("");
  const [twilioToken, setTwilioToken] = useState("");
  const [twilioCaller, setTwilioCaller] = useState("");
  const [twilioMsg, setTwilioMsg] = useState("");
  const [twilioSaving, setTwilioSaving] = useState(false);
  const [checkoutLoading, setCheckoutLoading] = useState(false);

  // BatchData form state
  const [batchKey, setBatchKey] = useState("");
  const [batchMsg, setBatchMsg] = useState("");
  const [batchSaving, setBatchSaving] = useState(false);
  const [usage, setUsage] = useState<{ traces: number; costCents: number } | null>(null);

  // Resend (bulk email) form state
  const [resendKey, setResendKey] = useState("");
  const [resendFromEmail, setResendFromEmail] = useState("");
  const [resendFromName, setResendFromName] = useState("");
  const [businessAddress, setBusinessAddress] = useState("");
  const [resendMsg, setResendMsg] = useState("");
  const [resendSaving, setResendSaving] = useState(false);

  // Lob (direct mail) form state
  const [lobKey, setLobKey] = useState("");
  const [lobMsg, setLobMsg] = useState("");
  const [lobSaving, setLobSaving] = useState(false);

  // Twilio (SMS) form state
  const [twilioNumber, setTwilioNumber] = useState("");

  useEffect(() => {
    if (!loading && !user) {
      router.push("/login");
    }
  }, [user, loading, router]);

  useEffect(() => {
    if (typeof window !== "undefined" && window.location.search.includes("upgrade=1")) {
      setShowUpgrade(true);
    }
  }, []);

  useEffect(() => {
    if (user) {
      getProfile()
        .then((p) => {
          setProfile(p);
          setAgentId(p?.elevenLabsAgentId ?? "");
          setPhoneNumberId(p?.elevenLabsPhoneNumberId ?? "");
          setTwilioSid(p?.twilioAccountSid ?? "");
          setTwilioCaller(p?.twilioCallerNumber ?? "");
          setResendFromEmail(p?.resendFromEmail ?? "");
          setResendFromName(p?.resendFromName ?? "");
          setBusinessAddress(p?.businessAddress ?? "");
          setTwilioSid(p?.twilioAccountSid ?? "");
          setTwilioNumber(p?.twilioPhoneNumber ?? "");
        })
        .catch(() => {});
      getSkipTraceUsageThisMonth().then(setUsage).catch(() => {});
    }
  }, [user]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950">
        <p className="text-slate-500">Loading…</p>
      </div>
    );
  }

  if (!user) return null;

  const displayName =
    (user.user_metadata?.full_name as string) ||
    user.email?.split("@")[0] ||
    "Account";

  const connected = elevenLabsConnected(profile);
  const ownDialerConnected = twilioConnected(profile);
  const batchConnected = batchdataConnected(profile);
  const emailConnected = resendConnected(profile);
  const mailConnected = lobConnected(profile);
  const smsConnected = twilioSmsConnected(profile);
  const access = hasActiveAccess(profile);
  // A paying subscriber is one whose Stripe status is "active". Everyone
  // else — free trial, trialing, past due, canceled, or trial ended — must
  // keep a working Subscribe button. Gating the button on `access` hid it
  // from trial accounts (access is true during the trial), which left
  // trial users with no way to convert.
  const isSubscribed =
    (profile?.subscriptionStatus || "").toLowerCase() === "active";

  const startCheckout = async () => {
    setCheckoutLoading(true);
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: {
          ...(session?.access_token
            ? { Authorization: `Bearer ${session.access_token}` }
            : {}),
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) throw new Error(data.error || "Checkout failed");
      window.location.href = data.url;
    } catch (e: any) {
      alert(e.message || "Could not start checkout");
      setCheckoutLoading(false);
    }
  };

  const saveElevenLabs = async () => {
    setElevenMsg("");
    if ((!apiKey.trim() && !profile?.elevenLabsConfigured) || !agentId.trim() || !phoneNumberId.trim()) {
      setElevenMsg("Fill in all three fields.");
      return;
    }
    setElevenSaving(true);
    try {
      await updateElevenLabsKeys({
        apiKey: apiKey.trim() || undefined,
        agentId: agentId.trim(),
        phoneNumberId: phoneNumberId.trim(),
      });
      const p = await getProfile();
      setProfile(p);
      setElevenMsg("✓ ElevenLabs account connected.");
    } catch (e: any) {
      setElevenMsg(e.message || "Save failed");
    } finally {
      setElevenSaving(false);
    }
  };

  const saveTwilio = async () => {
    setTwilioMsg("");
    if (!twilioSid.trim() || (!twilioToken.trim() && !profile?.twilioConfigured) || !twilioCaller.trim()) {
      setTwilioMsg("Fill in all three fields.");
      return;
    }
    setTwilioSaving(true);
    try {
      await updateTwilioKeys({
        accountSid: twilioSid.trim(),
        authToken: twilioToken.trim() || undefined,
        callerNumber: twilioCaller.trim(),
      });
      const p = await getProfile();
      setProfile(p);
      setTwilioMsg("✓ Own Dialer (Twilio) connected.");
    } catch (e: any) {
      setTwilioMsg(e.message || "Save failed");
    } finally {
      setTwilioSaving(false);
    }
  };

  const disconnectTwilio = async () => {
    if (!window.confirm("Disconnect your Twilio account? The Own Dialer will stop working until you reconnect.")) return;
    setTwilioSaving(true);
    try {
      await updateTwilioKeys({ accountSid: null, authToken: null, callerNumber: null });
      setTwilioSid("");
      setTwilioToken("");
      setTwilioCaller("");
      const p = await getProfile();
      setProfile(p);
      setTwilioMsg("Own Dialer (Twilio) disconnected.");
    } catch (e: any) {
      setTwilioMsg(e.message || "Disconnect failed");
    } finally {
      setTwilioSaving(false);
    }
  };

  const saveBatchData = async () => {
    setBatchMsg("");
    if (!batchKey.trim() && !profile?.batchdataConfigured) {
      setBatchMsg("Paste your BatchData API key first.");
      return;
    }
    setBatchSaving(true);
    try {
      if (batchKey.trim()) await updateBatchDataKey(batchKey.trim());
      const p = await getProfile();
      setProfile(p);
      setBatchMsg("✓ BatchData account connected.");
    } catch (e: any) {
      setBatchMsg(e.message || "Save failed");
    } finally {
      setBatchSaving(false);
    }
  };

  const disconnectBatchData = async () => {
    if (!window.confirm("Disconnect your BatchData account? Skip tracing will stop working until you reconnect.")) return;
    setBatchSaving(true);
    try {
      await updateBatchDataKey(null);
      setBatchKey("");
      const p = await getProfile();
      setProfile(p);
      setBatchMsg("BatchData account disconnected.");
    } catch (e: any) {
      setBatchMsg(e.message || "Disconnect failed");
    } finally {
      setBatchSaving(false);
    }
  };

  const saveResend = async () => {
    setResendMsg("");
    if (!resendKey.trim() && !profile?.resendConfigured) {
      setResendMsg("Paste your Resend API key first.");
      return;
    }
    if (!resendFromEmail.trim() || !resendFromEmail.includes("@")) {
      setResendMsg("Add the email address you'll send from (use an address on your verified Resend domain).");
      return;
    }
    if (!businessAddress.trim()) {
      setResendMsg("Add your business address — the law requires it in every email footer.");
      return;
    }
    setResendSaving(true);
    try {
      await updateResendSettings({
        apiKey: resendKey.trim() || undefined,
        fromEmail: resendFromEmail.trim(),
        fromName: resendFromName.trim() || null,
        businessAddress: businessAddress.trim(),
      });
      const p = await getProfile();
      setProfile(p);
      setResendMsg("✓ Resend account connected. You can send email campaigns now.");
    } catch (e: any) {
      setResendMsg(e.message || "Save failed");
    } finally {
      setResendSaving(false);
    }
  };

  const disconnectResend = async () => {
    if (!window.confirm("Disconnect your Resend account? Email campaigns will stop working until you reconnect.")) return;
    setResendSaving(true);
    try {
      await updateResendSettings({ apiKey: null, fromEmail: null, fromName: null, businessAddress: null });
      setResendKey("");
      setResendFromEmail("");
      setResendFromName("");
      setBusinessAddress("");
      const p = await getProfile();
      setProfile(p);
      setResendMsg("Resend account disconnected.");
    } catch (e: any) {
      setResendMsg(e.message || "Disconnect failed");
    } finally {
      setResendSaving(false);
    }
  };

  const saveLob = async () => {
    setLobMsg("");
    if (!lobKey.trim() && !profile?.lobConfigured) {
      setLobMsg("Paste your Lob API key first.");
      return;
    }
    setLobSaving(true);
    try {
      if (lobKey.trim()) await updateLobKey(lobKey.trim());
      const p = await getProfile();
      setProfile(p);
      const testMode = lobKey.trim().startsWith("test_");
      setLobMsg(
        testMode
          ? "✓ Lob test key connected. Pieces will be validated but never mailed — switch to a live key when you're ready to send real mail."
          : "✓ Lob account connected. You can send postcards and letters now."
      );
    } catch (e: any) {
      setLobMsg(e.message || "Save failed");
    } finally {
      setLobSaving(false);
    }
  };

  const saveTwilioSms = async () => {
    setTwilioMsg("");
    if (!twilioSid.trim() || (!twilioToken.trim() && !profile?.twilioConfigured)) {
      setTwilioMsg("Paste your Twilio Account SID and Auth Token first.");
      return;
    }
    setTwilioSaving(true);
    try {
      await updateTwilioSmsSettings({
        accountSid: twilioSid.trim(),
        authToken: twilioToken.trim() || undefined,
        phoneNumber: twilioNumber.trim() || null,
      });
      const p = await getProfile();
      setProfile(p);
      setTwilioMsg(
        "✓ Twilio connected. Add your sending number above if you haven't — and complete A2P 10DLC registration in the Twilio Console before sending marketing texts."
      );
    } catch (e: any) {
      setTwilioMsg(e.message || "Save failed");
    } finally {
      setTwilioSaving(false);
    }
  };

  const disconnectTwilioSms = async () => {
    if (!window.confirm("Disconnect your Twilio account? SMS campaigns will stop working until you reconnect.")) return;
    setTwilioSaving(true);
    try {
      await updateTwilioSmsSettings({ accountSid: null, authToken: null, phoneNumber: null });
      setTwilioSid("");
      setTwilioToken("");
      setTwilioNumber("");
      const p = await getProfile();
      setProfile(p);
      setTwilioMsg("Twilio account disconnected.");
    } catch (e: any) {
      setTwilioMsg(e.message || "Disconnect failed");
    } finally {
      setTwilioSaving(false);
    }
  };

  const disconnectLob = async () => {
    if (!window.confirm("Disconnect your Lob account? Direct mail will stop working until you reconnect.")) return;
    setLobSaving(true);
    try {
      await updateLobKey(null);
      setLobKey("");
      const p = await getProfile();
      setProfile(p);
      setLobMsg("Lob account disconnected.");
    } catch (e: any) {
      setLobMsg(e.message || "Disconnect failed");
    } finally {
      setLobSaving(false);
    }
  };

  const disconnectElevenLabs = async () => {
    if (!window.confirm("Disconnect your ElevenLabs account? The dialer and campaigns will stop working until you reconnect.")) return;
    setElevenSaving(true);
    try {
      await updateElevenLabsKeys({ apiKey: null, agentId: null, phoneNumberId: null });
      setApiKey("");
      setAgentId("");
      setPhoneNumberId("");
      const p = await getProfile();
      setProfile(p);
      setElevenMsg("ElevenLabs account disconnected.");
    } catch (e: any) {
      setElevenMsg(e.message || "Disconnect failed");
    } finally {
      setElevenSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950">
      <Sidebar />
      <main className="ml-64 min-h-screen p-6">
        <div className="mb-8">
          <h1 className="text-2xl font-bold text-white">Subscription & Settings</h1>
          <p className="text-sm text-slate-400">Manage your plan and account</p>
        </div>

        {showUpgrade && !access && (
          <div className="mb-6 rounded-xl border border-amber-500/40 bg-amber-500/10 p-5">
            <h2 className="font-semibold text-amber-200">Your free trial has ended</h2>
            <p className="mt-1 text-sm text-amber-200/80">
              Subscribe to Pro to keep using your CRM, pipeline, and AI dialer.
            </p>
            <button
              onClick={startCheckout}
              disabled={checkoutLoading}
              className="mt-4 rounded-lg bg-emerald-600 px-6 py-2.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {checkoutLoading ? "Loading…" : "Subscribe — $197/mo"}
            </button>
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-emerald-500/40 bg-slate-900 p-6">
            <div className="mb-4 flex items-center gap-2">
              <span className="text-xl">⚡</span>
              <h2 className="text-lg font-semibold">Current Plan</h2>
            </div>
            <div className="mb-1 text-3xl font-bold text-white">
              Pro <span className="text-lg font-normal text-slate-400">$197/mo</span>
            </div>
            <p className="mb-4 text-sm text-slate-400">
              Status:{" "}
              <span className={access ? "text-emerald-400" : "text-amber-400"}>
                {statusLabel(profile)}
              </span>
            </p>
            <ul className="mb-6 space-y-2 text-sm">
              {[
                "Unlimited leads & deals",
                "Full pipeline CRM",
                "Deal analyzer",
                "Cash buyer database",
                "Contract templates",
                "AI call campaigns",
                "All future features",
              ].map((item) => (
                <li key={item} className="flex items-center gap-2 text-slate-300">
                  <span className="text-emerald-400">✓</span>
                  {item}
                </li>
              ))}
            </ul>
            {profile && !isSubscribed && (
              <button
                onClick={startCheckout}
                disabled={checkoutLoading}
                className="w-full rounded-lg bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {checkoutLoading ? "Loading…" : "Subscribe now"}
              </button>
            )}
          </div>

          <div className="hidden">
            <div className="mb-4 flex items-center gap-2">
              <span className="text-xl">📞</span>
              <h2 className="text-lg font-semibold">Legacy AI Calling (ElevenLabs) — hidden</h2>
            </div>
            <p className="mb-4 text-sm text-slate-400">
              Connect your own ElevenLabs account to power the AI dialer and call
              campaigns. Calls are billed to{" "}
              <span className="font-semibold text-white">your</span> ElevenLabs
              account — never shared with other users.{" "}
              <span
                className={`font-semibold ${connected ? "text-emerald-400" : "text-amber-400"}`}
              >
                {connected ? "● Connected" : "○ Not connected"}
              </span>
            </p>
            <div className="space-y-3">
              <div>
                <label className="text-xs text-slate-500">ElevenLabs API key</label>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={profile?.elevenLabsConfigured ? "Saved — leave blank to keep it" : "API key from elevenlabs.io/app/settings/api-keys"}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="text-xs text-slate-500">Agent ID</label>
                <input
                  value={agentId}
                  onChange={(e) => setAgentId(e.target.value)}
                  placeholder="agent_xxxxxxxxxxxxxxxx (your Conversational AI agent)"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="text-xs text-slate-500">Phone number ID</label>
                <input
                  value={phoneNumberId}
                  onChange={(e) => setPhoneNumberId(e.target.value)}
                  placeholder="phnum_xxxxxxxxxxxxxxxx (imported Twilio number)"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                />
              </div>
            </div>
            {elevenMsg && <p className="mt-3 text-sm text-slate-300">{elevenMsg}</p>}
            <div className="mt-4 flex gap-3">
              <button
                onClick={saveElevenLabs}
                disabled={elevenSaving}
                className="flex-1 rounded-lg bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {elevenSaving ? "Saving…" : connected ? "Update connection" : "Connect ElevenLabs"}
              </button>
              {connected && (
                <button
                  onClick={disconnectElevenLabs}
                  disabled={elevenSaving}
                  className="rounded-lg border border-red-500/40 px-4 py-2.5 text-sm text-red-400 hover:bg-red-500/10 disabled:opacity-50"
                >
                  Disconnect
                </button>
              )}
            </div>
            <p className="mt-3 text-xs text-slate-500">
              New to ElevenLabs? Sign up at elevenlabs.io, create a Conversational
              AI agent, import your Twilio phone number, then paste the API key,
              agent ID, and phone number ID above. Set the agent's post-call
              webhook to{" "}
              {APP_URL
                ? `${APP_URL}/api/elevenlabs-webhook?secret=<VOICE_WEBHOOK_SECRET>`
                : "this app's /api/elevenlabs-webhook address (with the required webhook secret)"}
            </p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900 p-6">
            <div className="mb-4 flex items-center gap-2">
              <span className="text-xl">📞</span>
              <h2 className="text-lg font-semibold">Own Dialer (Twilio)</h2>
            </div>
            <p className="mb-4 text-sm text-slate-400">
              Connect your own Twilio account to power the Own Dialer — the
              dialer that does not use ElevenLabs. Calls are billed to{" "}
              <span className="font-semibold text-white">your</span> Twilio
              account — never shared with other users.{" "}
              <span
                className={`font-semibold ${ownDialerConnected ? "text-emerald-400" : "text-amber-400"}`}
              >
                {ownDialerConnected ? "● Connected" : "○ Not connected"}
              </span>
            </p>
            <div className="space-y-3">
              <div>
                <label className="text-xs text-slate-500">Twilio Account SID</label>
                <input
                  value={twilioSid}
                  onChange={(e) => setTwilioSid(e.target.value)}
                  placeholder="ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="text-xs text-slate-500">Twilio Auth Token</label>
                <input
                  type="password"
                  value={twilioToken}
                  onChange={(e) => setTwilioToken(e.target.value)}
                  placeholder={profile?.twilioConfigured ? "Saved — leave blank to keep it" : "Auth Token from Twilio Console (click the eye icon to reveal it)"}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="text-xs text-slate-500">Twilio caller number</label>
                <input
                  value={twilioCaller}
                  onChange={(e) => setTwilioCaller(e.target.value)}
                  placeholder="+1 279-238-6596 (your Twilio number, E.164 format)"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                />
              </div>
            </div>
            {twilioMsg && <p className="mt-3 text-sm text-slate-300">{twilioMsg}</p>}
            <div className="mt-4 flex gap-3">
              <button
                onClick={saveTwilio}
                disabled={twilioSaving}
                className="flex-1 rounded-lg bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {twilioSaving ? "Saving…" : ownDialerConnected ? "Update connection" : "Connect Twilio"}
              </button>
              {ownDialerConnected && (
                <button
                  onClick={disconnectTwilio}
                  disabled={twilioSaving}
                  className="rounded-lg border border-red-500/40 px-4 py-2.5 text-sm text-red-400 hover:bg-red-500/10 disabled:opacity-50"
                >
                  Disconnect
                </button>
              )}
            </div>
            <p className="mt-3 text-xs text-slate-500">
              Find these in Twilio Console on the home page under Account Info.
              The Auth Token is hidden behind an eye icon until you click it.
              The caller number is the Twilio number sellers see.
            </p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900 p-6">
            <div className="mb-4 flex items-center gap-2">
              <span className="text-xl">🔍</span>
              <h2 className="text-lg font-semibold">Data & Skip Tracing (BatchData)</h2>
            </div>
            <p className="mb-4 text-sm text-slate-400">
              Connect your own BatchData account to skip trace leads right from
              the CRM. Lookups are billed to{" "}
              <span className="font-semibold text-white">your</span> BatchData
              account — never shared with other users.{" "}
              <span
                className={`font-semibold ${batchConnected ? "text-emerald-400" : "text-amber-400"}`}
              >
                {batchConnected ? "● Connected" : "○ Not connected"}
              </span>
            </p>
            {usage && (
              <p className="mb-4 text-sm text-slate-400">
                This month:{" "}
                <span className="font-semibold text-white">{usage.traces}</span>{" "}
                traces ·{" "}
                <span className="font-semibold text-white">
                  ${(usage.costCents / 100).toFixed(2)}
                </span>{" "}
                estimated
              </p>
            )}
            <div>
              <label className="text-xs text-slate-500">BatchData API key</label>
              <input
                type="password"
                value={batchKey}
                onChange={(e) => setBatchKey(e.target.value)}
                placeholder={profile?.batchdataConfigured ? "Saved — leave blank to keep it" : "API key from batchdata.com dashboard"}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
              />
            </div>
            {batchMsg && <p className="mt-3 text-sm text-slate-300">{batchMsg}</p>}
            <div className="mt-4 flex gap-3">
              <button
                onClick={saveBatchData}
                disabled={batchSaving}
                className="flex-1 rounded-lg bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {batchSaving ? "Saving…" : batchConnected ? "Update connection" : "Connect BatchData"}
              </button>
              {batchConnected && (
                <button
                  onClick={disconnectBatchData}
                  disabled={batchSaving}
                  className="rounded-lg border border-red-500/40 px-4 py-2.5 text-sm text-red-400 hover:bg-red-500/10 disabled:opacity-50"
                >
                  Disconnect
                </button>
              )}
            </div>
            <p className="mt-3 text-xs text-slate-500">
              New to BatchData? Sign up at batchdata.com, grab an API key, then
              paste it above. Each skip trace bills your BatchData account
              per matched record.
            </p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900 p-6">
            <div className="mb-4 flex items-center gap-2">
              <span className="text-xl">📧</span>
              <h2 className="text-lg font-semibold">Email (Resend)</h2>
            </div>
            <p className="mb-4 text-sm text-slate-400">
              Connect your own Resend account to send bulk email campaigns to
              your leads. Sending is billed to{" "}
              <span className="font-semibold text-white">your</span> Resend
              account — never shared with other users.{" "}
              <span
                className={`font-semibold ${emailConnected ? "text-emerald-400" : "text-amber-400"}`}
              >
                {emailConnected ? "● Connected" : "○ Not connected"}
              </span>
            </p>
            <div className="space-y-4">
              <div>
                <label className="text-xs text-slate-500">Resend API key</label>
                <input
                  type="password"
                  value={resendKey}
                  onChange={(e) => setResendKey(e.target.value)}
                  placeholder={profile?.resendConfigured ? "Saved — leave blank to keep it" : "API key from resend.com dashboard"}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                />
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="text-xs text-slate-500">Send-from email</label>
                  <input
                    type="email"
                    value={resendFromEmail}
                    onChange={(e) => setResendFromEmail(e.target.value)}
                    placeholder="you@yourdomain.com"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-500">Send-from name (optional)</label>
                  <input
                    type="text"
                    value={resendFromName}
                    onChange={(e) => setResendFromName(e.target.value)}
                    placeholder="Your Name or Company"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs text-slate-500">
                  Business address (required by law in every email footer)
                </label>
                <input
                  type="text"
                  value={businessAddress}
                  onChange={(e) => setBusinessAddress(e.target.value)}
                  placeholder="123 Main St, City, ST 12345"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                />
              </div>
            </div>
            {resendMsg && <p className="mt-3 text-sm text-slate-300">{resendMsg}</p>}
            <div className="mt-4 flex gap-3">
              <button
                onClick={saveResend}
                disabled={resendSaving}
                className="flex-1 rounded-lg bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {resendSaving ? "Saving…" : emailConnected ? "Update connection" : "Connect Resend"}
              </button>
              {emailConnected && (
                <button
                  onClick={disconnectResend}
                  disabled={resendSaving}
                  className="rounded-lg border border-red-500/40 px-4 py-2.5 text-sm text-red-400 hover:bg-red-500/10 disabled:opacity-50"
                >
                  Disconnect
                </button>
              )}
            </div>
            <p className="mt-3 text-xs text-slate-500">
              New to Resend? Sign up at resend.com, verify your domain (add
              their DNS records), then create an API key and paste it above.
              Every email includes your business address and an unsubscribe
              link automatically.
            </p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900 p-6">
            <div className="mb-4 flex items-center gap-2">
              <span className="text-xl">📬</span>
              <h2 className="text-lg font-semibold">Direct Mail (Lob)</h2>
            </div>
            <p className="mb-4 text-sm text-slate-400">
              Connect your own Lob account to send postcards and letters to
              property owners. Printing and postage are billed to{" "}
              <span className="font-semibold text-white">your</span> Lob
              account — never shared with other users.{" "}
              <span
                className={`font-semibold ${mailConnected ? "text-emerald-400" : "text-amber-400"}`}
              >
                {mailConnected ? "● Connected" : "○ Not connected"}
              </span>
            </p>
            <div>
              <label className="text-xs text-slate-500">Lob API key</label>
              <input
                type="password"
                value={lobKey}
                onChange={(e) => setLobKey(e.target.value)}
                placeholder={profile?.lobConfigured ? "Saved — leave blank to keep it" : "API key from dashboard.lob.com"}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
              />
            </div>
            {lobKey.trim().startsWith("test_") && (
              <p className="mt-2 rounded-lg bg-slate-700/40 px-3 py-2 text-xs text-slate-300">
                🧪 Test key detected — Lob will validate your mail pieces but
                never print or mail them (and never charge you). Use a live key
                to send real mail.
              </p>
            )}
            {lobMsg && <p className="mt-3 text-sm text-slate-300">{lobMsg}</p>}
            <div className="mt-4 flex gap-3">
              <button
                onClick={saveLob}
                disabled={lobSaving}
                className="flex-1 rounded-lg bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {lobSaving ? "Saving…" : mailConnected ? "Update connection" : "Connect Lob"}
              </button>
              {mailConnected && (
                <button
                  onClick={disconnectLob}
                  disabled={lobSaving}
                  className="rounded-lg border border-red-500/40 px-4 py-2.5 text-sm text-red-400 hover:bg-red-500/10 disabled:opacity-50"
                >
                  Disconnect
                </button>
              )}
            </div>
            <p className="mt-3 text-xs text-slate-500">
              New to Lob? Sign up at lob.com (free Developer plan — no monthly
              fee), grab an API key from the dashboard, and paste it above.
              Postcards run ~$0.77 each and letters ~$0.89 on the Developer
              plan. Start with a test key (starts with{" "}
              <code className="text-slate-400">test_</code>) to try it free.
            </p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900 p-6">
            <div className="mb-4 flex items-center gap-2">
              <span className="text-xl">📱</span>
              <h2 className="text-lg font-semibold">SMS (Twilio)</h2>
            </div>
            <p className="mb-4 text-sm text-slate-400">
              Connect your own Twilio account to send bulk SMS to leads.
              Messaging is billed to{" "}
              <span className="font-semibold text-white">your</span> Twilio
              account — never shared with other users.{" "}
              <span
                className={`font-semibold ${smsConnected ? "text-emerald-400" : "text-amber-400"}`}
              >
                {smsConnected ? "● Connected" : "○ Not connected"}
              </span>
            </p>
            <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-3 py-2.5 text-xs text-amber-200 mb-4">
              ⚠️ US carriers require <span className="font-semibold">A2P 10DLC registration</span> before
              you can send marketing texts. Register your number in the{" "}
              <a
                href="https://console.twilio.com/us1/develop/phone-numbers/manage/regulatory-compliance"
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                Twilio Console → Regulatory Compliance
              </a>
              . Unregistered numbers will have messages blocked or heavily filtered.
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-xs text-slate-500">Twilio Account SID</label>
                <input
                  type="password"
                  value={twilioSid}
                  onChange={(e) => setTwilioSid(e.target.value)}
                  placeholder="ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="text-xs text-slate-500">Twilio Auth Token</label>
                <input
                  type="password"
                  value={twilioToken}
                  onChange={(e) => setTwilioToken(e.target.value)}
                  placeholder={profile?.twilioConfigured ? "Saved — leave blank to keep it" : "Auth token from console.twilio.com"}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="text-xs text-slate-500">Sending phone number</label>
                <input
                  type="tel"
                  value={twilioNumber}
                  onChange={(e) => setTwilioNumber(e.target.value)}
                  placeholder="+12792386596"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm"
                />
              </div>
            </div>
            {twilioMsg && <p className="mt-3 text-sm text-slate-300">{twilioMsg}</p>}
            <div className="mt-4 flex gap-3">
              <button
                onClick={saveTwilioSms}
                disabled={twilioSaving}
                className="flex-1 rounded-lg bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {twilioSaving ? "Saving…" : smsConnected ? "Update connection" : "Connect Twilio"}
              </button>
              {smsConnected && (
                <button
                  onClick={disconnectTwilioSms}
                  disabled={twilioSaving}
                  className="rounded-lg border border-red-500/40 px-4 py-2.5 text-sm text-red-400 hover:bg-red-500/10 disabled:opacity-50"
                >
                  Disconnect
                </button>
              )}
            </div>
            <p className="mt-3 text-xs text-slate-500">
              Find your SID and token at console.twilio.com. Every campaign
              message auto-appends "Reply STOP to opt out", and STOP replies are
              handled automatically. Point your number's "A message comes in"
              webhook to{" "}
              <code className="text-slate-400">https://your-domain.com/api/sms-webhook</code>{" "}
              to enable opt-out handling and delivery tracking.
            </p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900 p-6">
            <div className="mb-4 flex items-center gap-2">
              <span className="text-xl">💳</span>
              <h2 className="text-lg font-semibold">Account</h2>
            </div>
            <div className="space-y-4 text-sm">
              <div>
                <p className="text-slate-500">Name</p>
                <p className="font-medium text-white">{displayName}</p>
              </div>
              <div>
                <p className="text-slate-500">Email</p>
                <p className="font-medium text-white">{user.email}</p>
              </div>
              <div>
                <p className="text-slate-500">Plan</p>
                <p className="font-medium text-emerald-400">Pro</p>
              </div>
            </div>
            <button
              onClick={async () => {
                await signOut();
                router.push("/");
              }}
              className="mt-6 w-full rounded-lg border border-red-500/40 py-2.5 text-sm text-red-400 hover:bg-red-500/10"
            >
              Sign Out
            </button>
          </div>
        </div>

        <div className="mt-8 rounded-xl border border-slate-800 bg-slate-900 p-6">
          <h2 className="mb-2 font-semibold">Your Data</h2>
          <p className="text-sm text-slate-400 leading-relaxed">
            Your leads, buyers, and call history are stored securely in your Supabase
            database with row-level security — each account only ever sees its own data.
            Billing is handled by Stripe.
          </p>
        </div>
      </main>
    </div>
  );
}
