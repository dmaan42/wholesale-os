import { getSupabase } from "./supabase";

/** Lazy Supabase client (throws a clear error if env vars are missing). */
function sb() {
  return getSupabase();
}
import type { Lead, Buyer, LeadStatus } from "./types";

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
  if (error) {
    if (error.code === "PGRST116") return null;
    dbError("Failed to update lead", error);
  }
  return toLead(data as LeadRow);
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
  const { data, error } = await sb()
    .from("buyers")
    .insert({
      user_id,
      name: buyer.name,
      phone: buyer.phone,
      email: buyer.email,
      buy_box: buyer.buyBox,
      preferred_areas: buyer.preferredAreas,
      proof_of_funds: buyer.proofOfFunds,
      notes: buyer.notes,
    })
    .select()
    .single();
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
  stripeCustomerId: string | null;
  subscriptionStatus: string;
  blandApiKey: string | null;
  blandFromNumber: string | null;
  elevenLabsApiKey: string | null;
  elevenLabsAgentId: string | null;
  elevenLabsPhoneNumberId: string | null;
  batchdataApiKey: string | null;
  twilioCallerNumber: string | null;
  resendApiKey: string | null;
  resendFromEmail: string | null;
  resendFromName: string | null;
  businessAddress: string | null;
  lobApiKey: string | null;
  twilioAccountSid: string | null;
  twilioAuthToken: string | null;
  twilioPhoneNumber: string | null;
  createdAt: string;
}

interface ProfileRow {
  id: string;
  email: string | null;
  full_name: string | null;
  stripe_customer_id: string | null;
  subscription_status: string | null;
  bland_api_key: string | null;
  bland_from_number: string | null;
  elevenlabs_api_key: string | null;
  elevenlabs_agent_id: string | null;
  elevenlabs_phone_number_id: string | null;
  batchdata_api_key: string | null;
  resend_api_key: string | null;
  resend_from_email: string | null;
  resend_from_name: string | null;
  business_address: string | null;
  lob_api_key: string | null;
  twilio_account_sid: string | null;
  twilio_auth_token: string | null;
  twilio_phone_number: string | null;
  created_at: string;
}

function toProfile(r: ProfileRow): Profile {
  return {
    id: r.id,
    email: r.email ?? "",
    fullName: r.full_name ?? "",
    stripeCustomerId: r.stripe_customer_id,
    subscriptionStatus: r.subscription_status ?? "",
    blandApiKey: r.bland_api_key,
    blandFromNumber: r.bland_from_number,
    elevenLabsApiKey: (r as any).elevenlabs_api_key ?? null,
    elevenLabsAgentId: (r as any).elevenlabs_agent_id ?? null,
    elevenLabsPhoneNumberId: (r as any).elevenlabs_phone_number_id ?? null,
    batchdataApiKey: r.batchdata_api_key,
    twilioCallerNumber: (r as any).twilio_caller_number ?? null,
    resendApiKey: (r as any).resend_api_key ?? null,
    resendFromEmail: (r as any).resend_from_email ?? null,
    resendFromName: (r as any).resend_from_name ?? null,
    businessAddress: (r as any).business_address ?? null,
    lobApiKey: (r as any).lob_api_key ?? null,
    twilioAccountSid: (r as any).twilio_account_sid ?? null,
    twilioAuthToken: (r as any).twilio_auth_token ?? null,
    twilioPhoneNumber: (r as any).twilio_phone_number ?? null,
    createdAt: r.created_at,
  };
}

export async function getProfile(): Promise<Profile | null> {
  const userId = await requireUserId();
  const { data, error } = await sb()
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .single();
  if (error) return null;
  return toProfile(data as ProfileRow);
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
  const { error } = await sb().from("profiles").update(row).eq("id", userId);
  if (error) dbError("Failed to save Bland keys", error);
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
  return !!(profile?.blandApiKey && profile?.blandFromNumber);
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
  const { error } = await sb().from("profiles").update(row).eq("id", userId);
  if (error) dbError("Failed to save ElevenLabs keys", error);
}

export function elevenLabsConnected(profile: Profile | null): boolean {
  return !!(
    profile?.elevenLabsApiKey &&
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
  const { error } = await sb().from("profiles").update(row).eq("id", userId);
  if (error) dbError("Failed to save Twilio keys", error);
}

export function twilioConnected(profile: Profile | null): boolean {
  return !!(
    profile?.twilioAccountSid &&
    profile?.twilioAuthToken &&
    profile?.twilioCallerNumber
  );
}

/** Save (or clear, with null) the user's own BatchData API key. */
export async function updateBatchDataKey(
  apiKey: string | null
): Promise<void> {
  const userId = await requireUserId();
  const { error } = await sb()
    .from("profiles")
    .update({ batchdata_api_key: apiKey || null })
    .eq("id", userId);
  if (error) dbError("Failed to save BatchData key", error);
}

export function batchdataConnected(profile: Profile | null): boolean {
  return !!profile?.batchdataApiKey;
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
  const { error } = await sb().from("profiles").update(row).eq("id", userId);
  if (error) dbError("Failed to save Resend settings", error);
}

export function resendConnected(profile: Profile | null): boolean {
  return !!profile?.resendApiKey;
}

/** Save (or clear, with null) the user's own Lob API key. */
export async function updateLobKey(
  apiKey: string | null
): Promise<void> {
  const userId = await requireUserId();
  const { error } = await sb()
    .from("profiles")
    .update({ lob_api_key: apiKey })
    .eq("id", userId);
  if (error) dbError("Failed to save Lob key", error);
}

export function lobConnected(profile: Profile | null): boolean {
  return !!profile?.lobApiKey;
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
  const { error } = await sb().from("profiles").update(row).eq("id", userId);
  if (error) dbError("Failed to save Twilio settings", error);
}

export function twilioSmsConnected(profile: Profile | null): boolean {
  return !!profile?.twilioAccountSid && !!profile?.twilioAuthToken;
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
