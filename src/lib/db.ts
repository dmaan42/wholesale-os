import { getSupabase } from "./supabase";

/** Lazy Supabase client (throws a clear error if env vars are missing). */
function sb() {
  return getSupabase();
}
import type {
  Lead,
  Buyer,
  LeadStatus,
  FollowUpBucket,
  FollowUpTask,
} from "./types";
import { normalizeSignals } from "./distress-signals";

/* ------------------------------------------------------------------ */
/* Row mappers: Supabase uses snake_case, the app uses camelCase.      */
/* ------------------------------------------------------------------ */

interface LeadRow {
  id: string;
  user_id: string;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  owner_name: string | null;
  recipient_type?: string | null;
  phone: string | null;
  email: string | null;
  motivation: string | null;
  distress_reason?: string | null;
  distress_signals?: string[] | null;
  signal_count?: number | null;
  distress_score?: number | null;
  distress_score_verified?: boolean | null;
  follow_up_bucket?: string | null;
  follow_up_stopped_reason?: string | null;
  status: string | null;
  source: string | null;
  arv: number | null;
  repair_estimate: number | null;
  offer_price: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  photo_urls: string[] | null;
  tags: string[] | null;
  latitude: number | string | null;
  longitude: number | string | null;
  captured_at: string | null;
}

interface BuyerRow {
  id: string;
  user_id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  buy_box: string | null;
  preferred_areas: string | null;
  proof_of_funds: boolean | null;
  notes: string | null;
  areas?: string[] | null;
  min_price?: number | null;
  max_price?: number | null;
  property_types?: string[] | null;
  takes_assignments?: boolean | null;
  created_at: string;
}

function toLead(r: LeadRow): Lead {
  return {
    id: r.id,
    address: r.address ?? "",
    city: r.city ?? "",
    state: r.state ?? "",
    zip: r.zip ?? "",
    ownerName: r.owner_name ?? "",
    recipientType:
      r.recipient_type === "agent" || r.recipient_type === "owner"
        ? r.recipient_type
        : "owner",
    phone: r.phone ?? "",
    email: r.email ?? "",
    motivation: r.motivation ?? "",
    distressReason: r.distress_reason ?? "",
    distressSignals: r.distress_signals ?? [],
    signalCount:
      r.signal_count ??
      (Array.isArray(r.distress_signals) ? r.distress_signals.length : 0),
    distressScore: r.distress_score ?? null,
    distressScoreVerified: r.distress_score_verified ?? false,
    followUpBucket: (r.follow_up_bucket as Lead["followUpBucket"]) ?? null,
    followUpStoppedReason: r.follow_up_stopped_reason ?? null,
    status: (r.status as LeadStatus) ?? "new",
    source: r.source ?? "",
    arv: Number(r.arv) || 0,
    repairEstimate: Number(r.repair_estimate) || 0,
    offerPrice: Number(r.offer_price) || 0,
    notes: r.notes ?? "",
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    photoUrls: r.photo_urls ?? [],
    tags: r.tags ?? [],
    latitude: r.latitude == null ? null : Number(r.latitude),
    longitude: r.longitude == null ? null : Number(r.longitude),
    capturedAt: r.captured_at,
  };
}

function toBuyer(r: BuyerRow): Buyer {
  return {
    id: r.id,
    name: r.name ?? "",
    phone: r.phone ?? "",
    email: r.email ?? "",
    buyBox: r.buy_box ?? "",
    preferredAreas: r.preferred_areas ?? "",
    proofOfFunds: r.proof_of_funds ?? false,
    notes: r.notes ?? "",
    areas: r.areas ?? [],
    minPrice: r.min_price == null ? null : Number(r.min_price),
    maxPrice: r.max_price == null ? null : Number(r.max_price),
    propertyTypes: r.property_types ?? [],
    takesAssignments: r.takes_assignments ?? false,
    createdAt: r.created_at,
  };
}

async function requireUserId(): Promise<string> {
  const {
    data: { user },
  } = await sb().auth.getUser();
  if (!user) throw new Error("Not signed in");
  return user.id;
}

function dbError(context: string, error: { message: string; code?: string } | null): never {
  throw new Error(`${context}: ${error?.message ?? "unknown error"}`);
}

/* ------------------------------------------------------------------ */
/* Leads                                                               */
/* ------------------------------------------------------------------ */

