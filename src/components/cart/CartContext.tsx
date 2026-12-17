"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AlertTriangle } from "lucide-react";
import type {
  CartItem,
  CartItemTest,
  CatalogueCartItem,
} from "@/components/catalogue/types";
import { cartItemId } from "@/components/catalogue/types";
import { computeDiscount } from "@/lib/checkout/discount";
import { ADDITIONAL_TEST_DISCOUNT_CAD } from "@/lib/checkout/totals";
import { computeKitServiceFee } from "@/lib/checkout/kit-service-fee";
import { useRepeatClient } from "@/components/account/RepeatClientContext";
import { useAnalytics } from "@/lib/analytics/useAnalytics";

const STORAGE_KEY = "avovita-cart-v1";

// ─── Schedule-restricted tests ───────────────────────────────────────
// Tests whose operational constraint (specimen stability + shipping
// window) requires booking on a specific day of the week. The cart
// shows a single acknowledgement modal when ANY restricted test is
// added; if the cart already holds one, the second add commits
// silently so one ack covers the rest of the session.
//
// Each entry carries its OWN modal copy so the Mayo-bound Tuesday-only
// tests (CBC, DCTR, KS) can describe their day constraint + destination
// lab accurately without ifs in the modal body. Historically also held
// MELISA (R&E Diagnostics, Mon/Tue) but that test was pulled from the
// catalogue in Aug 2026 due to lab-logistics issues on R&E's side.
//
// Identifying by SKU keeps the registry readable; CBC stays on its
// historical test_id because nothing in code knows its SKU yet (the
// catalog row's SKU is whatever Mike entered manually).
const CBC_TEST_ID = "8e46bec5-526c-42be-909c-447235e9ecd0";

interface ScheduleAckEntry {
  /** Match by test_id OR sku — exactly one is set. */
  test_id?: string;
  sku?: string;
  display: string;
  /** Modal title — short headline mentioning the day constraint. */
  headline: string;
  /** Sentence rendered after "**{display}** ". Should end with a period. */
  intro: string;
  /** Bullet items under "Please be aware:". */
  bullets: string[];
}

// CBC + DCTR + KS ship same-day to Mayo on Tuesday or the specimen times out.
// Shared copy because the operational risk is identical. Refund-penalty
// language removed Nov 2026 — Mike always accommodates a re-draw when
// a specimen times out in transit, so the pre-pay disclaimer was just
// scaring customers.
const TUESDAY_MAYO_INTRO =
  "requires a Tuesday collection only. The specimen has a 48-hour stability window and must ship same-day to Mayo Clinic Laboratories to meet stability requirements.";
const TUESDAY_MAYO_BULLETS = [
  "Your collection appointment must be booked on a Tuesday",
  "If a FedEx delay causes the specimen to time out in transit, AvoVita will arrange a complimentary re-draw at no extra charge",
  "Ordering alongside other tests on the same visit gets the most value from a single home collection",
];

// JAK2B carries a 7-day stability window — long enough that a Monday OR
// Tuesday collection still leaves time for FedEx to land before the
// specimen times out.
const MON_TUE_MAYO_INTRO =
  "requires a Monday or Tuesday collection only. The specimen has a 7-day stability window and must ship promptly to Mayo Clinic Laboratories to meet stability requirements.";
const MON_TUE_MAYO_BULLETS = [
  "Your collection appointment must be booked on a Monday or Tuesday",
  "If a FedEx delay causes the specimen to time out in transit, AvoVita will arrange a complimentary re-draw at no extra charge",
  "Ordering alongside other tests on the same visit gets the most value from a single home collection",
];

// HL58R carries a 4-day stability window — tight enough that we hold
// the Mon/Tue rule but surface the shorter window in the copy so the
// client understands the urgency vs JAK2B's 7-day version.
const MON_TUE_4D_MAYO_INTRO =
  "requires a Monday or Tuesday collection only. The specimen has a 4-day stability window and must ship promptly to Mayo Clinic Laboratories to meet stability requirements.";
