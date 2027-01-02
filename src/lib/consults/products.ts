/**
 * Consult / OligoScan product catalogue.
 *
 * Kept in code, not the database, because:
 *   - There are only three of them and they're tightly coupled to
 *     routing, pricing, and email templates.
 *   - Stripe line items reference these slugs — a schema drift between
 *     code and DB would be the wrong failure mode.
 *
 * Price model: all-inclusive (same convention as the test catalogue).
 * GST (5%) added at Stripe checkout.
 */

export type ConsultProductSlug = "consult" | "consult_virtual" | "oligoscan";

export interface ConsultProduct {
  slug: ConsultProductSlug;
  name: string;
  tagline: string;
  /** Full price in CAD, pre-GST. */
  price_cad: number;
  duration_minutes: number;
  /** In-person happens at 204 Cougartown Close SW; virtual via Zoom. */
  delivery: "in_person" | "virtual";
  /** Short blurb shown on the /consults product card. */
  blurb: string;
  /** Longer description used on the selection screen + confirmation email. */
  description: string;
}

export const CONSULT_PRODUCTS: Record<ConsultProductSlug, ConsultProduct> = {
  oligoscan: {
    slug: "oligoscan",
    name: "OligoScan + Consult",
    tagline: "90-minute in-person session",
    price_cad: 399,
    duration_minutes: 90,
    delivery: "in_person",
    blurb:
      "Palm spectrometry scan of your intracellular mineral and heavy-metal levels, plus a one-hour consult with Jenna to walk through the results and what to do about them.",
    description:
      "Non-invasive palm scan that measures intracellular levels of magnesium, zinc, selenium, iodine, calcium and others, alongside heavy metals (lead, mercury, aluminium, cadmium, arsenic). The 90-minute appointment includes the scan itself and a one-hour consult to review results in person.",
  },
  consult: {
    slug: "consult",
    name: "Consult — In Person",
    tagline: "60 minutes at Jenna's office",
    price_cad: 249,
    duration_minutes: 60,
    delivery: "in_person",
    blurb:
      "One-hour in-person consultation with Jenna. Best for reviewing recent results, planning what to test next, or working through a specific concern.",
    description:
      "One-hour consultation with Jenna at 204 Cougartown Close SW. Address is emailed after booking. Best for result interpretation, test selection, or follow-up after an earlier appointment.",
  },
  consult_virtual: {
    slug: "consult_virtual",
    name: "Consult — Virtual",
    tagline: "60 minutes over Zoom",
    price_cad: 249,
    duration_minutes: 60,
    delivery: "virtual",
    blurb:
      "One-hour video consultation with Jenna over Zoom. No account or app install needed to join — just a link.",
    description:
      "One-hour Zoom consultation with Jenna. You'll receive a join link by email; no Zoom account needed to attend. Best when travel to the in-person location isn't practical.",
  },
};

export function getConsultProduct(slug: string): ConsultProduct | null {
  return (CONSULT_PRODUCTS as Record<string, ConsultProduct | undefined>)[slug] ?? null;
}

/**
 * All product slugs, in the order shown on the /consults landing page
 * (highest-value first so it frames the anchor for the other two).
 */
export const CONSULT_PRODUCT_ORDER: ConsultProductSlug[] = [
  "oligoscan",
  "consult",
  "consult_virtual",
];
