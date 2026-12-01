"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Gift, X, ArrowRight } from "lucide-react";
import {
  shouldNudgeForVitalityCheck,
  VITALITY_CHECK_OPTIONS,
} from "@/lib/promo/vitalityCheck";
import type { CartItem } from "@/components/catalogue/types";
import { useAnalytics } from "@/lib/analytics/useAnalytics";

/**
 * Inline nudge card — surfaces to carts holding exactly ONE paid
 * test, inviting the customer to add a second so the Vitality Check
 * (Ferritin / Testosterone / TSH, $110–120 value) comes free.
 *
 * Replaces the old `variant: "nudge"` of VitalityCheckModal, which
 * only ever fired at Step 1 of /checkout — i.e. after the customer
 * had already left the catalogue. 56% of orders are single-test,
 * and a modal mid-decision reads as an interruption. An inline,
 * dismissible card lives alongside the cart they're actively
 * composing, which is where the decision actually happens.
 *
 * Instrumentation is the point — see useVitalityNudge below for
 * shown/dismissed/upgraded/claimed events plus a deterministic 20%
 * control bucket so the lift can be measured cleanly.
 */

const SESSION_DISMISS_KEY = "av-vitality-nudge-dismissed";
const SESSION_BUCKET_KEY = "av-vitality-bucket";
const SESSION_SHOWN_FLAG_KEY = "av-vitality-prompt-shown";

/** Share of sessions held in the no-nudge control. 1/5 == 20%. */
const CONTROL_SHARE = 0.2;

export type VitalityBucket = "control" | "treatment";

function readBucket(): VitalityBucket {
  if (typeof window === "undefined") return "treatment";
  try {
    const stored = window.sessionStorage.getItem(SESSION_BUCKET_KEY);
    if (stored === "control" || stored === "treatment") return stored;
    const assigned: VitalityBucket =
      Math.random() < CONTROL_SHARE ? "control" : "treatment";
    window.sessionStorage.setItem(SESSION_BUCKET_KEY, assigned);
    return assigned;
  } catch {
    return "treatment";
  }
}

function readDismissed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(SESSION_DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

function writeDismissed() {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(SESSION_DISMISS_KEY, "1");
  } catch {
    /* sessionStorage can throw in privacy modes — treat as non-persisted */
  }
}

function readShownFlag(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(SESSION_SHOWN_FLAG_KEY) === "1";
  } catch {
    return false;
  }
}

function writeShownFlag() {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(SESSION_SHOWN_FLAG_KEY, "1");
  } catch {
    /* non-persisted is fine */
  }
}

interface UseVitalityNudgeResult {
  /** True when the card should render. False for control bucket, for
   *  dismissed-this-session, for non-eligible carts, or when a free
   *  test is already in the cart. */
  shouldShow: boolean;
  /** Dismiss the card for the rest of this session. Fires
   *  `vitality_prompt_dismissed`. */
  dismiss: () => void;
  /** Call when the customer clicks "Browse tests". Logs the intent
   *  and (caller-determined) navigates or scrolls. */
  onBrowseTests: () => void;
  /** Exposed for debugging / dashboards. Not usually consumed by
   *  the renderer. */
  bucket: VitalityBucket;
}

/**
 * Reads cart eligibility + session dismissal + experiment bucket and
 * returns a stable shouldShow boolean plus the dismiss handler.
 *
 * Also handles the two correlated events that would otherwise be
 * scattered:
 *   - vitality_prompt_shown — fires exactly once the first time
 *     shouldShow flips true (treatment only).
 *   - vitality_prompt_upgraded — fires when a cart that was shown
 *     the prompt reaches 2+ paid tests. Measurable regardless of
 *     claim outcome.
 *
 * The shown-flag is a sessionStorage key that persists across
 * mounts, so both CartBar + CheckoutCartSummary mounting the card
 * won't double-count, and the upgrade detection survives routing
 * between /tests and /checkout.
 */