export async function getLeads(): Promise<Lead[]> {
  const { data, error } = await sb()
    .from("leads")
    .select("*")
    .order("updated_at", { ascending: false });
  if (error) dbError("Failed to load leads", error);
  return ((data ?? []) as LeadRow[]).map(toLead);
}

export async function addLead(
  lead: Omit<Lead, "id" | "createdAt" | "updatedAt">
): Promise<Lead> {
  const user_id = await requireUserId();
  const insertRow: Record<string, unknown> = {
    user_id,
    address: lead.address,
    city: lead.city,
    state: lead.state,
    zip: lead.zip,
    owner_name: lead.ownerName,
    phone: lead.phone,
    email: lead.email,
    motivation: lead.motivation,
    status: lead.status,
    source: lead.source,
    arv: lead.arv,
    repair_estimate: lead.repairEstimate,
    offer_price: lead.offerPrice,
    notes: lead.notes,
  };
  if (lead.recipientType !== undefined) {
    insertRow.recipient_type = lead.recipientType;
  }
  // Brain Phase 1 fields (migration 019) — included only when set.
  const phase1Keys: string[] = [];
  if (lead.distressSignals !== undefined) {
    insertRow.distress_signals = normalizeSignals(lead.distressSignals);
    phase1Keys.push("distress_signals");
  }
  if (lead.distressScore !== undefined) {
    insertRow.distress_score = lead.distressScore;
    phase1Keys.push("distress_score");
  }
  if (lead.distressScoreVerified !== undefined) {
    insertRow.distress_score_verified = lead.distressScoreVerified;
    phase1Keys.push("distress_score_verified");
  }
  if (lead.followUpBucket !== undefined) {
    insertRow.follow_up_bucket = lead.followUpBucket;
    phase1Keys.push("follow_up_bucket");
  }
  if (lead.followUpStoppedReason !== undefined) {
    insertRow.follow_up_stopped_reason = lead.followUpStoppedReason;
    phase1Keys.push("follow_up_stopped_reason");
  }
  let { data, error } = await sb()
    .from("leads")
    .insert(insertRow)
    .select()
    .single();
  // Pre-migration tolerance (migration 009): if the recipient_type
  // column does not exist yet, retry the same insert without it
  // instead of failing the add.
  if (
    error &&
    insertRow.recipient_type !== undefined &&
    /recipient_type/i.test(error.message || "")
  ) {
    delete insertRow.recipient_type;
    ({ data, error } = await sb()
      .from("leads")
      .insert(insertRow)
      .select()
      .single());
  }
  // Same tolerance for the migration-019 columns.
  if (
    error &&
    phase1Keys.length > 0 &&
    /distress_|signal_count|follow_up_/i.test(error.message || "")
  ) {
    for (const k of phase1Keys) delete insertRow[k];
    ({ data, error } = await sb()
      .from("leads")
      .insert(insertRow)
      .select()
      .single());
  }
  if (error || !data) dbError("Failed to add lead", error);
  return toLead(data as LeadRow);
}

