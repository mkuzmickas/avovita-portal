import type { VisitFees } from "./types";

export type VisitZone = "zone1" | "zone2" | "unserved";

// ─── Postal-code zone classification ──────────────────────────────────────
//
// Pricing model (Mike, Dec 2026 — all-inclusive):
//   Zone 1 — Calgary proper: $0 at checkout. The FloLabs collection cost
//            is baked into every test's catalogue price via migration
//            058's +$95 uplift, so a Calgary cart carries no separate
//            fee line.
//   Zone 2 — Surrounding areas (Airdrie, Cochrane, Okotoks, Chestermere):
//            $49 extended-range surcharge at checkout. Still rides on
//            this module because the postal code isn't known until the
//            customer types their collection address in Step 3.
//   Unserved — everywhere else: block the user, show a support CTA.
//
// No per-additional-person charge. One phlebotomist, one trip, one or
// two draws — same economics as before. The $85/additional-test
// discount in totals.ts is what accounts for the shared collection
// across tests.

const ZONE1_FSAS = new Set([
  "T1Y", "T1Z",
  "T2A", "T2B", "T2C", "T2E", "T2G", "T2H", "T2J", "T2K", "T2L",
  "T2M", "T2N", "T2P", "T2R", "T2S", "T2T", "T2V", "T2W", "T2X",
  "T2Y", "T2Z",
  "T3A", "T3B", "T3C", "T3E", "T3G", "T3H", "T3J", "T3K", "T3L",
  "T3M", "T3N", "T3P", "T3R", "T3S", "T3Z",
]);

const ZONE2_FSAS = new Set([
  "T1S", // Okotoks
  "T1X", // Chestermere
  "T4A", // Airdrie
  "T4B", // Airdrie
  "T4C", // Cochrane
]);

/**
 * Extracts the FSA (first three characters, uppercase, no spaces) from a
 * raw postal-code string. Returns null if we can't pull three characters.
 */
export function extractFsa(postalCode: string | null | undefined): string | null {
  if (!postalCode) return null;
  const cleaned = postalCode.toUpperCase().replace(/\s+/g, "");
  if (cleaned.length < 3) return null;
  return cleaned.slice(0, 3);
}

export function classifyPostalZone(
  postalCode: string | null | undefined
): VisitZone {
  const fsa = extractFsa(postalCode);
  if (!fsa) return "unserved";
  if (ZONE1_FSAS.has(fsa)) return "zone1";
  if (ZONE2_FSAS.has(fsa)) return "zone2";
  return "unserved";
}

/**
 * Computes the FloLabs home visit fee for a single collection address.
 *
 * Zone is derived from the collection postal code. Callers that don't have
 * a postal code yet (e.g. the admin quote builder before an address is
 * entered) pass null and receive the Zone 1 default — pricing is finalised
 * once the real postal code is entered, and the server re-validates.
 *
 * For an "unserved" postal code we still return a fee shape so the summary
 * can render, but the parent UI is expected to block the Continue button
 * using `zone === "unserved"`.
 */
export function computeVisitFees(
  personCount: number,
  postalCode?: string | null
): VisitFees & { zone: VisitZone; postal_code: string | null } {
  const zone = classifyPostalZone(postalCode);

  // Zone 1 (Calgary): the base collection is baked into every test
  // price by migration 058 — no visit-fee line at checkout.
  // Zone 2 (extended range): $49 surcharge is still address-dependent
  // so it rides at checkout. Env var kept for operational override.
  const zone1Base = 0;
  const zone2Base = Number(
    process.env.NEXT_PUBLIC_EXTENDED_RANGE_SURCHARGE_CAD ?? 49
  );
  const additionalRate = 0;

  // Unserved postal codes surface the zone1 shape — the UI still
  // blocks Continue via the zone === "unserved" check.
  const base = zone === "zone2" ? zone2Base : zone1Base;
  const additionalCount = Math.max(0, personCount - 1);
  const total = base + additionalCount * additionalRate;

  return {
    base_fee: base,
    additional_fee_per_person: additionalRate,
    additional_person_count: additionalCount,
    total,
    zone,
    postal_code: postalCode ?? null,
  };
}
