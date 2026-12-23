import type { Buyer } from "./types";

/**
 * Dispo board matching (Brain Phase 1) — research only.
 *
 * Ranks the user's own buyer list against one deal using the buyer's
 * structured buy box: areas/ZIPs, price range, property types, and
 * whether they take assignments. Nothing here contacts a buyer; it
 * only sorts the list and shows its work, so the user can call the
 * best fits first.
 */

export interface DealForMatch {
  zip: string;
  city: string;
  state: string;
  /** The price the buyer would pay — contract or asking price. */
  price: number;
  arv: number;
  propertyType: string;
}

export interface BuyerMatch {
  buyer: Buyer;
  /** 0-100-ish fit score; higher is a better fit. */
  score: number;
  /** Plain-English reasons for the score, best first. */
  reasons: string[];
  /**
   * Best estimate of what this buyer would pay: their buy-box top
   * price when they gave one, otherwise null (unknown — ask them).
   */
  likelyPay: number | null;
}

function norm(s: string): string {
  return s.trim().toLowerCase();
}

export function matchBuyersForDeal(
  buyers: Buyer[],
  deal: DealForMatch
): BuyerMatch[] {
  const dealZip = deal.zip.trim();
  const dealCity = norm(deal.city);
  const matches: BuyerMatch[] = [];

  for (const buyer of buyers) {
    let score = 0;
    const reasons: string[] = [];

    // --- Area fit -------------------------------------------------
    const areas = (buyer.areas ?? []).map((a) => a.trim()).filter(Boolean);
    const areasText = norm(
      [...areas, buyer.preferredAreas ?? ""].join(" ")
    );
    if (dealZip && areas.some((a) => a === dealZip)) {
      score += 50;
      reasons.push(`Buys in ZIP ${dealZip}`);
    } else if (dealCity && areas.some((a) => norm(a) === dealCity)) {
      score += 40;
      reasons.push(`Buys in ${deal.city}`);
    } else if (
      (dealZip && areasText.includes(dealZip)) ||
      (dealCity && areasText.includes(dealCity))
    ) {
      score += 30;
      reasons.push("Area listed in their buy box");
    }

    // --- Price fit ------------------------------------------------
    const min = buyer.minPrice ?? null;
    const max = buyer.maxPrice ?? null;
    let likelyPay: number | null = max;
    if (deal.price > 0 && (min != null || max != null)) {
      if ((min == null || deal.price >= min) && (max == null || deal.price <= max)) {
        score += 30;
        reasons.push("Price fits their range");
      } else if (max != null && deal.price > max) {
        reasons.push("Above their top price");
      } else {
        reasons.push("Below their minimum");
      }
    }
    // --- Property type fit ----------------------------------------
    const types = (buyer.propertyTypes ?? []).filter(Boolean);
    if (deal.propertyType) {
      if (types.some((t) => norm(t) === norm(deal.propertyType))) {
        score += 20;
        reasons.push(`Buys ${deal.propertyType}`);
      } else if (types.length === 0) {
        score += 5;
        reasons.push("No property-type limit on file");
      }
    }

    // --- Deal mechanics -------------------------------------------
    if (buyer.takesAssignments) {
      score += 10;
      reasons.push("Takes assignments");
    }
    if (buyer.proofOfFunds) {
      score += 5;
      reasons.push("Proof of funds on file");
    }

    matches.push({ buyer, score, reasons, likelyPay });
  }

  return matches.sort((a, b) => b.score - a.score);
}
