"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ShoppingBag, ArrowRight, Tag, AlertTriangle } from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import { useCart } from "@/components/cart/CartContext";
import { useRepeatClient } from "@/components/account/RepeatClientContext";
import { useOrg } from "@/components/org/OrgContext";
import {
  VitalityCheckNudgeCard,
  useVitalityNudge,
} from "@/components/cart/VitalityCheckNudgeCard";
import type { CartItem } from "./types";

interface CartBarProps {
  /**
   * Optional override — if not provided the bar reads from CartContext.
   * Kept as a prop so server-rendered pages can pass an explicit list.
   */
  cart?: CartItem[];
}

interface ActiveAdvisory {
  id: string;
  message: string;
  headline: string | null;
  activeUntil: string;
}

export function CartBar({ cart: cartProp }: CartBarProps) {
  const ctx = useCart();
  const cart = cartProp ?? ctx.cart;
  const { totals } = ctx;
  const repeatClient = useRepeatClient();
  const org = useOrg();
  const router = useRouter();
  const checkoutHref = org
    ? `/checkout?org_slug=${encodeURIComponent(org.slug)}`
    : "/checkout";

  // Active availability advisory (holiday closures, coverage gaps, …).
  // Driven from the availability_advisories Supabase table via
  // /api/site/advisory. Fetched on mount only — the cart bar re-renders
  // often as items go in and out, but the advisory itself changes on
  // the order of hours/days, so one fetch per session is plenty.
  const [advisory, setAdvisory] = useState<ActiveAdvisory | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/site/advisory")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data?.advisory) setAdvisory(data.advisory);
      })
      .catch(() => {
        /* silent — advisory display is best-effort */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Publish the CartBar's height as a CSS variable so floating siblings
  // (the "Check available dates" FAB, in-page toasts, etc.) can offset
  // above it instead of colliding on mobile.
  const barRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const publish = () => {
      const h = el.offsetHeight;
      document.documentElement.style.setProperty(
        "--cart-bar-height",
        `${h}px`,
      );
    };
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    return () => {
      ro.disconnect();
      document.documentElement.style.removeProperty("--cart-bar-height");
    };
  }, [cart.length]);

  // Vitality Check nudge — treatment-bucket sessions whose cart holds
  // exactly one paid test see a persuasion card inviting them to add
  // a second so the free test unlocks. Hook MUST be called before the
  // cart-empty early return below — moving it after was the cause of
  // the React error #310 ("rendered more hooks than during the previous
  // render") when the cart transitioned from 0 → 1 test, because on the
  // zero-cart render the hook wasn't called at all, and on the
  // one-item render it was. The hook internally returns
  // shouldShow: false for non-eligible carts, so this is safe.
  const vitality = useVitalityNudge(cart);

  if (cart.length === 0) return null;

  const itemCount = cart.reduce((sum, item) => sum + item.quantity, 0);
  const subtotal =
    totals.subtotal_tests + totals.subtotal_supplements + totals.subtotal_resources;

  // Base collection fee estimate shown on the cart bar so the dollar
  // figure matches what the customer sees at checkout (Mike flagged
  // this as a drop-off cause — people saw $115 on the cart and were
  // then surprised by $200 at Stripe). Kit-only carts don't actually
  // incur the fee; for now we add it when ANY test is present. The
  // real visit fee (incl. additional-person and zone surcharges) is
  // computed on Step 3 of checkout; this is just the floor.
  const BASE_VISIT_FEE_CAD = 85;
  const hasTest = cart.some((c) => c.line_type === "test");
  const visitFeeEstimate = hasTest ? BASE_VISIT_FEE_CAD : 0;
  const discount = totals.test_discount > 0
    ? { applies: true, total: totals.test_discount }
    : { applies: false, total: 0 };
  const totalAfterDiscount = totals.cart_total;

  // "Add one more test to save $20 per test" nudge — surfaces at the
  // exact moment a REPEAT client is one add away from unlocking the
  // discount. Only when they've got exactly one test in the cart, the
  // discount isn't already applied, AND they qualify for the discount
  // in the first place (repeat client). Guests + first-time customers
  // never see this pill because the discount isn't available to them.
  // Test-count = testItems.length (not itemCount, which counts
  // supplements + resources too).
  const showSingleTestNudge =
    repeatClient.eligible &&
    !discount.applies &&
    totals.testItems.length === 1;

  // Guest sign-in nudge — surfaces the repeat-client discount as a
  // reason to sign in without spending words on non-eligible logged-in
  // first-timers (who see nothing, per Mike's call: no need to rub
  // "you don't qualify" in their face on their first order).
  const showGuestSignInNudge =
    !repeatClient.loading && !repeatClient.loggedIn;

  // `vitality` is computed above the cart-empty early return — see the
  // comment there for why.

  return (
    <>
    <div
      ref={barRef}
      className="fixed bottom-0 left-0 right-0 z-40 border-t backdrop-blur"
      style={{
        backgroundColor: "rgba(15, 38, 20, 0.96)",
        borderColor: "#E5E2D4",
        // Reserve iOS safe-area at the bottom so the Proceed button
        // isn't tappable in the bottom-edge gesture zone that summons
        // Safari's URL bar.
        paddingBottom: "env(safe-area-inset-bottom)",
      }}
    >
      {/* Amber availability advisory strip — surfaces above the cart
          summary when an admin has an active advisory window queued
          in the availability_advisories Supabase table. Rendered here
          (not on /tests) because the constraint only becomes
          actionable once the customer has decided to order — before
          then it's an apology-shaped notice on the landing surface
          and hurts conversion. */}
      {advisory && (
        <div
          className="border-b"
          style={{ borderColor: "#C6A04B", backgroundColor: "#2a2416" }}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 flex items-start gap-2">
            <AlertTriangle
              className="w-4 h-4 shrink-0 mt-0.5"
              style={{ color: "#C6A04B" }}
            />
            <p
              className="text-xs sm:text-sm leading-relaxed"
              style={{ color: "#154D31" }}
            >
              <strong style={{ color: "#C6A04B" }}>
                {advisory.headline ?? "Important"}:
              </strong>{" "}
              {advisory.message}
            </p>
          </div>
        </div>
      )}

      {/* Guest sign-in nudge — muted-gold strip pitching the repeat-
          client discount as a sign-in incentive. Only shown to guests;
          logged-in first-timers see nothing to avoid signalling "you
          don't qualify" on their first order. */}
      {showGuestSignInNudge && (
        <div
          className="border-b"
          style={{ borderColor: "#C6A04B", backgroundColor: "#FFFFFF" }}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 flex items-center gap-2">
            <Tag className="w-4 h-4 shrink-0" style={{ color: "#C6A04B" }} />
            <p
              className="text-xs sm:text-sm"
              style={{ color: "#154D31" }}
            >
              <Link
                href="/login"
                className="font-semibold underline"
                style={{ color: "#C6A04B" }}
              >
                Sign in
              </Link>{" "}
              — repeat clients receive additional discounts at checkout.
            </p>
          </div>
        </div>
      )}

      {/* Green discount banner strip — appears above the main bar */}
      {discount.applies && (
        <div
          className="border-b"
          style={{ borderColor: "#88D45D", backgroundColor: "#FFFFFF" }}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 flex items-center gap-2">
            <Tag className="w-4 h-4 shrink-0" style={{ color: "#88D45D" }} />
            <p
              className="text-xs sm:text-sm font-semibold"
              style={{ color: "#88D45D" }}
            >
              Repeat-client discount applied — $20 off each test · You&apos;re
              saving {formatCurrency(discount.total)}
            </p>
          </div>
        </div>
      )}

      {/* Vitality Check nudge — surfaces to one-paid-test carts (minus
          the control bucket) so the 56% of customers who stop at a
          single test see the free-with-2 offer while the decision is
          still live, rather than first seeing it on a modal at Step 1
          of /checkout. */}
      {vitality.shouldShow && (
        <div
          className="border-b"
          style={{ borderColor: "#C6A04B", backgroundColor: "#0a1a0d" }}
        >
          <div className="max-w-7xl mx-auto px-3 sm:px-6 py-3">
            <VitalityCheckNudgeCard
              surface="catalogue"
              onBrowseTests={() => {
                vitality.onBrowseTests();
                vitality.dismiss();
              }}
              onDismiss={vitality.dismiss}
            />
          </div>
        </div>
      )}

      {/* Single-test upsell — one add away from the multi-test discount.
          Rendered where it's actionable (the cart) rather than as a
          static promo pill on /tests where nobody was reading it. */}
      {showSingleTestNudge && (
        <div
          className="border-b"
          style={{ borderColor: "#C6A04B", backgroundColor: "#FFFFFF" }}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 flex items-center gap-2">
            <Tag className="w-4 h-4 shrink-0" style={{ color: "#C6A04B" }} />
            <p
              className="text-xs sm:text-sm font-semibold"
              style={{ color: "#C6A04B" }}
            >
              Add one more test to save $20 on each — same home visit,
              same appointment.
            </p>
          </div>
        </div>
      )}

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-6">
        <div className="flex items-center gap-3">
          <div
            className="w-10 h-10 rounded-lg flex items-center justify-center border shrink-0"
            style={{ backgroundColor: "#FFFFFF", borderColor: "#C6A04B" }}
          >
            <ShoppingBag className="w-5 h-5" style={{ color: "#C6A04B" }} />
          </div>
          <div>
            <p className="text-sm font-semibold" style={{ color: "#ffffff" }}>
              {itemCount} {itemCount === 1 ? "item" : "items"} in cart
            </p>
            {discount.applies ? (
              <p className="text-xs" style={{ color: "#F7F6F0" }}>
                <span
                  className="line-through opacity-70"
                  style={{ color: "#8dc63f" }}
                >
                  {formatCurrency(subtotal + visitFeeEstimate)}
                </span>{" "}
                <span className="font-semibold" style={{ color: "#C6A04B" }}>
                  {formatCurrency(totalAfterDiscount + visitFeeEstimate)} CAD
                </span>
                {visitFeeEstimate > 0 && (
                  <span
                    style={{ color: "#8dc63f", marginLeft: 6 }}
                  >
                    (incl. ${BASE_VISIT_FEE_CAD} visit)
                  </span>
                )}{" "}
                <span style={{ color: "#88D45D" }}>
                  (−{formatCurrency(discount.total)})
                </span>
              </p>
            ) : (
              <p className="text-xs" style={{ color: "#F7F6F0" }}>
                Total{" "}
                <span className="font-semibold" style={{ color: "#C6A04B" }}>
                  {formatCurrency(subtotal + visitFeeEstimate)} CAD
                </span>
                {visitFeeEstimate > 0 && (
                  <span
                    style={{ color: "#8dc63f", marginLeft: 6 }}
                  >
                    (incl. ${BASE_VISIT_FEE_CAD} visit)
                  </span>
                )}
              </p>
            )}
          </div>
        </div>

        <div className="flex-1" />

        <button
          type="button"
          onClick={() => router.push(checkoutHref)}
          className="flex items-center justify-center gap-2 px-6 py-3 rounded-lg text-sm font-semibold transition-colors"
          style={{ backgroundColor: "#C6A04B", color: "#ffffff" }}
        >
          Proceed to Checkout
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
    </>
  );
}