const MON_TUE_4D_MAYO_BULLETS = [
  "Your collection appointment must be booked on a Monday or Tuesday",
  "If a FedEx delay causes the specimen to time out in transit, AvoVita will arrange a complimentary re-draw at no extra charge",
  "Ordering alongside other tests on the same visit gets the most value from a single home collection",
];

const SCHEDULE_ACK_TESTS: ScheduleAckEntry[] = [
  {
    test_id: CBC_TEST_ID,
    display: "Complete Blood Count (CBC)",
    headline: "Important — Tuesday-Only Collection Notice",
    intro: TUESDAY_MAYO_INTRO,
    bullets: TUESDAY_MAYO_BULLETS,
  },
  {
    sku: "DCTR",
    display: "Direct Antiglobulin Test (DCTR)",
    headline: "Important — Tuesday-Only Collection Notice",
    intro: TUESDAY_MAYO_INTRO,
    bullets: TUESDAY_MAYO_BULLETS,
  },
  {
    sku: "KS",
    display: "Potassium (KS)",
    headline: "Important — Tuesday-Only Collection Notice",
    intro: TUESDAY_MAYO_INTRO,
    bullets: TUESDAY_MAYO_BULLETS,
  },
  {
    // The panel contains CBC and (via nested Basic Metabolic Panel)
    // Potassium — both require Tuesday morning collection so Mayo
    // can ship same-day. Panel SKU gets its own ack entry since the
    // cart carries the panel as one line, not its components.
    sku: "GENERAL_HEALTH_ESSENTIAL",
    display: "General Health – Essential Panel (GENERAL_HEALTH_ESSENTIAL)",
    headline: "Important — Tuesday-Only Collection Notice",
    intro: TUESDAY_MAYO_INTRO,
    bullets: TUESDAY_MAYO_BULLETS,
  },
  {
    sku: "HL58R",
    display: "HLA-B*5801 Genotype, Allopurinol Hypersensitivity (HL58R)",
    headline: "Important — Monday or Tuesday Collection Notice",
    intro: MON_TUE_4D_MAYO_INTRO,
    bullets: MON_TUE_4D_MAYO_BULLETS,
  },
  {
    sku: "LRCCZ",
    display:
      "Hereditary Leiomyomatosis and Renal Cell Cancer Syndrome, FH, Full Gene Analysis (LRCCZ)",
    headline: "Important — Monday or Tuesday Collection Notice",
    intro: MON_TUE_4D_MAYO_INTRO,
    bullets: MON_TUE_4D_MAYO_BULLETS,
  },
  {
    sku: "JAK2B",
    display: "JAK2 V617F Mutation Detection (JAK2B)",
    headline: "Important — Monday or Tuesday Collection Notice",
    intro: MON_TUE_MAYO_INTRO,
    bullets: MON_TUE_MAYO_BULLETS,
  },
];

function scheduleAckEntryFor(item: CartItemTest): ScheduleAckEntry | null {
  for (const entry of SCHEDULE_ACK_TESTS) {
    if (entry.test_id && item.test_id === entry.test_id) return entry;
    if (entry.sku && item.sku === entry.sku) return entry;
  }
  return null;
}

function hasScheduleAck(item: CartItem): item is CartItemTest {
  return item.line_type === "test" && scheduleAckEntryFor(item) !== null;
}

// ─── Cart calculations ─────────────────────────────────────────────────

export interface CartTotals {
  testItems: CartItemTest[];
  supplementItems: CartItem[];
  resourceItems: CartItem[];
  subtotal_tests: number;
  subtotal_supplements: number;
  subtotal_resources: number;
  test_count: number;
  test_discount: number;
  /** $85 × max(0, paid_test_count − 1) under the all-inclusive model.
   *  The first test's price covers the FloLabs collection; lines 2+
   *  get $85 back so the customer isn't paying for it again. */
  additional_test_discount: number;
  kit_service_fee: number;
  kit_service_label: string;
  has_kit_tests: boolean;
  has_phlebotomist_tests: boolean;
  cart_total: number;
}