export async function updateLead(
  id: string,
  updates: Partial<Lead>
): Promise<Lead | null> {
  const row: Record<string, unknown> = {};
  if (updates.address !== undefined) row.address = updates.address;
  if (updates.city !== undefined) row.city = updates.city;
  if (updates.state !== undefined) row.state = updates.state;
  if (updates.zip !== undefined) row.zip = updates.zip;
  if (updates.ownerName !== undefined) row.owner_name = updates.ownerName;
  if (updates.recipientType !== undefined)
    row.recipient_type = updates.recipientType;
  if (updates.phone !== undefined) row.phone = updates.phone;
  if (updates.email !== undefined) row.email = updates.email;
  if (updates.motivation !== undefined) row.motivation = updates.motivation;
  if (updates.status !== undefined) row.status = updates.status;
  if (updates.source !== undefined) row.source = updates.source;
  if (updates.arv !== undefined) row.arv = updates.arv;
  if (updates.repairEstimate !== undefined) row.repair_estimate = updates.repairEstimate;
  if (updates.offerPrice !== undefined) row.offer_price = updates.offerPrice;
  if (updates.notes !== undefined) row.notes = updates.notes;
  // Brain Phase 1 fields (migration 019).
  const phase1Keys: string[] = [];
  if (updates.distressSignals !== undefined) {
    row.distress_signals = normalizeSignals(updates.distressSignals);
    phase1Keys.push("distress_signals");
  }
  if (updates.distressScore !== undefined) {
    row.distress_score = updates.distressScore;
    phase1Keys.push("distress_score");
  }
  if (updates.distressScoreVerified !== undefined) {
    row.distress_score_verified = updates.distressScoreVerified;
    phase1Keys.push("distress_score_verified");
  }
  if (updates.followUpBucket !== undefined) {
    row.follow_up_bucket = updates.followUpBucket;
    phase1Keys.push("follow_up_bucket");
  }
  if (updates.followUpStoppedReason !== undefined) {
    row.follow_up_stopped_reason = updates.followUpStoppedReason;
    phase1Keys.push("follow_up_stopped_reason");
  }

  let { data, error } = await sb()
    .from("leads")
    .update(row)
    .eq("id", id)
    .select()
    .single();
  // Pre-migration tolerance (migration 009): if the recipient_type
  // column does not exist yet, retry the same update without it
  // instead of failing the save.
  if (
    error &&
    row.recipient_type !== undefined &&
    /recipient_type/i.test(error.message || "")
  ) {
    delete row.recipient_type;
    ({ data, error } = await sb()
      .from("leads")
      .update(row)
      .eq("id", id)
      .select()
      .single());
  }
  // Same tolerance for the migration-019 columns.
  if (
    error &&
    phase1Keys.length > 0 &&
    /distress_|signal_count|follow_up_/i.test(error.message || "")
  ) {
    for (const k of phase1Keys) delete row[k];
    ({ data, error } = await sb()
      .from("leads")
      .update(row)
      .eq("id", id)
      .select()
      .single());
  }
  if (error) {
    if (error.code === "PGRST116") return null;
    dbError("Failed to update lead", error);
  }
  const saved = toLead(data as LeadRow);
  // Stop rule: a lead that reaches contract (or dies) leaves the
  // follow-up cadence automatically. Best-effort — the follow-up
  // tables may not exist yet on a pre-migration database.
  if (
    updates.status === "under_contract" ||
    updates.status === "assigned" ||
    updates.status === "closed"
  ) {
    stopFollowUps(id, "contract").catch(() => {});
  } else if (updates.status === "dead") {
    stopFollowUps(id, "dead").catch(() => {});
  }
  return saved;
}

export async function deleteLead(id: string): Promise<void> {
  const { error } = await sb().from("leads").delete().eq("id", id);
  if (error) dbError("Failed to delete lead", error);
}

/* ------------------------------------------------------------------ */
/* Buyers                                                              */
/* ------------------------------------------------------------------ */

export async function getBuyers(): Promise<Buyer[]> {
  const { data, error } = await sb()
    .from("buyers")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) dbError("Failed to load buyers", error);
  return ((data ?? []) as BuyerRow[]).map(toBuyer);
}

export async function addBuyer(
  buyer: Omit<Buyer, "id" | "createdAt">
): Promise<Buyer> {
  const user_id = await requireUserId();
  const insertRow: Record<string, unknown> = {
    user_id,
    name: buyer.name,
    phone: buyer.phone,
    email: buyer.email,
    buy_box: buyer.buyBox,
    preferred_areas: buyer.preferredAreas,
    proof_of_funds: buyer.proofOfFunds,
    notes: buyer.notes,
  };
  // Structured buy box (migration 020) — only when provided, with the
  // same pre-migration tolerance as the lead writes.
  const phase1Keys: string[] = [];
  if (buyer.areas !== undefined) {
    insertRow.areas = buyer.areas;
    phase1Keys.push("areas");
  }
  if (buyer.minPrice !== undefined) {
    insertRow.min_price = buyer.minPrice;
    phase1Keys.push("min_price");
  }
  if (buyer.maxPrice !== undefined) {
    insertRow.max_price = buyer.maxPrice;
    phase1Keys.push("max_price");
  }
  if (buyer.propertyTypes !== undefined) {
    insertRow.property_types = buyer.propertyTypes;
    phase1Keys.push("property_types");
  }
  if (buyer.takesAssignments !== undefined) {
    insertRow.takes_assignments = buyer.takesAssignments;
    phase1Keys.push("takes_assignments");
  }
  let { data, error } = await sb()
    .from("buyers")
    .insert(insertRow)
    .select()
    .single();
  if (
    error &&
    phase1Keys.length > 0 &&
    /areas|min_price|max_price|property_types|takes_assignments/i.test(
      error.message || ""
    )
  ) {
    for (const k of phase1Keys) delete insertRow[k];
    ({ data, error } = await sb()
      .from("buyers")
      .insert(insertRow)
      .select()
      .single());
  }
  if (error || !data) dbError("Failed to add buyer", error);
  return toBuyer(data as BuyerRow);
}