export function useVitalityNudge(cart: CartItem[]): UseVitalityNudgeResult {
  const { trackEvent } = useAnalytics();
  const [bucket, setBucket] = useState<VitalityBucket>("treatment");
  const [dismissed, setDismissed] = useState(false);
  const [mounted, setMounted] = useState(false);

  const shouldShowRaw = shouldNudgeForVitalityCheck(cart);
  const shouldShow = mounted && shouldShowRaw && bucket === "treatment" && !dismissed;

  // Rehydrate from sessionStorage once on mount.
  useEffect(() => {
    setBucket(readBucket());
    setDismissed(readDismissed());
    setMounted(true);
  }, []);

  // Fire `vitality_prompt_shown` on first time the card actually
  // renders. Guarded by the sessionStorage flag so a page remount
  // (routing, refresh) doesn't double-log.
  const shownFiredRef = useRef(false);
  useEffect(() => {
    if (!shouldShow) return;
    if (readShownFlag()) {
      shownFiredRef.current = true;
      return;
    }
    if (shownFiredRef.current) return;
    shownFiredRef.current = true;
    writeShownFlag();
    const testInCart = cart.find(
      (c) => c.line_type === "test" && c.promo_vitality !== true,
    );
    trackEvent("vitality_prompt_shown", {
      surface: "cart_nudge_card",
      test_sku:
        testInCart && testInCart.line_type === "test"
          ? (testInCart.sku ?? null)
          : null,
      test_id:
        testInCart && testInCart.line_type === "test" ? testInCart.test_id : null,
      bucket,
    });
  }, [shouldShow, cart, trackEvent, bucket]);

  // Also emit a `vitality_prompt_control` event once per session for
  // the control bucket so we can compute the counterfactual cart
  // without the card ever rendering. Gated on the same raw
  // eligibility as the treatment arm.
  const controlFiredRef = useRef(false);
  useEffect(() => {
    if (!mounted) return;
    if (controlFiredRef.current) return;
    if (bucket !== "control") return;
    if (!shouldShowRaw) return;
    controlFiredRef.current = true;
    const testInCart = cart.find(
      (c) => c.line_type === "test" && c.promo_vitality !== true,
    );
    trackEvent("vitality_prompt_shown", {
      surface: "cart_nudge_card",
      test_sku:
        testInCart && testInCart.line_type === "test"
          ? (testInCart.sku ?? null)
          : null,
      test_id:
        testInCart && testInCart.line_type === "test" ? testInCart.test_id : null,
      bucket: "control",
    });
  }, [mounted, bucket, shouldShowRaw, cart, trackEvent]);

  // Fire `vitality_prompt_upgraded` when a cart that saw the prompt
  // (either treatment-with-card or control-logged) reaches 2+ paid
  // tests. Only fires once per session.
  const upgradeFiredRef = useRef(false);
  const paidCount = cart.filter(
    (c) => c.line_type === "test" && c.promo_vitality !== true,
  ).length;
  useEffect(() => {
    if (!mounted) return;
    if (upgradeFiredRef.current) return;
    if (paidCount < 2) return;
    if (!readShownFlag() && !controlFiredRef.current) return;
    upgradeFiredRef.current = true;
    trackEvent("vitality_prompt_upgraded", {
      paid_test_count: paidCount,
      bucket,
    });
  }, [mounted, paidCount, bucket, trackEvent]);

  const dismiss = useCallback(() => {
    setDismissed(true);
    writeDismissed();
    trackEvent("vitality_prompt_dismissed", { bucket });
  }, [bucket, trackEvent]);

  const onBrowseTests = useCallback(() => {
    trackEvent("vitality_prompt_browse_clicked", { bucket });
  }, [bucket, trackEvent]);

  return { shouldShow, dismiss, onBrowseTests, bucket };
}

interface VitalityCheckNudgeCardProps {
  /** How the card is being used — controls copy for the CTA and
   *  whether it navigates or just dismisses. */
  surface: "catalogue" | "checkout";
  /** Called before any navigation so analytics can fire. The caller
   *  then navigates (the catalogue surface stays on /tests; the
   *  checkout surface routes to /tests to add another test). */
  onBrowseTests: () => void;
  onDismiss: () => void;
}

export function VitalityCheckNudgeCard({
  surface,
  onBrowseTests,
  onDismiss,
}: VitalityCheckNudgeCardProps) {
  const optionLabel = useMemo(
    () => VITALITY_CHECK_OPTIONS.map((o) => o.label).join(", "),
    [],
  );

  return (
    <div
      className="rounded-xl border overflow-hidden"
      style={{
        backgroundColor: "#0F2614",
        borderColor: "#C6A04B",
        boxShadow: "0 8px 24px rgba(0,0,0,0.18)",
      }}
    >
      <div className="relative px-4 py-4 sm:px-5">
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="absolute top-2 right-2 inline-flex items-center justify-center w-7 h-7 rounded-full transition-colors"
          style={{
            color: "#e8d5a3",
            backgroundColor: "rgba(232,213,163,0.08)",
          }}
        >
          <X className="w-3.5 h-3.5" />
        </button>

        <div className="flex items-start gap-3 pr-8">
          <div
            className="shrink-0 rounded-full w-10 h-10 flex items-center justify-center"
            style={{ backgroundColor: "rgba(196,151,58,0.18)" }}
          >
            <Gift className="w-5 h-5" style={{ color: "#C6A04B" }} />
          </div>
          <div className="min-w-0 flex-1">
            <p
              className="font-heading text-lg sm:text-xl font-semibold leading-tight"
              style={{
                color: "#FFFFFF",
                fontFamily: '"Cormorant Garamond", Georgia, serif',
              }}
            >
              Add a second test and your third is on us.
            </p>
            <p
              className="text-xs sm:text-sm mt-1.5 leading-relaxed"
              style={{ color: "#e8d5a3" }}
            >
              Choose a free {optionLabel} — a $110–120 value — included
              free when your order has two or more tests.
            </p>
            <button
              type="button"
              onClick={onBrowseTests}
              className="inline-flex items-center gap-1.5 mt-3 px-4 py-2 rounded-lg text-xs font-semibold transition-colors"
              style={{
                backgroundColor: "#C6A04B",
                color: "#0a1a0d",
                textTransform: "uppercase",
                letterSpacing: "0.08em",
              }}
            >
              {surface === "catalogue" ? "Browse tests" : "Add another test"}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
