"use client";

import { useState } from "react";
import { ChevronDown, Clock, ShoppingCart, Check, FileText, Download } from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import { renderInline } from "@/lib/catalogue/renderInline";
import { CollectionFeeQualifier } from "./CollectionFeeQualifier";
import { PanelIncludes } from "./PanelIncludes";
import { PanelBreakdown } from "./PanelBreakdown";
import {
  PanelSavingsBadge,
  PanelBoughtSeparately,
} from "./PanelSavingsLine";
import { useAnalytics } from "@/lib/analytics/useAnalytics";
import { cartItemId } from "./types";
import type { CatalogueTest, CatalogueCartItem, CartItem } from "./types";

interface TestTableProps {
  tests: CatalogueTest[];
  cart: CartItem[];
  onAdd: (item: CatalogueCartItem) => void;
  onClearFilters?: () => void;
  hasFiltersActive: boolean;
  totalTestsInDb: number;
  expandedId: string | null;
  onToggleExpand: (testId: string) => void;
  /** Test ID to highlight with gold border (deep-link ?test=SKU). */
  highlightedId?: string | null;
  /** Full live catalogue keyed by `sku.toUpperCase()`. Required for the
   *  new panel breakdown; absent → fall back to the legacy includes
   *  list. */
  componentsBySku?: Map<string, CatalogueTest>;
  /** Upper-cased SKUs currently in cart. */
  inCartSkus?: ReadonlySet<string>;
}

/**
 * Expandable catalogue table. The table element and header always render so
 * the user can see the catalogue structure even when there are zero results;
 * empty / no-filter-match states are shown as a colSpan row inside the tbody.
 */
