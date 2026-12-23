export type LeadStatus =
  | "new"
  | "contacted"
  | "qualified"
  | "offer_made"
  | "under_contract"
  | "assigned"
  | "closed"
  | "dead";

export interface Lead {
  id: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  ownerName: string;
  /** Who the dialer is calling for this lead: the property owner
   * (default) or the listing agent. Agents get a different greeting
   * and seller-directed questions (see own-agent.ts). */
  recipientType?: "owner" | "agent";
  phone: string;
  email: string;
  motivation: string;
  distressReason?: string;
  /** Canonical distress-signal ids (see lib/distress-signals.ts). */
  distressSignals?: string[];
  /** Super-stack score: how many distinct distress signals this lead carries. */
  signalCount?: number;
  /**
   * Per-property distress score, 0-100, from photo/record review.
   * Null until someone scores the property. `distressScoreVerified`
   * marks a score a person actually checked against the property —
   * the per-property verification that pull-level filters can't give.
   */
  distressScore?: number | null;
  distressScoreVerified?: boolean;
  /** Why a live lead is being followed up (Brain Phase 1 cadence). */
  followUpBucket?: FollowUpBucket | null;
  /** Set when follow-ups stopped: replied / opt_out / contract / dead / manual. */
  followUpStoppedReason?: string | null;
  status: LeadStatus;
  source: string;
  arv: number;
  repairEstimate: number;
  offerPrice: number;
  notes: string;
  createdAt: string;
  updatedAt: string;
  // Driving-for-Dollars capture fields (optional; present on drive leads).
  photoUrls?: string[];
  tags?: string[];
  latitude?: number | null;
  longitude?: number | null;
  capturedAt?: string | null;
}

export interface Buyer {
  id: string;
  name: string;
  phone: string;
  email: string;
  buyBox: string;
  preferredAreas: string;
  proofOfFunds: boolean;
  notes: string;
  createdAt: string;
  /** Structured buy box (Brain Phase 1) — powers Dispo matching. */
  areas?: string[];
  minPrice?: number | null;
  maxPrice?: number | null;
  propertyTypes?: string[];
  takesAssignments?: boolean;
}

export type FollowUpBucket = "price_too_high" | "needs_time" | "ghost";

export const FOLLOW_UP_BUCKETS: { id: FollowUpBucket; label: string }[] = [
  { id: "price_too_high", label: "Price too high" },
  { id: "needs_time", label: "Needs more time" },
  { id: "ghost", label: "Went quiet (ghost)" },
];

export type FollowUpTaskKind = "call" | "mail";
export type FollowUpTaskStatus = "pending" | "done" | "skipped" | "canceled";

export interface FollowUpTask {
  id: string;
  leadId: string;
  kind: FollowUpTaskKind;
  dueDate: string;
  note: string;
  status: FollowUpTaskStatus;
  outcome: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface DealAnalysis {
  address: string;
  arv: number;
  repairs: number;
  holdingCosts: number;
  closingCosts: number;
  desiredProfit: number;
  assignmentFee: number;
  mao: number;
  offerPrice: number;
}

export const PIPELINE_STAGES: { id: LeadStatus; label: string; color: string }[] = [
  { id: "new", label: "New Leads", color: "bg-blue-500" },
  { id: "contacted", label: "Contacted", color: "bg-indigo-500" },
  { id: "qualified", label: "Qualified", color: "bg-purple-500" },
  { id: "offer_made", label: "Offer Made", color: "bg-yellow-500" },
  { id: "under_contract", label: "Under Contract", color: "bg-orange-500" },
  { id: "assigned", label: "Assigned", color: "bg-emerald-500" },
  { id: "closed", label: "Closed", color: "bg-green-600" },
  { id: "dead", label: "Dead", color: "bg-gray-400" },
];