function computeCartTotals(
  cart: CartItem[],
  isRepeatClient: boolean,
): CartTotals {
  const testItems = cart.filter(
    (i): i is CartItemTest => i.line_type === "test",
  );
  const supplementItems = cart.filter((i) => i.line_type === "supplement");
  const resourceItems = cart.filter((i) => i.line_type === "resource");

  // Free Vitality Check promo test line — carried in the cart with its
  // retail price_cad for display (strike-through in UI) but excluded
  // from subtotal_tests, cart_total, and the multi-test discount
  // qualification. Server re-validates eligibility at Stripe create.
  const paidTestItems = testItems.filter((i) => i.promo_vitality !== true);

  const subtotal_tests = paidTestItems.reduce(
    (s, i) => s + i.price_cad * i.quantity,
    0,
  );
  const subtotal_supplements = supplementItems.reduce(
    (s, i) => s + i.price_cad * i.quantity,
    0,
  );
  const subtotal_resources = resourceItems.reduce(
    (s, i) => s + i.price_cad,
    0,
  );

  // test_count feeds both the multi-test discount gate AND the public
  // "n tests in cart" indicator. We keep it at paid-only so adding the
  // free Vitality Check doesn't push a 2-test cart into a 3-test
  // repeat-client discount tier.
  const test_count = paidTestItems.length;
  const discount = computeDiscount(test_count, isRepeatClient);
  const test_discount = discount.total;
  // All-inclusive pricing (migration 058): the first test's baked-in
  // collection cost serves the whole cart, so lines 2+ get $85 back
  // each. Cart-wide tally — matches calculateTotals in totals.ts so
  // the CartBar sticky total agrees with the Stripe checkout total.
  const additional_test_discount =
    Math.max(0, paidTestItems.length - 1) * ADDITIONAL_TEST_DISCOUNT_CAD;
  const kitFee = computeKitServiceFee(cart);

  const cart_total =
    subtotal_tests -
    test_discount -
    additional_test_discount +
    subtotal_supplements +
    subtotal_resources +
    kitFee.amount;

  return {
    testItems,
    supplementItems,
    resourceItems,
    subtotal_tests,
    subtotal_supplements,
    subtotal_resources,
    test_count,
    test_discount,
    additional_test_discount,
    kit_service_fee: kitFee.amount,
    kit_service_label: kitFee.label,
    has_kit_tests: kitFee.hasKitTests,
    has_phlebotomist_tests: kitFee.hasPhlebotomistTests,
    cart_total,
  };
}

// ─── Legacy migration ──────────────────────────────────────────────────
// Old cart items have no line_type. Backfill to 'test' on hydration.

function migrateCartItems(raw: unknown[]): CartItem[] {
  return raw.map((item) => {
    const obj = item as Record<string, unknown>;
    if (obj.line_type) return obj as unknown as CartItem;
    // Legacy CatalogueCartItem → CartItemTest
    if (process.env.NODE_ENV === "development") {
      // eslint-disable-next-line no-console
      console.debug("[cart] Migrated legacy cart item to line_type: 'test'");
    }
    return {
      line_type: "test" as const,
      test_id: obj.test_id as string,
      test_name: obj.test_name as string,
      price_cad: obj.price_cad as number,
      lab_name: obj.lab_name as string,
      quantity: (obj.quantity as number) ?? 1,
    };
  });
}

// ─── Context ───────────────────────────────────────────────────────────

interface CartContextValue {
  cart: CartItem[];
  totals: CartTotals;
  addItem: (item: CartItem) => void;
  /** @deprecated Use addItem with a full CartItem instead. */
  addTestItem: (item: CatalogueCartItem) => void;
  removeItem: (id: string) => void;
  /**
   * Test-only. Adds a SECOND cart row for the same test_id with a
   * fresh instance_id so Step 2 can split them across people and
   * materialise creates one order_line per copy. The commitAdd dedupe
   * key is instance_id, so collisions are impossible.
   */
  incrementTest: (testId: string) => void;
  /**
   * Test-only. Removes ONE cart row with the given test_id (the last
   * one, so decrement/decrement/decrement empties the group). Mirrors
   * incrementTest's "one row per copy" model.
   */
  decrementTest: (testId: string) => void;
  /**
   * Vitality Check promo — add a free test line to the cart. Pass the
   * catalogue CartItem shape (price_cad = the test's retail price);
   * context stamps `promo_vitality: true` and a stable instance_id so
   * materialise + Stripe recognise it as the free slot. Any previously
   * added promo line is replaced (only one free Vitality Check per
   * cart). Server-side validation re-checks eligibility at Stripe
   * session create.
   */
  setVitalityCheck: (item: CartItemTest) => void;
  /** Remove the current free Vitality Check line (if any). */
  clearVitalityCheck: () => void;
  clearCart: () => void;
  hydrated: boolean;
}