export async function deleteBuyer(id: string): Promise<void> {
  const { error } = await sb().from("buyers").delete().eq("id", id);
  if (error) dbError("Failed to delete buyer", error);
}

/* ------------------------------------------------------------------ */
/* Call logs (powers the AI dialer)                                    */
/* ------------------------------------------------------------------ */

export interface CallLog {
  id: string;
  leadId: string | null;
  phone: string;
  direction: string;
  status: string;
  durationSeconds: number;
  recordingUrl: string | null;
  summary: string | null;
  outcome: string | null;
  provider: string | null;
  providerCallId: string | null;
  createdAt: string;
}

interface CallLogRow {
  id: string;
  lead_id: string | null;
  phone: string | null;
  direction: string | null;
  status: string | null;
  duration_seconds: number | null;
  recording_url: string | null;
  summary: string | null;
  outcome: string | null;
  provider: string | null;
  provider_call_id: string | null;
  created_at: string;
}

function toCallLog(r: CallLogRow): CallLog {
  return {
    id: r.id,
    leadId: r.lead_id,
    phone: r.phone ?? "",
    direction: r.direction ?? "outbound",
    status: r.status ?? "initiated",
    durationSeconds: r.duration_seconds ?? 0,
    recordingUrl: r.recording_url,
    summary: r.summary,
    outcome: r.outcome,
    provider: r.provider,
    providerCallId: r.provider_call_id ?? null,
    createdAt: r.created_at,
  };
}

export async function getCallLogs(leadId?: string): Promise<CallLog[]> {
  let q = sb()
    .from("call_logs")
    .select("*")
    .order("created_at", { ascending: false });
  if (leadId) q = q.eq("lead_id", leadId);
  const { data, error } = await q;
  if (error) dbError("Failed to load call logs", error);
  return ((data ?? []) as CallLogRow[]).map(toCallLog);
}

export async function addCallLog(log: {
  leadId?: string | null;
  phone: string;
  status?: string;
  provider?: string;
  providerCallId?: string;
}): Promise<CallLog> {
  const user_id = await requireUserId();
  const { data, error } = await sb()
    .from("call_logs")
    .insert({
      user_id,
      lead_id: log.leadId ?? null,
      phone: log.phone,
      status: log.status ?? "initiated",
      provider: log.provider ?? "",
      provider_call_id: log.providerCallId ?? null,
    })
    .select()
    .single();
  if (error || !data) dbError("Failed to log call", error);
  return toCallLog(data as CallLogRow);
}

export async function updateCallLog(
  id: string,
  updates: Partial<Pick<CallLog, "status" | "durationSeconds" | "recordingUrl" | "summary" | "outcome">>
): Promise<void> {
  const row: Record<string, unknown> = {};
  if (updates.status !== undefined) row.status = updates.status;
  if (updates.durationSeconds !== undefined) row.duration_seconds = updates.durationSeconds;
  if (updates.recordingUrl !== undefined) row.recording_url = updates.recordingUrl;
  if (updates.summary !== undefined) row.summary = updates.summary;
  if (updates.outcome !== undefined) row.outcome = updates.outcome;
  const { error } = await sb().from("call_logs").update(row).eq("id", id);
  if (error) dbError("Failed to update call log", error);
}

/* ------------------------------------------------------------------ */
/* Deal math (pure function, unchanged behavior)                       */
/* ------------------------------------------------------------------ */

export function calculateMAO(
  arv: number,
  repairs: number,
  holding = 3000,
  closing = 5000,
  desiredProfit = 25000
) {
  // Classic MAO = ARV * 0.7 - Repairs - Holding - Closing - Desired Profit
  // Adjusted for wholesale: leave room for buyer profit
  const mao = arv * 0.7 - repairs - holding - closing - desiredProfit;
  return Math.max(0, Math.round(mao));
}

/* ------------------------------------------------------------------ */
/* Campaigns (AI batch dialer)                                         */
/* ------------------------------------------------------------------ */

