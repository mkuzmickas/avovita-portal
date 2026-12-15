"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCart } from "@/components/cart/CartContext";
import { OrgAwareHeader } from "@/components/org/OrgAwareHeader";
import { CheckoutProgress } from "./CheckoutProgress";
import { CheckoutCartSummary } from "./CheckoutCartSummary";
import { Step1People } from "./Step1People";
import {
  Step2AssignTests,
  type PersonAssignmentEntry,
} from "./Step2AssignTests";
import { Step3CollectionDetails } from "./Step3CollectionDetails";
import { Step4Review } from "./Step4Review";
import { SupplementFulfillmentStep } from "./SupplementFulfillmentStep";
import {
  VitalityCheckModal,
  type VitalityOptionHydrated,
} from "./VitalityCheckModal";
import {
  VITALITY_CHECK_ENABLED,
  cartHasVitalityCheck,
  shouldOfferVitalityCheck,
} from "@/lib/promo/vitalityCheck";
import { computeVisitFees } from "@/lib/checkout/visit-fees";
import { computeKitServiceFee } from "@/lib/checkout/kit-service-fee";
import { reconcileAssignments } from "@/lib/checkout/reconcileAssignments";
import { useAnalytics } from "@/lib/analytics/useAnalytics";
import type { SupplementFulfillment, SupplementShippingAddress } from "@/types/supplements";
import type {
  CheckoutPerson,
  CollectionAddress,
  RepresentativeBlock,
} from "@/lib/checkout/types";

interface CheckoutClientProps {
  /** Authenticated account id, or null for guest checkout. */
  accountUserId: string | null;
  /** Authenticated email, used to skip account creation if logged in. */
  accountEmail: string | null;
  /** Show supplement fulfillment step between address and review. */
  showSupplementFulfillmentStep?: boolean;
  /** Show resource download notice on success page. */
  showResourceSuccessNotice?: boolean;
}

const STORAGE_KEY = "avovita-checkout-v1";

export type OrderMode = "self" | "caregiver";

const BLANK_REPRESENTATIVE: RepresentativeBlock = {
  first_name: "",
  last_name: "",
  email: "",
  phone: "",
  relationship: "power_of_attorney",
  poa_confirmed: false,
};

interface PersistedCheckoutState {
  personCount: number;
  assignments: PersonAssignmentEntry[];
  persons: CheckoutPerson[];
  collectionAddress: CollectionAddress;
  step: number;
  orderMode?: OrderMode;
  representative?: RepresentativeBlock;
  isOutOfTown?: boolean;
  /** Persisted so a client who accepts a quote (clears cart, lands on
   *  /checkout, gets items + manual discount) can navigate away (to
   *  /tests to add another test, back to /portal, log in, etc.) and
   *  return to /checkout WITHOUT the ?quote= URL param still in place.
   *  Without this, appliedQuoteNumber and quoteDiscountCad reset to
   *  null / 0 on remount — the cart items are retained (CartContext
   *  has its own localStorage) but the "Additional discount (quote
   *  AVO-...)" line vanishes from totals, and the Step 4 → Stripe
   *  POST omits `quote_number`, so the server never re-applies the
   *  discount either. */
  appliedQuoteNumber?: string | null;
  quoteDiscountCad?: number;
}

function defaultPersons(count: number): CheckoutPerson[] {
  return Array.from({ length: count }, (_, i) => ({
    index: i,
    is_account_holder: i === 0,
    first_name: "",
    last_name: "",
    date_of_birth: "",
    biological_sex: "",
    relationship: i === 0 ? "account_holder" : null,
    consent_acknowledged: i === 0,
  }));
}

const defaultAddress: CollectionAddress = {
  postal_code: "",
  // Legacy fields kept as empty strings for downstream compatibility
  // (webhook / materialise / invoice PDF still expect the property to
  // exist, they just accept "" now). Full address is collected by
  // FloLabs when the customer books their collection slot.
  address_line1: "",
  address_line2: "",
  city: "",
  province: "AB",
};