const CartContext = createContext<CartContextValue | null>(null);

/**
 * Cart provider — single source of truth for the public catalogue cart.
 * Accepts three line types: 'test', 'supplement', 'resource'.
 *
 * Persists to localStorage. Hydration is two-phase: first render is
 * always an empty cart so server + client markup match, then useEffect
 * reads localStorage. Legacy items without line_type are backfilled
 * to 'test' on hydration.
 *
 * Special case: schedule-restricted tests (CBC + DCTR + KS Tuesday-only)
 * require an acknowledgement modal before the item lands in the cart.
 * One modal per cart-add cycle — if any such test is already in the
 * cart the subsequent add commits silently.
 */
export function CartProvider({ children }: { children: React.ReactNode }) {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [pendingScheduleAck, setPendingScheduleAck] =
    useState<CartItemTest | null>(null);
  // Every schedule-restricted item that arrived before the ack modal
  // was answered. Committed as a batch on confirm; discarded on cancel.
  // Fixes the quote-accept bug where two CBCs from one quote arrived
  // in the same sync tick and the second was silently dropped.
  const [queuedForAck, setQueuedForAck] = useState<CartItemTest[]>([]);

  // Hydrate from localStorage on mount. When a returning-tab session
  // arrives with items already in the cart (from a previous session's
  // localStorage), fire cart_restored so the funnel's session-based
  // "test_added_to_cart" stage counts them. Without this the funnel
  // shows checkout_started > test_added_to_cart, because the current
  // session never fired a fresh add — the customer just picked up
  // where they left off in an earlier session.
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const migrated = migrateCartItems(parsed);
          setCart(migrated);
          const testCount = migrated.filter((i) => i.line_type === "test").length;
          if (testCount > 0) {
            trackEventRef.current("cart_restored", {
              test_count: testCount,
              total_items: migrated.length,
            });
          }
        }
      }
    } catch {
      // localStorage parse error — start with empty cart
    }
    setHydrated(true);
  }, []);

  // Persist on every change (after initial hydration)
  useEffect(() => {
    if (!hydrated || typeof window === "undefined") return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cart));
    } catch {
      // Storage quota exceeded or disabled — silently ignore
    }
  }, [cart, hydrated]);

  const { trackEvent } = useAnalytics();
  // Ref-mirror so the mount effect (which must not re-run on every
  // trackEvent identity change) can fire cart_restored on hydration
  // without adding trackEvent to its dep array.
  const trackEventRef = useRef(trackEvent);
  useEffect(() => {
    trackEventRef.current = trackEvent;
  }, [trackEvent]);

  const commitAdd = useCallback(
    (item: CartItem) => {
      const id = cartItemId(item);
      let actuallyAdded = false;
      setCart((prev) => {
        if (prev.some((c) => cartItemId(c) === id)) return prev;
        actuallyAdded = true;
        return [...prev, item];
      });
      // Fire a single canonical cart-add event from here, the one
      // path every add flows through (catalogue card, catalogue row,
      // chat modal, ?add= URL handoff, quote acceptance loop). Prior
      // to this the event fired only from TestTable's Add button,
      // undercounting adds and making checkout-started numerically
      // exceed cart-adds in the funnel. Callers that need
      // surface-specific attribution (e.g. chat) fire an ADDITIONAL
      // named event on top of this one.
      if (actuallyAdded && item.line_type === "test") {
        trackEvent("test_added_to_cart", {
          test_id: item.test_id,
          test_name: item.test_name,
          sku: item.sku ?? null,
          price: item.price_cad,
        });
      }
    },
    [trackEvent],
  );

  const addItem = useCallback(
    (item: CartItem) => {
      // Schedule-restricted gate. Triggers the ack modal when adding
      // any entry in SCHEDULE_ACK_TESTS UNLESS the cart already contains
      // one — that ack covers the second add.
      //
      // `queuedForAck` is an ARRAY, not a slot: the quote-accept loop
      // in CheckoutClient calls addItem synchronously for every quote
      // line, so multiple schedule-restricted items can arrive in the
      // same React tick with an empty `prev` cart. A single-slot queue
      // silently discarded every item after the first. Now every
      // pending item is collected; on modal confirm we commit them all.
      // The modal's copy is driven by the first item (they'd all be
      // the same restricted test in practice).
      if (item.line_type === "test" && scheduleAckEntryFor(item)) {
        setCart((prev) => {
          const alreadyAcked = prev.some(hasScheduleAck);
          if (alreadyAcked) {
            // Skip the modal but still commit the add. Use prev here
            // so we land in the same setCart pass — no race window.
            const id = cartItemId(item);
            if (prev.some((c) => cartItemId(c) === id)) return prev;
            return [...prev, item];
          }
          // Not acked yet — queue for the batch. First item drives
          // the modal; rest ride along and commit on the same
          // confirm click.
          setPendingScheduleAck((cur) => cur ?? item);
          setQueuedForAck((cur) => [...cur, item]);
          return prev;
        });
        return;
      }
      // Resources: enforce quantity = 1
      if (item.line_type === "resource") {
        commitAdd({ ...item, quantity: 1 });
        return;
      }
      commitAdd(item);
    },
    [commitAdd],
  );

  /**
   * @deprecated Backwards-compatible wrapper for existing catalogue pages
   * that still pass CatalogueCartItem (which is CartItemTest).
   */
  const addTestItem = useCallback(
    (item: CatalogueCartItem) => {
      const testItem: CartItemTest = {
        ...item,
        line_type: "test",
      };
      addItem(testItem);
    },
    [addItem],
  );

  const removeItem = useCallback((id: string) => {
    setCart((prev) => prev.filter((c) => cartItemId(c) !== id));
  }, []);

  const incrementTest = useCallback((testId: string) => {
    setCart((prev) => {
      // Clone the first existing test row for this test_id and give
      // it a fresh instance_id so it coexists as a separate cart
      // entry. commitAdd's dedupe key is instance_id, so this never
      // collides with the original row.
      const existing = prev.find(
        (c): c is CartItem & { line_type: "test" } =>
          c.line_type === "test" && c.test_id === testId,
      );
      if (!existing) return prev;
      const fresh: CartItem = {
        ...existing,
        instance_id: `qty-${testId}-${Date.now()}-${Math.random()
          .toString(36)
          .slice(2, 7)}`,
        quantity: 1,
      };
      return [...prev, fresh];
    });
  }, []);

  const decrementTest = useCallback((testId: string) => {
    setCart((prev) => {
      // Find the LAST matching row and drop it. Walking from the end
      // means increments made in a given session are the first to come
      // off, which matches a user clicking "+" then "-" and expecting
      // their last action to undo.
      for (let i = prev.length - 1; i >= 0; i--) {
        const c = prev[i];
        if (c.line_type === "test" && c.test_id === testId) {
          return prev.slice(0, i).concat(prev.slice(i + 1));
        }
      }
      return prev;
    });
  }, []);

  const clearCart = useCallback(() => {
    setCart([]);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(STORAGE_KEY);
        window.sessionStorage.removeItem("av-supps-modal-dismissed");
      } catch {
        // ignore
      }
    }
  }, []);

  const setVitalityCheck = useCallback(
    (item: CartItemTest) => {
      setCart((prev) => {
        // Strip any existing promo line then add the new one with a
        // stable instance_id that can't collide with a regular add.
        const withoutPromo = prev.filter(
          (c) => !(c.line_type === "test" && c.promo_vitality === true),
        );
        const promoLine: CartItemTest = {
          ...item,
          line_type: "test" as const,
          quantity: 1,
          instance_id: `vitality-${item.test_id}`,
          promo_vitality: true,
        };
        return [...withoutPromo, promoLine];
      });
    },
    [],
  );

  const clearVitalityCheck = useCallback(() => {
    setCart((prev) =>
      prev.filter(
        (c) => !(c.line_type === "test" && c.promo_vitality === true),
      ),
    );
  }, []);

  const repeatClient = useRepeatClient();
  const totals = useMemo(
    () => computeCartTotals(cart, repeatClient.eligible),
    [cart, repeatClient.eligible],
  );

  const value = useMemo<CartContextValue>(
    () => ({
      cart,
      totals,
      addItem,
      addTestItem,
      removeItem,
      incrementTest,
      decrementTest,
      setVitalityCheck,
      clearVitalityCheck,
      clearCart,
      hydrated,
    }),
    [
      cart,
      totals,
      addItem,
      addTestItem,
      removeItem,
      incrementTest,
      decrementTest,
      setVitalityCheck,
      clearVitalityCheck,
      clearCart,
      hydrated,
    ],
  );

  return (
    <CartContext.Provider value={value}>
      {children}
      {pendingScheduleAck && (
        <ScheduleAckModal
          item={pendingScheduleAck}
          onConfirm={() => {
            // Commit the whole queue so multiple same-tick adds
            // (quote accept with 2 CBCs, etc.) all survive the ack.
            queuedForAck.forEach(commitAdd);
            setQueuedForAck([]);
            setPendingScheduleAck(null);
          }}
          onCancel={() => {
            setQueuedForAck([]);
            setPendingScheduleAck(null);
          }}
        />
      )}
    </CartContext.Provider>
  );
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) {
    throw new Error("useCart must be used inside <CartProvider>");
  }
  return ctx;
}