export interface Campaign {
  id: string;
  name: string;
  vapiCampaignId: string | null;
  status: string;
  totalContacts: number;
  maxConcurrency: number;
  createdAt: string;
  updatedAt: string;
}

interface CampaignRow {
  id: string;
  user_id: string;
  name: string | null;
  vapi_campaign_id: string | null;
  status: string | null;
  total_contacts: number | null;
  max_concurrency: number | null;
  created_at: string;
  updated_at: string;
}

function toCampaign(r: CampaignRow): Campaign {
  return {
    id: r.id,
    name: r.name ?? "",
    vapiCampaignId: r.vapi_campaign_id,
    status: r.status ?? "draft",
    totalContacts: r.total_contacts ?? 0,
    maxConcurrency: r.max_concurrency ?? 1,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export interface CampaignContact {
  id: string;
  campaignId: string;
  leadId: string | null;
  phone: string;
  name: string;
  status: string;
  callLogId: string | null;
  createdAt: string;
}

interface CampaignContactRow {
  id: string;
  campaign_id: string;
  lead_id: string | null;
  phone: string | null;
  name: string | null;
  status: string | null;
  call_log_id: string | null;
  created_at: string;
}

function toCampaignContact(r: CampaignContactRow): CampaignContact {
  return {
    id: r.id,
    campaignId: r.campaign_id,
    leadId: r.lead_id,
    phone: r.phone ?? "",
    name: r.name ?? "",
    status: r.status ?? "queued",
    callLogId: r.call_log_id,
    createdAt: r.created_at,
  };
}

export async function getCampaigns(): Promise<Campaign[]> {
  const { data, error } = await sb()
    .from("campaigns")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) dbError("Failed to load campaigns", error);
  return ((data ?? []) as CampaignRow[]).map(toCampaign);
}

export async function getCampaign(id: string): Promise<Campaign | null> {
  const { data, error } = await sb()
    .from("campaigns")
    .select("*")
    .eq("id", id)
    .single();
  if (error) return null;
  return toCampaign(data as CampaignRow);
}

export async function getCampaignContacts(
  campaignId: string
): Promise<CampaignContact[]> {
  const { data, error } = await sb()
    .from("campaign_contacts")
    .select("*")
    .eq("campaign_id", campaignId)
    .order("created_at", { ascending: true });
  if (error) dbError("Failed to load campaign contacts", error);
  return ((data ?? []) as CampaignContactRow[]).map(toCampaignContact);
}

/* ------------------------------------------------------------------ */
/* Profiles (subscription + per-user Vapi keys)                        */
/* ------------------------------------------------------------------ */

export interface Profile {
  id: string;
  email: string;
  fullName: string;
  subscriptionStatus: string;
  // Secrets never come back to the browser — only "saved or not".
  blandConfigured: boolean;
  blandFromNumber: string | null;
  elevenLabsConfigured: boolean;
  elevenLabsAgentId: string | null;
  elevenLabsPhoneNumberId: string | null;
  batchdataConfigured: boolean;
  twilioCallerNumber: string | null;
  resendConfigured: boolean;
  resendFromEmail: string | null;
  resendFromName: string | null;
  businessAddress: string | null;
  lobConfigured: boolean;
  twilioAccountSid: string | null;
  twilioConfigured: boolean;
  twilioPhoneNumber: string | null;
  createdAt: string;
}

type Configured = Record<string, boolean>;

async function providerSettings(
  init?: RequestInit
): Promise<any> {
  const { data: { session } } = await sb().auth.getSession();
  if (!session) throw new Error("Not signed in");
  const res = await fetch("/api/provider-settings", {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.access_token}`,
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Could not save settings. Please try again.");
  return data;
}

async function saveProviderSettings(updates: Record<string, string | null>) {
  await providerSettings({ method: "POST", body: JSON.stringify({ updates }) });
}

export async function getProfile(): Promise<Profile | null> {
  const { data: { user } } = await sb().auth.getUser();
  if (!user) return null;
  const { data, error } = await sb()
    .from("profiles")
    .select(
      "id, email, full_name, subscription_status, created_at, bland_from_number, elevenlabs_agent_id, elevenlabs_phone_number_id, twilio_account_sid, twilio_caller_number, twilio_phone_number, resend_from_email, resend_from_name, business_address"
    )
    .eq("id", user.id)
    .single();
  if (error || !data) return null;
  const configured: Configured = await providerSettings()
    .then((d) => d.configured ?? {})
    .catch(() => ({}));
  const r = data as any;
  return {
    id: r.id,
    // Verified auth email, never a user-editable profile field.
    email: user.email ?? "",
    fullName: r.full_name ?? "",
    subscriptionStatus: r.subscription_status ?? "",
    blandConfigured: !!configured.bland,
    blandFromNumber: r.bland_from_number ?? null,
    elevenLabsConfigured: !!configured.elevenlabs,
    elevenLabsAgentId: r.elevenlabs_agent_id ?? null,
    elevenLabsPhoneNumberId: r.elevenlabs_phone_number_id ?? null,
    batchdataConfigured: !!configured.batchdata,
    twilioCallerNumber: r.twilio_caller_number ?? null,
    resendConfigured: !!configured.resend,
    resendFromEmail: r.resend_from_email ?? null,
    resendFromName: r.resend_from_name ?? null,
    businessAddress: r.business_address ?? null,
    lobConfigured: !!configured.lob,
    twilioAccountSid: r.twilio_account_sid ?? null,
    twilioConfigured: !!configured.twilio,
    twilioPhoneNumber: r.twilio_phone_number ?? null,
    createdAt: r.created_at,
  };
}

/** Save (or clear, with nulls) the user's own Bland credentials. */
export async function updateBlandKeys(keys: {
  apiKey?: string | null;
  fromNumber?: string | null;
}): Promise<void> {
  const userId = await requireUserId();
  const row: Record<string, string | null> = {};
  if (keys.apiKey !== undefined) row.bland_api_key = keys.apiKey || null;
  if (keys.fromNumber !== undefined)
    row.bland_from_number = keys.fromNumber || null;
  await saveProviderSettings(row);
}

const TRIAL_DAYS = 14;

/**
 * Whether the user may access the app: active/trialing subscription, or
 * still inside the 14-day free trial (and not canceled/past_due/unpaid).
 * The founder (NEXT_PUBLIC_FOUNDER_EMAIL) always has access and never
 * pays themselves a subscription.
 */
export function hasActiveAccess(profile: Profile | null): boolean {
  if (!profile) return false;
  const founderEmail = (process.env.NEXT_PUBLIC_FOUNDER_EMAIL || "")
    .trim()
    .toLowerCase();
  if (founderEmail && (profile.email || "").toLowerCase() === founderEmail)
    return true;
  const s = (profile.subscriptionStatus || "").toLowerCase();
  if (s === "active" || s === "trialing") return true;
  if (s === "canceled" || s === "cancelled" || s === "past_due" || s === "unpaid")
    return false;
  const ageMs = Date.now() - new Date(profile.createdAt).getTime();
  return ageMs < TRIAL_DAYS * 24 * 3600 * 1000;
}

export function blandConnected(profile: Profile | null): boolean {
  return !!(profile?.blandConfigured && profile?.blandFromNumber);
}

/** Save (or clear, with nulls) the user's own ElevenLabs credentials. */
export async function updateElevenLabsKeys(keys: {
  apiKey?: string | null;
  agentId?: string | null;
  phoneNumberId?: string | null;
}): Promise<void> {
  const userId = await requireUserId();
  const row: Record<string, string | null> = {};
  if (keys.apiKey !== undefined)
    row.elevenlabs_api_key = keys.apiKey || null;
  if (keys.agentId !== undefined)
    row.elevenlabs_agent_id = keys.agentId || null;
  if (keys.phoneNumberId !== undefined)
    row.elevenlabs_phone_number_id = keys.phoneNumberId || null;
  await saveProviderSettings(row);
}

export function elevenLabsConnected(profile: Profile | null): boolean {
  return !!(
    profile?.elevenLabsConfigured &&
    profile?.elevenLabsAgentId &&
    profile?.elevenLabsPhoneNumberId
  );
}

/** Save (or clear, with nulls) the user's own Twilio credentials for the
 * own dialer (migration 008 columns). */
export async function updateTwilioKeys(keys: {
  accountSid?: string | null;
  authToken?: string | null;
  callerNumber?: string | null;
}): Promise<void> {
  const userId = await requireUserId();
  const row: Record<string, string | null> = {};
  if (keys.accountSid !== undefined)
    row.twilio_account_sid = keys.accountSid || null;
  if (keys.authToken !== undefined)
    row.twilio_auth_token = keys.authToken || null;
  if (keys.callerNumber !== undefined)
    row.twilio_caller_number = keys.callerNumber || null;
  await saveProviderSettings(row);
}

export function twilioConnected(profile: Profile | null): boolean {
  return !!(
    profile?.twilioAccountSid &&
    profile?.twilioConfigured &&
    profile?.twilioCallerNumber
  );
}

/** Save (or clear, with null) the user's own BatchData API key. */
export async function updateBatchDataKey(
  apiKey: string | null
): Promise<void> {
  const userId = await requireUserId();
  await saveProviderSettings({ batchdata_api_key: apiKey || null });
}

export function batchdataConnected(profile: Profile | null): boolean {
  return !!profile?.batchdataConfigured;
}

/** Save the user's own Resend email settings (key, from address, business address). */
export async function updateResendSettings(settings: {
  apiKey?: string | null;
  fromEmail?: string | null;
  fromName?: string | null;
  businessAddress?: string | null;
}): Promise<void> {
  const userId = await requireUserId();
  const row: Record<string, string | null> = {};
  if (settings.apiKey !== undefined) row.resend_api_key = settings.apiKey || null;
  if (settings.fromEmail !== undefined)
    row.resend_from_email = settings.fromEmail || null;
  if (settings.fromName !== undefined)
    row.resend_from_name = settings.fromName || null;
  if (settings.businessAddress !== undefined)
    row.business_address = settings.businessAddress || null;
  await saveProviderSettings(row);
}

export function resendConnected(profile: Profile | null): boolean {
  return !!profile?.resendConfigured;
}

/** Save (or clear, with null) the user's own Lob API key. */
export async function updateLobKey(
  apiKey: string | null
): Promise<void> {
  const userId = await requireUserId();
  await saveProviderSettings({ lob_api_key: apiKey });
}

export function lobConnected(profile: Profile | null): boolean {
  return !!profile?.lobConfigured;
}

/** Save (or clear, with nulls) the user's own Twilio SMS credentials. */
export async function updateTwilioSmsSettings(settings: {
  accountSid?: string | null;
  authToken?: string | null;
  phoneNumber?: string | null;
}): Promise<void> {
  const userId = await requireUserId();
  const row: Record<string, string | null> = {};
  if (settings.accountSid !== undefined)
    row.twilio_account_sid = settings.accountSid || null;
  if (settings.authToken !== undefined)
    row.twilio_auth_token = settings.authToken || null;
  if (settings.phoneNumber !== undefined)
    row.twilio_phone_number = settings.phoneNumber || null;
  await saveProviderSettings(row);
}

export function twilioSmsConnected(profile: Profile | null): boolean {
  return !!profile?.twilioAccountSid && !!profile?.twilioConfigured;
}

export interface SkipTraceUsage {
  traces: number;
  costCents: number;
}

/** Client-side read of this month's skip-trace usage (RLS-scoped). */
export async function getSkipTraceUsageThisMonth(): Promise<SkipTraceUsage> {
  const userId = await requireUserId();
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  const { data, error } = await sb()
    .from("skip_trace_usage")
    .select("cost_cents")
    .eq("user_id", userId)
    .gte("created_at", monthStart.toISOString());
  if (error) return { traces: 0, costCents: 0 };
  return {
    traces: data?.length ?? 0,
    costCents: (data ?? []).reduce(
      (sum, r) => sum + ((r.cost_cents as number) || 0),
      0
    ),
  };
}

/** @deprecated Use blandConnected instead. Kept for backwards compat. */
export const vapiConnected = blandConnected;

/* ------------------------------------------------------------------ */
/* Follow-up cadence (Brain Phase 1)                                   */
/*                                                                     */
/* Tasks only: a plan creates call/mail to-dos on a weekly rhythm.     */
/* Nothing here sends a call, text or email — the user works the       */
/* list by hand. Stop rules: a reply, an opt-out, a signed contract    */
/* or a dead lead cancels everything still pending.                    */
/* ------------------------------------------------------------------ */

interface FollowUpTaskRow {
  id: string;
  lead_id: string;
  kind: string | null;
  due_date: string;
  note: string | null;
  status: string | null;
  outcome: string | null;
  created_at: string;
  completed_at: string | null;
}

function toFollowUpTask(r: FollowUpTaskRow): FollowUpTask {
  return {
    id: r.id,
    leadId: r.lead_id,
    kind: r.kind === "mail" ? "mail" : "call",
    dueDate: r.due_date,
    note: r.note ?? "",
    status: (r.status as FollowUpTask["status"]) ?? "pending",
    outcome: r.outcome,
    createdAt: r.created_at,
    completedAt: r.completed_at,
  };
}

export async function getFollowUpTasks(
  leadId?: string
): Promise<FollowUpTask[]> {
  let q = sb()
    .from("follow_up_tasks")
    .select("*")
    .order("due_date", { ascending: true });
  if (leadId) q = q.eq("lead_id", leadId);
  const { data, error } = await q;
  if (error) dbError("Failed to load follow-up tasks", error);
  return ((data ?? []) as FollowUpTaskRow[]).map(toFollowUpTask);
}

/** Day offsets for an 8-touch weekly cadence (call and mail alternate). */
const FOLLOW_UP_DAY_OFFSETS = [2, 9, 16, 23, 30, 37, 44, 51];

function followUpNote(kind: "call" | "mail", bucket: FollowUpBucket): string {
  const why =
    bucket === "price_too_high"
      ? "They liked it but the price was too high — check whether anything changed."
      : bucket === "needs_time"
        ? "They needed more time — check in like you promised."
        : "They went quiet — one more try to reach them.";
  return kind === "call" ? `Follow-up call. ${why}` : `Follow-up letter. ${why}`;
}

/**
 * Start (or restart) the follow-up cadence for a lead: cancels any
 * pending tasks, stamps the bucket on the lead, and lays out eight
 * weekly touches alternating call / mail, starting with a call.
 */
export async function generateFollowUpPlan(
  leadId: string,
  bucket: FollowUpBucket
): Promise<FollowUpTask[]> {
  const user_id = await requireUserId();
  await sb()
    .from("follow_up_tasks")
    .update({ status: "canceled" })
    .eq("lead_id", leadId)
    .eq("status", "pending");
  await sb()
    .from("leads")
    .update({ follow_up_bucket: bucket, follow_up_stopped_reason: null })
    .eq("id", leadId);

  const today = new Date();
  const rows = FOLLOW_UP_DAY_OFFSETS.map((offset, i) => {
    const kind = i % 2 === 0 ? "call" : "mail";
    const due = new Date(today);
    due.setDate(due.getDate() + offset);
    return {
      user_id,
      lead_id: leadId,
      kind,
      due_date: due.toISOString().slice(0, 10),
      note: followUpNote(kind, bucket),
      status: "pending",
    };
  });
  const { data, error } = await sb()
    .from("follow_up_tasks")
    .insert(rows)
    .select();
  if (error) dbError("Failed to create follow-up plan", error);
  return ((data ?? []) as FollowUpTaskRow[]).map(toFollowUpTask);
}

/**
 * Cancel every pending task for a lead and record why the cadence
 * stopped ('replied' | 'opt_out' | 'contract' | 'dead' | 'manual').
 */
export async function stopFollowUps(
  leadId: string,
  reason: string
): Promise<void> {
  const { error } = await sb()
    .from("follow_up_tasks")
    .update({ status: "canceled" })
    .eq("lead_id", leadId)
    .eq("status", "pending");
  if (error) dbError("Failed to stop follow-ups", error);
  await sb()
    .from("leads")
    .update({ follow_up_stopped_reason: reason })
    .eq("id", leadId);
}

/**
 * Mark one task done (or skipped). Recording a reply or an opt-out
 * stops the rest of the cadence for that lead, per the stop rules.
 */
export async function completeFollowUpTask(
  taskId: string,
  outcome: "done" | "no_answer" | "replied" | "opt_out" | "skipped"
): Promise<void> {
  const { data, error } = await sb()
    .from("follow_up_tasks")
    .update({
      status: outcome === "skipped" ? "skipped" : "done",
      outcome,
      completed_at: new Date().toISOString(),
    })
    .eq("id", taskId)
    .select("lead_id")
    .single();
  if (error || !data) dbError("Failed to update follow-up task", error);
  if (outcome === "replied" || outcome === "opt_out") {
    await stopFollowUps(data.lead_id as string, outcome);
  }
}