export function CheckoutClient({
  accountUserId,
  accountEmail: _accountEmail,
  showSupplementFulfillmentStep = false,
  showResourceSuccessNotice: _showResourceSuccessNotice = false,
}: CheckoutClientProps) {
  void _accountEmail;
  void _showResourceSuccessNotice;
  const router = useRouter();
  const {
    cart,
    hydrated,
    addItem,
    removeItem,
    clearCart,
    setVitalityCheck,
  } = useCart();
  const { trackEvent } = useAnalytics();
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [appliedQuoteNumber, setAppliedQuoteNumber] = useState<string | null>(null);
  // Admin-entered additional discount carried from an accepted quote.
  // Resolved to CAD dollars by /api/quotes/[number]; applied here and
  // verified server-side in /api/stripe/checkout via the same lookup.
  const [quoteDiscountCad, setQuoteDiscountCad] = useState(0);

  const [step, setStep] = useState(1);
  const [personCount, setPersonCount] = useState(1);
  const [persons, setPersons] = useState<CheckoutPerson[]>(defaultPersons(1));

  // Vitality Check promo — hydrated options, modal state, "already
  // dismissed this session" tracking so the popup fires at most once
  // per step 1 entry. See src/lib/promo/vitalityCheck.ts for config.
  const [vitalityOptions, setVitalityOptions] = useState<
    VitalityOptionHydrated[] | null
  >(null);
  const [vitalityModal, setVitalityModal] = useState<
    "nudge" | "picker" | null
  >(null);
  const vitalityDismissedRef = useRef(false);
  // Outcome persisted on orders.vitality_check_outcome. Starts
  // "not_offered"; flips to "dismissed" when the picker is closed
  // without a pick, "claimed" the moment the client picks an option.
  // Nudge dismissal still records as "not_offered" since the nudge
  // isn't the actual offer (just an invitation to qualify first).
  const [vitalityOutcome, setVitalityOutcome] = useState<
    "not_offered" | "dismissed" | "claimed"
  >("not_offered");
  useEffect(() => {
    if (!VITALITY_CHECK_ENABLED) return;
    if (vitalityOptions !== null) return;
    fetch("/api/promo/vitality-check")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.enabled && Array.isArray(data.options)) {
          setVitalityOptions(data.options as VitalityOptionHydrated[]);
        } else {
          setVitalityOptions([]);
        }
      })
      .catch(() => setVitalityOptions([]));
  }, [vitalityOptions]);
  useEffect(() => {
    if (!VITALITY_CHECK_ENABLED) return;
    if (!hydrated || vitalityOptions === null) return;
    if (vitalityOptions.length === 0) return;
    if (vitalityDismissedRef.current) return;
    if (step !== 1) return;
    if (cartHasVitalityCheck(cart)) return;
    // Pilot scope: promo only on test-only carts. Mixed carts route
    // through /api/stripe/checkout-unified which isn't wired for the
    // zero-price promo line yet — adding the modal there would silently
    // bill the "free" test at full price.
    const hasNonTest = cart.some((i) => i.line_type !== "test");
    if (hasNonTest) return;
    if (shouldOfferVitalityCheck(cart)) {
      setVitalityModal("picker");
    }
    // Nudge path removed Dec 2026 — the modal nudge only ever fired on
    // Step 1 of /checkout (after the customer had already left the
    // catalogue). The inline VitalityCheckNudgeCard in CartBar +
    // CheckoutCartSummary surfaces the 1-test prompt while the
    // decision is still live and non-interrupting; see Vitality
    // Check "turn reward into lever" spec.
  }, [hydrated, vitalityOptions, step, cart]);
  const [assignments, setAssignments] = useState<PersonAssignmentEntry[]>([]);
  const [collectionAddress, setCollectionAddress] =
    useState<CollectionAddress>(defaultAddress);
  // Out-of-town toggle on Step 3. When true, the address form is
  // hidden and Step 3 renders a contact-us gate that blocks the
  // customer from advancing to payment — OOT collections are
  // coordinated case-by-case over email.
  const [isOutOfTown, setIsOutOfTown] = useState(false);
  // Stash whatever the customer typed before switching to out-of-town
  // so we can restore it if they switch back, matching the existing
  // snapshot-and-restore pattern used elsewhere on this step.
  const [savedAddress, setSavedAddress] = useState<CollectionAddress | null>(
    null,
  );
  const [restored, setRestored] = useState(false);
  const [orderMode, setOrderMode] = useState<OrderMode>("self");
  const [representative, setRepresentative] = useState<RepresentativeBlock>(
    BLANK_REPRESENTATIVE
  );
  // Permission-to-order acknowledgement — captured on Step 1 whenever
  // the order is on behalf of someone other than the account holder
  // (mode picks "Myself and someone else" or "Someone else"). Persisted
  // downstream so it's an auditable record, not just a UI gate.
  const [permissionAcknowledged, setPermissionAcknowledged] = useState(false);
  // Supplement fulfillment state — only used when showSupplementFulfillmentStep
  const [suppFulfillment, setSuppFulfillment] =
    useState<SupplementFulfillment | null>(null);
  const [suppShippingAddress, setSuppShippingAddress] =
    useState<SupplementShippingAddress | null>(null);

  // Org tagging — when the user arrived via /org/[slug]/checkout the
  // server redirect drops org_slug into the query string. We persist it
  // to localStorage so any in-flight cart from the same browser session
  // keeps its org affinity even if the user wanders out and back.
  const searchParams = useSearchParams();
  useEffect(() => {
    if (typeof window === "undefined") return;
    const fromQuery = searchParams.get("org_slug");
    if (fromQuery) {
      try {
        window.localStorage.setItem("avovita-org-slug", fromQuery);
      } catch {
        /* ignore */
      }
    }
  }, [searchParams]);

  // Accept-quote deep link: /checkout?quote=AVO-YYYY-NNNN pre-populates
  // the cart from the quote's lines. Validates expiry + status server-
  // side; on failure the checkout still renders, with a friendly banner.
  useEffect(() => {
    if (!hydrated) return;
    const quoteNumber = searchParams.get("quote");
    if (!quoteNumber) return;
    // Guard: only apply once per quote per mount.
    if (appliedQuoteNumber === quoteNumber) return;

    let cancelled = false;
    setQuoteLoading(true);
    setQuoteError(null);
    (async () => {
      try {
        const res = await fetch(
          `/api/quotes/${encodeURIComponent(quoteNumber)}`
        );
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) {
          setQuoteError(
            data.error ?? "This quote is no longer available."
          );
          return;
        }
        type QuoteItem = {
          test_id: string;
          test_name: string;
          sku: string | null;
          lab_name: string;
          price_cad: number;
        };
        type QuoteCustomLine = {
          description: string;
          amount_cad: number;
        };
        const items = (data.items ?? []) as QuoteItem[];
        const customLines = (data.custom_lines ?? []) as QuoteCustomLine[];
        if (items.length === 0 && customLines.length === 0) {
          setQuoteError("This quote has no tests attached.");
          return;
        }
        clearCart();
        // Each quote line becomes its own cart row, even when two lines
        // share the same test_id (e.g. one quote for two people who each
        // get the same panel). instance_id is the per-row dedup key so
        // commitAdd doesn't collapse duplicates. Index suffix keeps the
        // id stable across re-acceptance of the same quote.
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          addItem({
            line_type: "test" as const,
            instance_id: `${quoteNumber}-line-${i}`,
            test_id: it.test_id,
            test_name: it.test_name,
            sku: it.sku,
            lab_name: it.lab_name,
            price_cad: it.price_cad,
            quantity: 1,
          });
        }
        // Quote custom lines → cart custom items. Stable ids keyed on
        // quote number + index so re-accepting the same quote doesn't
        // duplicate. Notes are NOT in the public /api/quotes/[number]
        // response (admin-only), so they don't appear here either —
        // the webhook hydrates them from the original quote row.
        for (let i = 0; i < customLines.length; i++) {
          const c = customLines[i];
          addItem({
            line_type: "custom" as const,
            custom_id: `${quoteNumber}-${i}`,
            description: c.description,
            price_cad: Number(c.amount_cad),
            quantity: 1,
          });
        }
        const rawDiscount = Number(data.manual_discount_cad);
        setQuoteDiscountCad(
          Number.isFinite(rawDiscount) && rawDiscount > 0 ? rawDiscount : 0
        );
        // Pre-populate person count + collection city from the quote so
        // the home-visit fee preview matches the emailed quote the moment
        // the customer lands in checkout.
        const quotedPersonCount = Number(data.person_count);
        if (Number.isFinite(quotedPersonCount) && quotedPersonCount >= 1) {
          const clamped = Math.min(6, Math.max(1, quotedPersonCount));
          setPersonCount(clamped);
          setPersons((prev) => {
            const next = defaultPersons(clamped);
            for (let i = 0; i < clamped; i++) {
              if (prev[i])
                next[i] = {
                  ...next[i],
                  ...prev[i],
                  index: i,
                  is_account_holder: i === 0,
                };
              if (i === 0) {
                next[i].relationship = "account_holder";
                next[i].consent_acknowledged = true;
                next[i].is_account_holder = true;
              }
            }
            return next;
          });
        }
        if (typeof data.collection_city === "string" && data.collection_city) {
          setCollectionAddress((prev) =>
            prev.city === data.collection_city
              ? prev
              : { ...prev, city: data.collection_city as string }
          );
        }
        setAppliedQuoteNumber(quoteNumber);
      } finally {
        if (!cancelled) setQuoteLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, searchParams]);

  // ─── Restore persisted state ──────────────────────────────────────────
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as PersistedCheckoutState;
        if (parsed && typeof parsed === "object") {
          // Clamp to [1, 2] — Step 1 now offers two options only
          // (bigger groups route through support); a stale localStorage
          // value from before that change would leave the select blank
          // on hydration.
          const rawCount =
            typeof parsed.personCount === "number" && parsed.personCount > 0
              ? parsed.personCount
              : 1;
          const restoredCount = Math.min(2, rawCount);
          setPersonCount(restoredCount);
          // Always align persons[] length with personCount on restore.
          // A mismatch (e.g. legacy persisted state with an extra empty
          // person) caused additionalAllValid to fail silently, leaving
          // the Continue button greyed with no visible field to fix.
          const restoredPersons =
            Array.isArray(parsed.persons) && parsed.persons.length > 0
              ? parsed.persons
              : defaultPersons(restoredCount);
          const aligned = defaultPersons(restoredCount).map((blank, i) => {
            const prior = restoredPersons[i];
            if (!prior) return blank;
            return {
              ...blank,
              ...prior,
              index: i,
              is_account_holder: i === 0,
              relationship:
                i === 0 ? "account_holder" : (prior.relationship ?? null),
            };
          });
          setPersons(aligned);
          if (Array.isArray(parsed.assignments)) {
            // Dedupe by test_id — older versions of the wizard allowed
            // multiple assignments per test, but the new rule is one
            // assignment per test, so we collapse duplicates by keeping
            // the most recently-pushed entry.
            const seen = new Set<string>();
            const deduped: PersonAssignmentEntry[] = [];
            for (let i = parsed.assignments.length - 1; i >= 0; i--) {
              const a = parsed.assignments[i];
              if (!seen.has(a.test_id)) {
                seen.add(a.test_id);
                deduped.unshift(a);
              }
            }
            setAssignments(deduped);
          }
          if (parsed.collectionAddress) {
            setCollectionAddress(parsed.collectionAddress);
          }
          if (parsed.isOutOfTown === true) {
            setIsOutOfTown(true);
          }
          if (typeof parsed.step === "number") {
            setStep(parsed.step);
          }
          if (parsed.orderMode === "self" || parsed.orderMode === "caregiver") {
            setOrderMode(parsed.orderMode);
          }
          if (parsed.representative) {
            setRepresentative({
              ...BLANK_REPRESENTATIVE,
              ...parsed.representative,
            });
          }
          // Restore the accepted quote context so navigating away from
          // /checkout and back (without the ?quote= URL) preserves the
          // Additional discount line AND the Step 4 → Stripe payload's
          // quote_number — otherwise the server-side re-validation
          // skips and the customer gets charged full price.
          if (typeof parsed.appliedQuoteNumber === "string") {
            setAppliedQuoteNumber(parsed.appliedQuoteNumber);
          }
          if (
            typeof parsed.quoteDiscountCad === "number" &&
            parsed.quoteDiscountCad > 0
          ) {
            setQuoteDiscountCad(parsed.quoteDiscountCad);
          }
        }
      }
    } catch {
      // Ignore parse errors — start fresh
    }

    // Historically we pre-selected the caregiver flow for a specific
    // white-label org partner whose customers almost always ordered
    // on behalf of a resident. That org was decommissioned in Aug
    // 2026; the block is retained as a hook — if a future org
    // partner wants a caregiver-first default, add their slug here.
    // Otherwise the customer picks their own mode on Step 1.

    setRestored(true);
  }, []);

  // ─── Reconcile assignments to cart + personCount ─────────────────────
  // Single authoritative sync: assignments is fully derived from cart,
  // personCount, and prior per-person split choices. Any path that
  // changes the cart (quote-accept deep-link, add from another tab,
  // cart empty-then-refill) or changes personCount re-runs this, so
  // Step 4's left pane can never diverge from the right-pane cart
  // summary. See src/lib/checkout/reconcileAssignments.ts for the
  // rules + regression tests.
  useEffect(() => {
    if (!restored || !hydrated) return;
    setAssignments((prev) => {
      const next = reconcileAssignments(cart, personCount, prev);
      if (next.length !== prev.length) return next;
      for (let i = 0; i < next.length; i++) {
        if (
          next[i].test_id !== prev[i].test_id ||
          next[i].person_index !== prev[i].person_index ||
          next[i].price_cad !== prev[i].price_cad
        ) {
          return next;
        }
      }
      return prev;
    });
  }, [restored, hydrated, cart, personCount]);

  // ─── Persist on every change ──────────────────────────────────────────
  useEffect(() => {
    if (!restored || typeof window === "undefined") return;
    try {
      const snapshot: PersistedCheckoutState = {
        personCount,
        persons,
        assignments,
        collectionAddress,
        step,
        orderMode,
        representative,
        isOutOfTown,
        appliedQuoteNumber,
        quoteDiscountCad,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // Ignore quota errors
    }
  }, [
    personCount,
    persons,
    assignments,
    collectionAddress,
    step,
    orderMode,
    representative,
    isOutOfTown,
    appliedQuoteNumber,
    quoteDiscountCad,
    restored,
  ]);

  // ─── Cart composition for fee gating ──────────────────────────────────
  const kitFeeInfo = computeKitServiceFee(cart);
  // Kit-only orders have no phlebotomist visit — skip people step + visit fee
  const isKitOnly = kitFeeInfo.hasKitTests && !kitFeeInfo.hasPhlebotomistTests;

  // ─── Analytics: checkout started ─────────────────────────────────────
  const trackedStartRef = useRef(false);
  useEffect(() => {
    if (hydrated && restored && cart.length > 0 && !trackedStartRef.current) {
      trackedStartRef.current = true;
      trackEvent("checkout_started");
    }
  }, [hydrated, restored, cart.length, trackEvent]);

  // ─── Kit-only auto-advance: skip Step 1 (people count) ────────────
  // For kit-only orders there's no phlebotomist visit, so person count
  // is always 1. The reconcile effect above populates assignments
  // from the cart whenever personCount changes, so we only need to
  // set the count + jump ahead. Fire step:1 synthetically so the
  // funnel accurately reflects "customer passed the People phase" —
  // without this, kit-only orders show up as checkout_started-but-
  // never-step:1, inflating the apparent People-step drop-off.
  useEffect(() => {
    if (!hydrated || !restored || !isKitOnly || step !== 1) return;
    setPersonCount(1);
    trackEvent("checkout_step_completed", { step: 1 });
    setStep(3);
  }, [hydrated, restored, isKitOnly, step, cart, trackEvent]);

  // ─── Analytics: checkout abandoned (beforeunload) ──────────────────
  useEffect(() => {
    if (!hydrated || !restored || cart.length === 0) return;
    const handleUnload = () => {
      trackEvent("checkout_abandoned", { last_step: step });
    };
    window.addEventListener("beforeunload", handleUnload);
    return () => window.removeEventListener("beforeunload", handleUnload);
  }, [hydrated, restored, cart.length, step, trackEvent]);

  // ─── Cart redirect ────────────────────────────────────────────────────
  // Don't bounce to /tests while a ?quote= deep-link is loading items or
  // while a quote error banner is being shown — the user should see the
  // message on /checkout, not get kicked back to the catalogue.
  useEffect(() => {
    if (quoteLoading || quoteError) return;
    if (searchParams.get("quote") && !appliedQuoteNumber) return;
    if (hydrated && cart.length === 0) {
      router.replace("/tests");
    }
  }, [
    hydrated,
    cart.length,
    router,
    quoteLoading,
    quoteError,
    searchParams,
    appliedQuoteNumber,
  ]);

  // ─── Adjust persons when count changes ────────────────────────────────
  // `assignments` is handled by the reconcile effect above — no direct
  // filter/rebuild needed here. We just keep `persons` in step.
  const handlePersonCountChange = (count: number) => {
    setPersonCount(count);
    setPersons((prev) => {
      // Preserve existing entries up to the new count
      const next = defaultPersons(count);
      for (let i = 0; i < count; i++) {
        if (prev[i]) next[i] = { ...next[i], ...prev[i], index: i, is_account_holder: i === 0 };
        // Account holder must always have account_holder relationship
        if (i === 0) {
          next[i].relationship = "account_holder";
          next[i].consent_acknowledged = true;
          next[i].is_account_holder = true;
        }
      }
      return next;
    });
  };

  // ─── Step navigation ──────────────────────────────────────────────────
  const skipStep2 = personCount === 1;

  const handleStep1Continue = () => {
    trackEvent("checkout_step_completed", { step: 1 });
    // `assignments` is auto-kept-in-sync by the reconcile effect, so
    // there's nothing to populate here — just advance.
    setStep(personCount === 1 ? 3 : 2);
  };

  const handleStep2Back = () => setStep(1);
  const handleStep2Continue = () => {
    trackEvent("checkout_step_completed", { step: 2 });
    setStep(3);
  };
  const handleStep3Back = () => (skipStep2 ? setStep(1) : setStep(2));
  const handleStep3Continue = () => {
    trackEvent("checkout_step_completed", { step: 3 });
    if (showSupplementFulfillmentStep) {
      setStep(35); // Supplement fulfillment step
    } else {
      setStep(4);
    }
  };
  const handleStep35Back = () => setStep(3);
  const handleStep35Continue = () => {
    trackEvent("checkout_step_completed", { step: 3.5 });
    setStep(4);
  };
  const handleStep4Back = () =>
    showSupplementFulfillmentStep ? setStep(35) : setStep(3);

  const visitFees = useMemo(
    () => {
      if (isKitOnly) return null;
      // Person count is known from Step 1 (the picker sets it before
      // Continue), so compute the fee from Step 1 onward. Postal code
      // isn't known until Step 3; computeVisitFees falls back to Zone
      // 1 pricing ($85 flat for 1 or 2 people) when postal is empty,
      // which matches the majority-of-orders default. The number
      // bumps to Zone 2 ($134 = $85 + $49 extended-range surcharge)
      // automatically once the customer enters a Cochrane/Airdrie/
      // Okotoks/Chestermere postal code on Step 3.
      return computeVisitFees(personCount, collectionAddress.postal_code);
    },
    [personCount, collectionAddress.postal_code, isKitOnly]
  );

  // Sidebar always reflects the cart, never the partial assignment state.
  // Each cart item is exactly one order line — assigning it to a person
  // moves it but never duplicates it — so the cart is the single source
  // of truth for line count, subtotal, and discount preview on every
  // checkout step. The Step 2 step body uses the same numbers, so the
  // sidebar and step body always agree.
  // Paid test lines only — free Vitality Check promo line contributes
  // $0 to the subtotal and doesn't count toward the multi-test discount
  // gate. Promo line still renders in the sidebar body via its own
  // branch (strike-through retail + FREE label).
  const testCartItems = cart.filter(
    (c) => c.line_type === "test" && c.promo_vitality !== true,
  );
  const sidebarLineCount = testCartItems.length;
  const sidebarSubtotal = testCartItems.reduce(
    (s, c) => s + c.price_cad * c.quantity,
    0
  );

  // Don't render anything until hydration is done — avoids React mismatch
  if (!hydrated || !restored) {
    return (
      <div
        className="min-h-screen flex items-center justify-center"
        style={{ backgroundColor: "#FFFFFF" }}
      >
        <p className="text-sm" style={{ color: "#4a7a56" }}>
          Loading checkout…
        </p>
      </div>
    );
  }

  if (cart.length === 0) {
    if (quoteLoading) {
      return (
        <div
          className="min-h-screen flex items-center justify-center"
          style={{ backgroundColor: "#FFFFFF" }}
        >
          <p className="text-sm" style={{ color: "#4a7a56" }}>
            Loading your quote…
          </p>
        </div>
      );
    }
    if (quoteError) {
      return (
        <div
          className="min-h-screen flex items-center justify-center px-4"
          style={{ backgroundColor: "#FFFFFF" }}
        >
          <div
            className="max-w-md w-full rounded-2xl border p-6 text-center"
            style={{ backgroundColor: "#FFFFFF", borderColor: "#C6A04B" }}
          >
            <h1
              className="font-heading text-2xl font-semibold mb-3"
              style={{
                color: "#092819",
                fontFamily: '"Cormorant Garamond", Georgia, serif',
              }}
            >
              Quote <span style={{ color: "#C6A04B" }}>unavailable</span>
            </h1>
            <p className="text-sm mb-5" style={{ color: "#154D31" }}>
              {quoteError}
            </p>
            <Link
              href="/tests"
              className="inline-flex items-center justify-center px-5 py-2.5 rounded-lg text-sm font-semibold"
              style={{ backgroundColor: "#C6A04B", color: "#ffffff" }}
            >
              Browse our test catalogue
            </Link>
          </div>
        </div>
      );
    }
    return (
      <div
        className="min-h-screen flex items-center justify-center"
        style={{ backgroundColor: "#FFFFFF" }}
      >
        <p className="text-sm" style={{ color: "#4a7a56" }}>
          Redirecting to test catalogue…
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-screen" style={{ backgroundColor: "#FFFFFF" }}>
      {vitalityModal && vitalityOptions && vitalityOptions.length > 0 && (
        <VitalityCheckModal
          variant={vitalityModal}
          options={vitalityOptions}
          multiPersonConflict={
            vitalityModal === "picker" &&
            personCount > 1 &&
            new Set(assignments.map((a) => a.person_index)).size > 1
          }
          onPick={(option) => {
            setVitalityCheck({
              line_type: "test",
              test_id: option.test_id,
              test_name: option.label,
              sku: option.sku,
              price_cad: option.price_cad,
              lab_name: option.lab_name,
              quantity: 1,
              collection_method: "phlebotomist_draw",
            });
            setVitalityOutcome("claimed");
            setVitalityModal(null);
            vitalityDismissedRef.current = true;
          }}
          onDismiss={() => {
            // Picker dismissal = explicit decline. Nudge dismissal
            // doesn't flip outcome because the nudge isn't the offer
            // itself — the client would see the real picker if they
            // added the 2nd test.
            if (vitalityModal === "picker") {
              setVitalityOutcome("dismissed");
            }
            setVitalityModal(null);
            vitalityDismissedRef.current = true;
          }}
        />
      )}
      <OrgAwareHeader
        rightSlot={
          <Link
            href="/tests"
            className="text-xs font-medium px-3 py-1.5 rounded-lg border whitespace-nowrap"
            style={{
              color: "#F7F6F0",
              borderColor: "rgba(247,246,240,0.35)",
              backgroundColor: "transparent",
            }}
          >
            ← Back to catalogue
          </Link>
        }
      />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
        <CheckoutProgress
          currentStep={step as 1 | 2 | 3 | 4}
          skipStep2={skipStep2}
        />

        <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6">
          {/* Main step area */}
          <div>
            {step === 1 && (
              <Step1People
                personCount={personCount}
                onPersonCountChange={handlePersonCountChange}
                onContinue={handleStep1Continue}
                orderMode={orderMode}
                onOrderModeChange={setOrderMode}
                permissionAcknowledged={permissionAcknowledged}
                onPermissionChange={setPermissionAcknowledged}
              />
            )}
            {step === 2 && (
              <Step2AssignTests
                cart={testCartItems as import("@/components/catalogue/types").CatalogueCartItem[]}
                personCount={personCount}
                assignments={assignments}
                onAssignmentsChange={setAssignments}
                addCartItem={addItem}
                removeCartItem={removeItem}
                onBack={handleStep2Back}
                onContinue={handleStep2Continue}
              />
            )}
            {step === 3 && (
              <Step3CollectionDetails
                persons={persons}
                collectionAddress={collectionAddress}
                assignments={assignments}
                onPersonsChange={setPersons}
                onAddressChange={setCollectionAddress}
                onBack={handleStep3Back}
                onContinue={handleStep3Continue}
                orderMode={orderMode}
                representative={representative}
                onRepresentativeChange={setRepresentative}
                isOutOfTown={isOutOfTown}
                onIsOutOfTownChange={(next) => {
                  setIsOutOfTown(next);
                  if (next) {
                    // Switching to out-of-town: stash whatever's in the
                    // address form so it survives a flip-back, then blank
                    // the live state.
                    setSavedAddress((prev) => prev ?? collectionAddress);
                    setCollectionAddress(defaultAddress);
                  } else if (savedAddress) {
                    setCollectionAddress(savedAddress);
                    setSavedAddress(null);
                  }
                }}
              />
            )}
            {/* Step 3.5 = supplement fulfillment, injected between address (3) and review (4)
                when cart contains supplements. Non-integer step ID avoids renumbering the
                existing test-flow step sequence (1→2→3→4), which would have rippled into
                step navigation, progress indicators, and analytics events. Only rendered
                when showSupplementFulfillmentStep === true. */}
            {step === 35 && showSupplementFulfillmentStep && (
              <SupplementFulfillmentStep
                collectionAddress={collectionAddress}
                fulfillment={suppFulfillment}
                shippingAddress={suppShippingAddress}
                onFulfillmentChange={setSuppFulfillment}
                onShippingAddressChange={setSuppShippingAddress}
                onBack={handleStep35Back}
                onContinue={handleStep35Continue}
              />
            )}
            {step === 4 && (
              <Step4Review
                persons={persons}
                collectionAddress={collectionAddress}
                assignments={assignments}
                accountUserId={accountUserId}
                onBack={handleStep4Back}
                orderMode={orderMode}
                representative={representative}
                suppFulfillment={suppFulfillment}
                suppShippingAddress={suppShippingAddress}
                acceptedQuoteNumber={appliedQuoteNumber}
                quoteDiscountCad={quoteDiscountCad}
                isOutOfTown={isOutOfTown}
                vitalityCheckOutcome={vitalityOutcome}
              />
            )}
          </div>

          {/* Sidebar — stacks below step content on mobile, beside on desktop */}
          <div className="order-2 lg:order-none">
            <CheckoutCartSummary
              cart={cart}
              visitFees={visitFees}
              lineCount={sidebarLineCount}
              subtotalOverride={sidebarSubtotal}
              quoteDiscountCad={quoteDiscountCad}
              acceptedQuoteNumber={appliedQuoteNumber}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
