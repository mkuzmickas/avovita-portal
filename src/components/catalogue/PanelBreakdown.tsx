"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Plus, AlertTriangle, ChevronDown } from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import { getPanelSavings } from "@/lib/catalogue/panelSavings";
import type {
  CatalogueTest,
  CatalogueCartItem,
  PanelTestEntry,
} from "./types";

/**
 * Detail-variant breakdown for a panel: the saving stated plainly, a
 * primary CTA to add the full panel, and a per-row component list that
 * can each be added individually.
 *
 * Phase 1 of the panel-pages overhaul (Mike, Dec 2026). The old
 * `PanelIncludes` variant="detail" showed only names + codes — a
 * hesitant visitor had no smaller thing to say yes to, and the saving
 * vs. buying individually was invisible. Component prices come from
 * the live catalogue via `componentsBySku`, so a price change on any
 * component flows through to the savings math with no code change.
 *
 * Nested panels (a component that is itself a panel — e.g. COVID_PANEL
 * includes THYROID_FUNCTION_PANEL) render as one row at the nested
 * panel's own bundle price and surface an inline "Includes: …"
 * sublist, so the buyer sees what's inside without being able to
 * pivot through to the nested product page in the middle of
 * committing to this one.
 */
interface PanelBreakdownProps {
  panel: CatalogueTest;
  /** Full live catalogue keyed by `sku.toUpperCase()` for component lookup. */
  componentsBySku: Map<string, CatalogueTest>;
  /** In-cart SKUs (upper-cased) so added components render muted. */
  inCartSkus: ReadonlySet<string>;
  /** Called when the user clicks "Add full panel". */
  onAddPanel: () => void;
  /** Called when the user clicks Add on a component row. */
  onAddComponent: (item: CatalogueCartItem) => void;
}

interface ResolvedComponent {
  /** The catalogue row for this component, or null if the SKU wasn't
   *  found — row still renders in degraded form using the name from
   *  panel_tests but without price / Add button. */
  test: CatalogueTest | null;
  /** Code from panel_tests (what the panel claims it includes). */
  code: string;
  /** Name from panel_tests (fallback label when `test` is null). */
  fallbackName: string;
  /** Resolved retail price. For nested panels, the nested panel's
   *  OWN bundle price — NOT the sum of its own components. */
  priceCad: number;
  /** When this component is itself a panel, its nested component
   *  names for the "Includes:" sublist. */
  nestedIncludes: PanelTestEntry[] | null;
}