// ─── Schedule-restricted acknowledgement modal ──────────────────────
//
// One modal renders any of the tests in SCHEDULE_ACK_TESTS. Headline,
// intro paragraph, and bullets all come from the matched entry so
// each Tuesday-only Mayo-bound test (CBC / DCTR / KS) can speak
// accurately about its own day constraint + destination lab without
// conditionals here. If the customer has already added one of these
// tests in this session, the second add commits silently without
// re-showing.

function ScheduleAckModal({
  item,
  onConfirm,
  onCancel,
}: {
  item: CartItemTest;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const entry = scheduleAckEntryFor(item);
  const display = entry?.display ?? item.test_name;
  const headline = entry?.headline ?? "Important — Collection Notice";
  const intro = entry?.intro ?? "has scheduling restrictions for collection.";
  const bullets = entry?.bullets ?? [];
  // Lock body scroll + Escape closes
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center px-4 py-6"
      style={{ backgroundColor: "rgba(0,0,0,0.7)" }}
      onClick={onCancel}
    >
      <div
        className="w-full max-w-lg rounded-2xl border p-6"
        style={{ backgroundColor: "#FFFFFF", borderColor: "#C6A04B" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-center mb-4">
          <AlertTriangle className="w-12 h-12" style={{ color: "#C6A04B" }} />
        </div>
        <h2
          className="font-heading text-2xl font-semibold text-center mb-4"
          style={{
            color: "#C6A04B",
            fontFamily: '"Cormorant Garamond", Georgia, serif',
          }}
        >
          {headline}
        </h2>
        <div className="space-y-3 text-sm" style={{ color: "#154D31" }}>
          <p>
            <strong style={{ color: "#092819" }}>{display}</strong> {intro}
          </p>
          <p>Please be aware:</p>
          <ul className="space-y-1.5 list-none pl-0">
            {bullets.map((b, i) => (
              <li key={i} className="flex gap-2">
                <span style={{ color: "#C6A04B" }}>•</span>
                <span>{b}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="mt-6 flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            onClick={onConfirm}
            className="flex-1 inline-flex items-center justify-center px-4 py-3 rounded-lg text-sm font-semibold transition-colors"
            style={{ backgroundColor: "#C6A04B", color: "#ffffff" }}
          >
            I Understand — Add to Cart
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 inline-flex items-center justify-center px-4 py-3 rounded-lg text-sm font-semibold border transition-colors"
            style={{
              backgroundColor: "transparent",
              borderColor: "#E5E2D4",
              color: "#154D31",
            }}
          >
            Remove from Order
          </button>
        </div>
      </div>
    </div>
  );
}