export function TestTable({
  tests,
  cart,
  onAdd,
  onClearFilters,
  hasFiltersActive,
  totalTestsInDb,
  expandedId,
  onToggleExpand,
  highlightedId = null,
  componentsBySku,
  inCartSkus,
}: TestTableProps) {

  const isEmpty = tests.length === 0;
  const dbIsEmpty = totalTestsInDb === 0;

  return (
    <div
      id="catalogue-list"
      className="rounded-xl border overflow-hidden"
      style={{ backgroundColor: "#FFFFFF", borderColor: "#E5E2D4" }}
    >
      {/* Mobile card layout — replaces the sideways-scrolling table on
          phones. Price and Add-to-Cart are always visible; tap the card
          to expand its details. */}
      <div className="sm:hidden">
        {isEmpty ? (
          <div className="px-4 py-12 text-center" style={{ backgroundColor: "#FFFFFF" }}>
            {dbIsEmpty ? (
              <p style={{ color: "#4a7a56" }}>Test catalogue coming soon</p>
            ) : (
              <div className="space-y-4">
                <p style={{ color: "#4a7a56" }}>
                  No tests found matching your search
                </p>
                {hasFiltersActive && onClearFilters && (
                  <button
                    onClick={onClearFilters}
                    className="px-4 py-2 rounded-lg text-sm font-semibold"
                    style={{ backgroundColor: "#C6A04B", color: "#ffffff" }}
                  >
                    Clear Filters
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <ul className="divide-y" style={{ borderColor: "#E5E2D4" }}>
            {tests.map((test) => (
              <li key={test.id} style={{ borderColor: "#E5E2D4" }}>
                <TestMobileCard
                  test={test}
                  expanded={expandedId === test.id}
                  inCart={cart.some((c) => cartItemId(c) === `test:${test.id}`)}
                  highlighted={highlightedId === test.id}
                  onToggle={() => onToggleExpand(test.id)}
                  onAdd={onAdd}
                  componentsBySku={componentsBySku}
                  inCartSkus={inCartSkus}
                />
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Desktop table — hidden on phones */}
      <div className="hidden sm:block overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr style={{ backgroundColor: "#F7F6F0" }}>
              {(
                [
                  { label: "Test Name", mobile: true },
                  { label: "Lab", mobile: false },
                  { label: "Category", mobile: false },
                  { label: "Price", mobile: true },
                  { label: "Turnaround", mobile: false },
                ] as const
              ).map(({ label, mobile }) => (
                <th
                  key={label}
                  className={`px-5 py-3 text-left text-xs font-bold uppercase tracking-wider ${
                    mobile ? "" : "hidden sm:table-cell"
                  }`}
                  style={{
                    color: "#C6A04B",
                    fontFamily: '"DM Sans", sans-serif',
                  }}
                >
                  {label}
                </th>
              ))}
              <th
                className="px-5 py-3 text-right text-xs font-bold uppercase tracking-wider w-12"
                style={{
                  color: "#C6A04B",
                  fontFamily: '"DM Sans", sans-serif',
                }}
              >
                <span className="sr-only">Expand</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {isEmpty ? (
              <tr>
                <td
                  colSpan={6}
                  className="px-6 py-16 text-center"
                  style={{ backgroundColor: "#FFFFFF" }}
                >
                  {dbIsEmpty ? (
                    <p style={{ color: "#4a7a56" }}>
                      Test catalogue coming soon
                    </p>
                  ) : (
                    <div className="space-y-4">
                      <p style={{ color: "#4a7a56" }}>
                        No tests found matching your search
                      </p>
                      {hasFiltersActive && onClearFilters && (
                        <button
                          onClick={onClearFilters}
                          className="px-4 py-2 rounded-lg text-sm font-semibold transition-colors"
                          style={{
                            backgroundColor: "#C6A04B",
                            color: "#ffffff",
                          }}
                        >
                          Clear Filters
                        </button>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ) : (
              tests.map((test, idx) => {
                const expanded = expandedId === test.id;
                const inCart = cart.some((c) => cartItemId(c) === `test:${test.id}`);
                const rowBg = idx % 2 === 0 ? "#F7F6F0" : "#FFFFFF";
                const highlighted = highlightedId === test.id;

                return (
                  <TestTableRow
                    key={test.id}
                    test={test}
                    expanded={expanded}
                    inCart={inCart}
                    rowBg={rowBg}
                    highlighted={highlighted}
                    onToggle={() => onToggleExpand(test.id)}
                    onAdd={onAdd}
                    componentsBySku={componentsBySku}
                    inCartSkus={inCartSkus}
                  />
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ─── Single row + expanded panel ──────────────────────────────────────────────

interface TestTableRowProps {
  test: CatalogueTest;
  expanded: boolean;
  inCart: boolean;
  rowBg: string;
  highlighted: boolean;
  onToggle: () => void;
  onAdd: (item: CatalogueCartItem) => void;
  componentsBySku?: Map<string, CatalogueTest>;
  inCartSkus?: ReadonlySet<string>;
}

function TestTableRow({
  test,
  expanded,
  inCart,
  rowBg,
  highlighted,
  onToggle,
  onAdd,
  componentsBySku,
  inCartSkus,
}: TestTableRowProps) {
  const [justAdded, setJustAdded] = useState(false);
  const { trackEvent } = useAnalytics();

  const hasPrice = test.price_cad !== null;

  const handleToggle = () => {
    if (!expanded) {
      trackEvent("test_viewed", { test_id: test.id, test_name: test.name });
    }
    onToggle();
  };

  const addTest = () => {
    if (inCart || justAdded || !hasPrice) return;
    onAdd({
      line_type: "test" as const,
      test_id: test.id,
      test_name: test.name,
      sku: test.sku,
      price_cad: test.price_cad as number,
      lab_name: test.lab.name,
      quantity: 1,
      collection_method: test.collection_method,
    });
  };

  const handleAdd = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (inCart || justAdded || !hasPrice) return;
    addTest();
    setJustAdded(true);
    setTimeout(() => setJustAdded(false), 1500);
    // test_added_to_cart event is fired from CartContext.commitAdd
    // (single source of truth) so every add path counts — dropped
    // the local trackEvent here in the funnel-bug fix.
  };

  const showInCart = inCart || justAdded;

  return (
    <>
      {/* Highlight spacer — creates vertical breathing room above the gold frame */}
      {highlighted && (
        <tr aria-hidden="true">
          <td colSpan={6} style={{ padding: 0, height: "12px", backgroundColor: "transparent" }} />
        </tr>
      )}
      <tr
        id={highlighted ? "avovita-deeplink-header" : undefined}
        data-testid={`test-${test.id}`}
        onClick={handleToggle}
        className={`cursor-pointer transition-colors${highlighted ? " avovita-deeplink-row" : ""}`}
        style={{
          backgroundColor: highlighted ? "rgba(198,160,75,0.18)" : rowBg,
          borderTop: highlighted ? "3px solid #C6A04B" : "1px solid #E5E2D4",
          ...(highlighted && !expanded ? { borderBottom: "3px solid #C6A04B" } : {}),
        }}
      >
        <td className="px-5 py-4 font-medium" style={{ color: "#092819" }}>
          <div className="flex items-center gap-2 flex-wrap">
            <span>{test.name}</span>
            {test.requisition_url && (
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border"
                style={{
                  backgroundColor: "rgba(198,160,75,0.12)",
                  borderColor: "#C6A04B",
                  color: "#8a6d2a",
                }}
              >
                <FileText className="w-3 h-3" />
                Req. Required
              </span>
            )}
          </div>
          {/* SKU moved off the listing row (Dec 2026 refinements) —
              it means nothing to a buyer scanning a price column and
              cost a full line on every mobile row. Still rendered in
              the expanded detail via DetailField below, and still
              searchable via CatalogueClient's normalized-SKU filter. */}
        </td>
        <td
          className="hidden sm:table-cell px-5 py-4"
          style={{ color: "#154D31" }}
        >
          {test.lab.name}
        </td>
        <td
          className="hidden sm:table-cell px-5 py-4"
          style={{ color: "#154D31" }}
        >
          {test.category ?? "—"}
        </td>
        <td
          className="px-5 py-4 font-semibold"
          style={{ color: "#C6A04B" }}
        >
          <div className="flex items-center gap-2 whitespace-nowrap">
            <span>
              {hasPrice ? formatCurrency(test.price_cad as number) : "Contact us"}
            </span>
            <PanelSavingsBadge test={test} componentsBySku={componentsBySku} />
          </div>
          <PanelBoughtSeparately
            test={test}
            componentsBySku={componentsBySku}
          />
          <CollectionFeeQualifier
            hasPrice={hasPrice}
            collectionMethod={test.collection_method}
          />
        </td>
        <td
          className="hidden sm:table-cell px-5 py-4"
          style={{ color: "#154D31" }}
        >
          {test.turnaround_display ?? "—"}
        </td>
        <td className="px-5 py-4 text-right">
          <ChevronDown
            className="w-4 h-4 inline-block transition-transform duration-200"
            style={{
              color: "#C6A04B",
              transform: expanded ? "rotate(180deg)" : "rotate(0deg)",
            }}
          />
        </td>
      </tr>

      {/* Expanded detail panel */}
      <tr
        style={{
          backgroundColor: highlighted ? "rgba(198,160,75,0.18)" : rowBg,
          ...(highlighted ? { borderBottom: "3px solid #C6A04B" } : {}),
        }}
        className={highlighted ? "avovita-deeplink-row" : undefined}
      >
        <td colSpan={6} className="p-0">
          <div
            className="overflow-hidden transition-[max-height,opacity] duration-300 ease-in-out"
            style={{
              // Panels can have 12-16 component rows beneath their
              // headline + CTA, easily exceeding the single-test
              // ceiling. Use a generous panel ceiling so Men's Hormone
              // (12 rows) and Vitamins & Minerals Advanced (16 rows)
              // don't clip into the next catalogue row underneath.
              maxHeight: expanded
                ? test.panel_tests && test.panel_tests.length > 0
                  ? "2400px"
                  : "640px"
                : "0px",
              opacity: expanded ? 1 : 0,
            }}
          >
            <div
              className="px-6 py-5 border-t"
              style={{
                borderColor: "#E5E2D4",
                backgroundColor: "#F7F6F0",
              }}
            >
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-4">
                  {/* Panel savings box appears above the description so
                      the strongest argument (the saving) anchors the
                      page, not the price. See Mike's Dec 2026
                      panel-page refinements note — desktop was
                      anchoring on cost because this block used to
                      sit below a long description. */}
                  {test.panel_tests && test.panel_tests.length > 0 &&
                    componentsBySku && (
                      <PanelBreakdown
                        panel={test}
                        componentsBySku={componentsBySku}
                        inCartSkus={inCartSkus ?? new Set()}
                        onAddPanel={addTest}
                        onAddComponent={onAdd}
                      />
                    )}
                  {test.category && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border"
                        style={{
                          backgroundColor: "#FFFFFF",
                          borderColor: "#C6A04B",
                          color: "#C6A04B",
                        }}
                      >
                        {test.category}
                      </span>
                    </div>
                  )}
                  {test.description && (
                    <p
                      className="text-sm leading-relaxed"
                      style={{ color: "#154D31" }}
                    >
                      {renderInline(test.description)}
                    </p>
                  )}

                  {/* Handling + Stability intentionally removed from
                      the client-side view — short-stability tests
                      (CBC, metabolic panels, potassium, etc.) are
                      already flagged upstream via the schedule-ack
                      modal on add and dedicated banners at Step 3 +
                      Step 4. Showing the raw fields on every row was
                      clutter for the majority of tests where it's
                      not actionable. */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-3">
                    <DetailField
                      label="SKU"
                      value={test.sku}
                      mono
                      ariaLabel={
                        test.sku ? `Test code: ${test.sku}` : undefined
                      }
                    />
                  </div>

                  {test.turnaround_display && (
                    <div
                      className="flex items-center gap-2 text-sm pt-2"
                      style={{ color: "#154D31" }}
                    >
                      <Clock
                        className="w-4 h-4 shrink-0"
                        style={{ color: "#88D45D" }}
                      />
                      <span>{test.turnaround_display}</span>
                    </div>
                  )}

                  {test.requisition_url && (
                    <a
                      href={test.requisition_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm transition-colors self-start"
                      style={{
                        backgroundColor: "#C6A04B",
                        color: "#ffffff",
                        border: "none",
                        fontWeight: 600,
                      }}
                    >
                      <Download className="w-4 h-4" />
                      Download Requisition Form
                    </a>
                  )}

                  {test.panel_tests && test.panel_tests.length > 0 &&
                    !componentsBySku && (
                      <PanelIncludes
                        panelTests={test.panel_tests}
                        variant="detail"
                      />
                    )}
                </div>

                <div className="flex flex-col items-stretch lg:items-end justify-start gap-3">
                  <div className="text-left lg:text-right">
                    <p
                      className="text-3xl font-semibold"
                      style={{ color: "#C6A04B" }}
                    >
                      {hasPrice
                        ? formatCurrency(test.price_cad as number)
                        : "Contact us for pricing"}
                    </p>
                    <p className="text-xs" style={{ color: "#154D31" }}>
                      {hasPrice ? "CAD · " : ""}
                      {test.lab.name}
                    </p>
                    <CollectionFeeQualifier
                      hasPrice={hasPrice}
                      collectionMethod={test.collection_method}
                    />
                  </div>
                  {/* For panels, the only Add CTA lives inside the
                      savings box ("Add full panel — $699") so the
                      buyer never sees two identical buttons two
                      inches apart. Non-panel rows keep the right-rail
                      Add button. */}
                  {!(test.panel_tests && test.panel_tests.length > 0) && (
                    hasPrice ? (
                      <button
                        type="button"
                        onClick={handleAdd}
                        disabled={showInCart}
                        className="flex items-center justify-center gap-2 px-5 py-3 rounded-lg text-sm font-semibold transition-colors lg:min-w-[180px]"
                        style={
                          showInCart
                            ? {
                                backgroundColor: "rgba(141, 198, 63, 0.15)",
                                color: "#88D45D",
                                border: "1px solid #88D45D",
                                cursor: "default",
                              }
                            : {
                                backgroundColor: "#C6A04B",
                                color: "#ffffff",
                              }
                        }
                      >
                        {showInCart ? (
                          <>
                            <Check className="w-4 h-4" />
                            In Cart
                          </>
                        ) : (
                          <>
                            <ShoppingCart className="w-4 h-4" />
                            Add to Cart
                          </>
                        )}
                      </button>
                    ) : (
                      <a
                        href="mailto:support@avovita.ca"
                        onClick={(e) => e.stopPropagation()}
                        className="flex items-center justify-center gap-2 px-5 py-3 rounded-lg text-sm font-semibold transition-colors lg:min-w-[180px]"
                        style={{ backgroundColor: "#C6A04B", color: "#ffffff" }}
                      >
                        Contact Us to Order
                      </a>
                    )
                  )}
                </div>
              </div>
            </div>
          </div>
        </td>
      </tr>
      {/* Highlight spacer — creates vertical breathing room below the gold frame */}
      {highlighted && (
        <tr aria-hidden="true">
          <td colSpan={6} style={{ padding: 0, height: "12px", backgroundColor: "transparent" }} />
        </tr>
      )}
    </>
  );
}

// ─── Mobile card layout ───────────────────────────────────────────────────────
//
// Full-width card. Header row shows test name + SKU. Middle row shows
// price on the left and Add-to-Cart on the right — both always visible
// so users don't have to swipe or expand to buy. Tap the "Show details"
// footer to expand the description inline.

interface TestMobileCardProps {
  test: CatalogueTest;
  expanded: boolean;
  inCart: boolean;
  highlighted: boolean;
  onToggle: () => void;
  onAdd: (item: CatalogueCartItem) => void;
  componentsBySku?: Map<string, CatalogueTest>;
  inCartSkus?: ReadonlySet<string>;
}

function TestMobileCard({
  test,
  expanded,
  inCart,
  highlighted,
  onToggle,
  onAdd,
  componentsBySku,
  inCartSkus,
}: TestMobileCardProps) {
  const [justAdded, setJustAdded] = useState(false);
  const { trackEvent } = useAnalytics();
  const hasPrice = test.price_cad !== null;
  const showInCart = inCart || justAdded;

  const handleToggle = () => {
    if (!expanded) {
      trackEvent("test_viewed", { test_id: test.id, test_name: test.name });
    }
    onToggle();
  };

  const addTest = () => {
    if (inCart || justAdded || !hasPrice) return;
    onAdd({
      line_type: "test" as const,
      test_id: test.id,
      test_name: test.name,
      sku: test.sku,
      price_cad: test.price_cad as number,
      lab_name: test.lab.name,
      quantity: 1,
      collection_method: test.collection_method,
    });
  };

  const handleAdd = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (inCart || justAdded || !hasPrice) return;
    addTest();
    setJustAdded(true);
    setTimeout(() => setJustAdded(false), 1500);
  };

  return (
    <div
      style={{
        backgroundColor: highlighted ? "#24492b" : "#F7F6F0",
        borderLeft: highlighted ? "3px solid #C6A04B" : "none",
        paddingLeft: highlighted ? "13px" : "16px",
      }}
      className="pr-4 py-4"
    >
      <div className="mb-2">
        <div className="flex items-start gap-2 flex-wrap">
          <span className="font-medium" style={{ color: "#092819" }}>
            {test.name}
          </span>
          {test.requisition_url && (
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border"
              style={{
                backgroundColor: "rgba(196,151,58,0.1)",
                borderColor: "#C6A04B",
                color: "#C6A04B",
              }}
            >
              <FileText className="w-2.5 h-2.5" />
              Req. Required
            </span>
          )}
        </div>
        {/* SKU removed from mobile row — see desktop sibling. */}
      </div>

      {/* Price + Add-to-Cart row — always visible, no horizontal scroll */}
      <div className="flex items-center justify-between gap-3 mb-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <div
              className="font-semibold text-lg leading-tight"
              style={{ color: "#C6A04B" }}
            >
              {hasPrice
                ? formatCurrency(test.price_cad as number)
                : "Contact us"}
            </div>
            <PanelSavingsBadge test={test} componentsBySku={componentsBySku} />
          </div>
          <PanelBoughtSeparately
            test={test}
            componentsBySku={componentsBySku}
            variant="compact"
          />
          <div className="mt-0.5">
            <CollectionFeeQualifier
              hasPrice={hasPrice}
              collectionMethod={test.collection_method}
            />
          </div>
        </div>
        {hasPrice ? (
          <button
            type="button"
            onClick={handleAdd}
            disabled={showInCart}
            className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold"
            style={
              showInCart
                ? {
                    backgroundColor: "rgba(141, 198, 63, 0.15)",
                    color: "#88D45D",
                    border: "1px solid #88D45D",
                    cursor: "default",
                  }
                : {
                    backgroundColor: "#C6A04B",
                    color: "#ffffff",
                    border: 0,
                  }
            }
          >
            {showInCart ? (
              <>
                <Check className="w-3.5 h-3.5" />
                In Cart
              </>
            ) : (
              <>
                <ShoppingCart className="w-3.5 h-3.5" />
                Add
              </>
            )}
          </button>
        ) : (
          <a
            href="mailto:support@avovita.ca"
            onClick={(e) => e.stopPropagation()}
            className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold"
            style={{ backgroundColor: "#C6A04B", color: "#ffffff" }}
          >
            Contact
          </a>
        )}
      </div>

      {/* Expand toggle — full-width tap target */}
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={expanded}
        className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs"
        style={{
          color: "#154D31",
          backgroundColor: "transparent",
          border: "1px solid #E5E2D4",
        }}
      >
        {expanded ? "Hide details" : "Show details"}
        <ChevronDown
          className="w-3.5 h-3.5 transition-transform duration-200"
          style={{
            color: "#C6A04B",
            transform: expanded ? "rotate(180deg)" : "rotate(0deg)",
          }}
        />
      </button>

      {/* Expanded details — inline, no horizontal overflow */}
      <div
        className="overflow-hidden transition-[max-height,opacity] duration-300 ease-in-out"
        style={{
          // See desktop sibling at ~line 377 — panels need a bigger
          // ceiling than the single-test default or the component
          // list clips into the next catalogue card underneath.
          maxHeight: expanded
            ? test.panel_tests && test.panel_tests.length > 0
              ? "2400px"
              : "720px"
            : "0px",
          opacity: expanded ? 1 : 0,
        }}
      >
        <div
          className="mt-3 pt-3 border-t space-y-3"
          style={{ borderColor: "#E5E2D4" }}
        >
          {/* Mobile already placed the savings box above the fold —
              keep PanelBreakdown here as the first element so desktop
              layout can match mobile (not the other way round). */}
          {test.panel_tests && test.panel_tests.length > 0 &&
            componentsBySku && (
              <PanelBreakdown
                panel={test}
                componentsBySku={componentsBySku}
                inCartSkus={inCartSkus ?? new Set()}
                onAddPanel={addTest}
                onAddComponent={onAdd}
              />
            )}
          {test.category && (
            <span
              className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium border"
              style={{
                backgroundColor: "#FFFFFF",
                borderColor: "#C6A04B",
                color: "#C6A04B",
              }}
            >
              {test.category}
            </span>
          )}
          {test.description && (
            <p
              className="text-xs leading-relaxed"
              style={{ color: "#154D31" }}
            >
              {renderInline(test.description)}
            </p>
          )}
          <div className="text-[11px]" style={{ color: "#154D31" }}>
            <span style={{ color: "#4a7a56" }}>Lab: </span>
            {test.lab.name}
          </div>
          {test.turnaround_display && (
            <div
              className="flex items-center gap-1.5 text-xs"
              style={{ color: "#154D31" }}
            >
              <Clock className="w-3.5 h-3.5" style={{ color: "#88D45D" }} />
              <span>{test.turnaround_display}</span>
            </div>
          )}
          {test.requisition_url && (
            <a
              href={test.requisition_url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold"
              style={{ backgroundColor: "#C6A04B", color: "#ffffff" }}
            >
              <Download className="w-3.5 h-3.5" />
              Requisition Form
            </a>
          )}
          {test.panel_tests && test.panel_tests.length > 0 &&
            !componentsBySku && (
              <PanelIncludes panelTests={test.panel_tests} variant="detail" />
            )}
        </div>
      </div>
    </div>
  );
}

function DetailField({
  label,
  value,
  mono = false,
  ariaLabel,
}: {
  label: string;
  value: string | null;
  mono?: boolean;
  ariaLabel?: string;
}) {
  return (
    <div>
      <p
        className="text-xs uppercase tracking-wider mb-0.5"
        style={{ color: "#4a7a56" }}
      >
        {label}
      </p>
      <p
        className="text-sm"
        style={{
          color: "#092819",
          ...(mono
            ? {
                fontFamily:
                  'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace',
                letterSpacing: "0.5px",
              }
            : {}),
        }}
      >
        {value == null ? (
          "—"
        ) : ariaLabel ? (
          <span aria-label={ariaLabel}>{value}</span>
        ) : (
          value
        )}
      </p>
    </div>
  );
}