export function PanelBreakdown({
  panel,
  componentsBySku,
  inCartSkus,
  onAddPanel,
  onAddComponent,
}: PanelBreakdownProps) {
  const [showNested, setShowNested] = useState<Set<string>>(new Set());

  // Signal to the layout-level PreviewAvailabilityFab that a panel
  // detail is open, so it can hide itself on mobile where its
  // fixed-position pill overlaps the OR-ADD-INDIVIDUAL-TESTS heading
  // and clips the first component row. Custom events keep the FAB
  // decoupled — no shared context plumbing needed.
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent("av:panel-detail-open"));
    return () => {
      window.dispatchEvent(new CustomEvent("av:panel-detail-close"));
    };
  }, []);

  const resolved: ResolvedComponent[] = useMemo(() => {
    const entries = panel.panel_tests ?? [];
    return entries.map((e) => {
      const key = e.code.toUpperCase();
      const t = componentsBySku.get(key) ?? null;
      const priceCad = t?.price_cad ?? 0;
      const nestedIncludes =
        t && t.panel_tests && t.panel_tests.length > 0 ? t.panel_tests : null;
      return {
        test: t,
        code: e.code,
        fallbackName: e.name,
        priceCad,
        nestedIncludes,
      };
    });
  }, [panel.panel_tests, componentsBySku]);

  const savingsInfo = useMemo(
    () => getPanelSavings(panel, componentsBySku),
    [panel, componentsBySku],
  );
  const partsTotal = savingsInfo?.partsTotal ?? 0;
  const bundlePrice = savingsInfo?.bundlePrice ?? panel.price_cad ?? 0;
  const savings = savingsInfo?.savings ?? 0;
  const savingsPct = savingsInfo?.savingsPct ?? 0;
  const panelInCart = panel.sku
    ? inCartSkus.has(panel.sku.toUpperCase())
    : false;

  const toggleNested = (code: string) =>
    setShowNested((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });

  const handleAddComponent = (r: ResolvedComponent) => {
    if (!r.test || r.test.price_cad === null) return;
    onAddComponent({
      line_type: "test",
      test_id: r.test.id,
      test_name: r.test.name,
      sku: r.test.sku,
      price_cad: r.test.price_cad,
      lab_name: r.test.lab.name,
      quantity: 1,
      collection_method: r.test.collection_method,
    });
  };

  const needsTuesday = resolved.some((r) =>
    r.fallbackName.toLowerCase().includes("potassium"),
  );

  return (
    <div
      className="rounded-xl border overflow-hidden"
      style={{ backgroundColor: "#FFFFFF", borderColor: "#E5E2D4" }}
    >
      {/* ── Savings headline + primary CTA ─────────────────────────── */}
      <div
        className="px-5 py-5"
        style={{
          background:
            "linear-gradient(135deg, rgba(198,160,75,0.10) 0%, rgba(136,212,93,0.08) 100%)",
          borderBottom: "1px solid #E5E2D4",
        }}
      >
        {/* à-la-carte sum must carry an explicit "bought separately" /
            "individually" label — the Canadian Competition Act's
            ordinary-selling-price area expects a struck-through
            reference price to be a price actually charged for a
            meaningful period, and $1,543 has never been a price the
            Men's Hormone Panel sold at. The qualifier turns an
            implied former price into a factual comparison. See
            Mike's Dec 2026 panel-page refinements note. */}
        {partsTotal > 0 && (
          <p
            className="text-base sm:text-lg leading-tight mb-1"
            style={{ color: "rgba(9, 40, 25, 0.65)" }}
          >
            <span className="line-through">
              {formatCurrency(partsTotal)}
            </span>{" "}
            bought separately
          </p>
        )}
        <p
          className="font-heading text-3xl sm:text-4xl font-semibold leading-tight mb-1"
          style={{
            color: "#092819",
            fontFamily: '"Cormorant Garamond", Georgia, serif',
          }}
        >
          <span style={{ color: "#C6A04B" }}>
            {formatCurrency(bundlePrice)}
          </span>{" "}
          <span
            className="text-base sm:text-lg font-normal"
            style={{ color: "rgba(9, 40, 25, 0.7)" }}
          >
            as the panel
          </span>
        </p>
        {savings > 0 && (
          <p
            className="text-sm font-semibold mb-4"
            style={{ color: "#154D31" }}
          >
            You save {formatCurrency(savings)} ({savingsPct.toFixed(0)}%)
          </p>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (!panelInCart) onAddPanel();
          }}
          disabled={panelInCart}
          className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-lg text-sm font-semibold transition-colors"
          style={
            panelInCart
              ? {
                  backgroundColor: "rgba(141, 198, 63, 0.15)",
                  color: "#154D31",
                  border: "1px solid #88D45D",
                  cursor: "default",
                }
              : {
                  backgroundColor: "#C6A04B",
                  color: "#FFFFFF",
                  border: "none",
                }
          }
        >
          {panelInCart ? (
            <>
              <Check className="w-4 h-4" />
              Full panel in cart
            </>
          ) : (
            <>
              Add full panel — {formatCurrency(bundlePrice)}
            </>
          )}
        </button>
      </div>

      {/* ── Component table ────────────────────────────────────────── */}
      <div className="px-5 py-4">
        <h4
          className="text-xs font-semibold uppercase tracking-wider mb-3"
          style={{ color: "#154D31" }}
        >
          Or add individual tests
        </h4>
        <ul className="divide-y" style={{ borderColor: "#E5E2D4" }}>
          {resolved.map((r) => {
            const isNested = !!r.nestedIncludes;
            const inCart = r.test?.sku
              ? inCartSkus.has(r.test.sku.toUpperCase())
              : false;
            const canAdd = !!r.test && r.test.price_cad !== null && !inCart;
            const showingNested = showNested.has(r.code);
            const displayName = r.test?.name ?? r.fallbackName;
            return (
              <li
                key={r.code}
                className="py-3 flex flex-col sm:flex-row sm:items-start gap-3"
                style={{ borderColor: "#E5E2D4" }}
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline gap-2 flex-wrap">
                    <span
                      className="text-sm font-semibold"
                      style={{ color: "#092819" }}
                    >
                      {displayName}
                    </span>
                    {r.test?.sku && (
                      <span
                        className="text-[10px] font-mono"
                        style={{ color: "#C6A04B" }}
                      >
                        {r.test.sku}
                      </span>
                    )}
                    {isNested && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleNested(r.code);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full border transition-colors"
                        style={{
                          borderColor: "#C6A04B",
                          color: "#C6A04B",
                          backgroundColor: "rgba(198,160,75,0.08)",
                        }}
                        aria-expanded={showingNested}
                      >
                        Includes {r.nestedIncludes!.length}
                        <ChevronDown
                          className="w-3 h-3 transition-transform"
                          style={{
                            transform: showingNested
                              ? "rotate(180deg)"
                              : "rotate(0deg)",
                          }}
                        />
                      </button>
                    )}
                  </div>
                  {r.test?.panel_component_blurb && (
                    <p
                      className="text-xs leading-snug mt-1"
                      style={{ color: "rgba(9, 40, 25, 0.75)" }}
                    >
                      {r.test.panel_component_blurb}
                    </p>
                  )}
                  {isNested && showingNested && (
                    <ul
                      className="mt-2 pl-3 flex flex-wrap gap-x-3 gap-y-1 text-[11px]"
                      style={{
                        color: "rgba(9, 40, 25, 0.7)",
                        borderLeft: "2px solid #C6A04B",
                      }}
                    >
                      {r.nestedIncludes!.map((n) => (
                        <li key={`${r.code}-${n.code}`}>{n.name}</li>
                      ))}
                    </ul>
                  )}
                  {!r.test && (
                    <p
                      className="text-[11px] italic mt-1"
                      style={{ color: "rgba(9, 40, 25, 0.5)" }}
                    >
                      Not individually available
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-3 sm:min-w-[180px] sm:justify-end">
                  {r.priceCad > 0 && (
                    <span
                      className="text-sm font-semibold"
                      style={{ color: "#C6A04B" }}
                    >
                      {formatCurrency(r.priceCad)}
                    </span>
                  )}
                  {canAdd ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleAddComponent(r);
                      }}
                      className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors"
                      style={{
                        border: "1px solid #C6A04B",
                        color: "#C6A04B",
                        backgroundColor: "#FFFFFF",
                      }}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add
                    </button>
                  ) : inCart ? (
                    <span
                      className="inline-flex items-center gap-1 text-xs font-semibold"
                      style={{ color: "#88D45D" }}
                    >
                      <Check className="w-3.5 h-3.5" />
                      In cart
                    </span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      {needsTuesday && <TuesdayNotice />}
    </div>
  );
}

function TuesdayNotice() {
  return (
    <div
      className="flex items-start gap-2 mx-5 mb-5 rounded-lg border px-3 py-2 text-xs"
      style={{
        backgroundColor: "rgba(196, 151, 58, 0.08)",
        borderColor: "#C6A04B",
        color: "#154D31",
      }}
    >
      <AlertTriangle
        className="w-3.5 h-3.5 shrink-0 mt-0.5"
        style={{ color: "#C6A04B" }}
      />
      <p>
        <strong style={{ color: "#C6A04B" }}>
          Tuesday morning collection required.
        </strong>{" "}
        This panel contains Potassium, which must ship same-day to the
        laboratory. Your collection appointment must be booked on a
        Tuesday morning.
      </p>
    </div>
  );
}

