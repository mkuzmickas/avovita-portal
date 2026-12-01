"use client";

import { useState } from "react";
import Link from "next/link";
import { Clock, ShoppingCart, Check, ChevronDown, FileText, Download } from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import { renderInline } from "@/lib/catalogue/renderInline";
import { CollectionFeeQualifier } from "./CollectionFeeQualifier";
import { PanelIncludes } from "./PanelIncludes";
import { PanelBreakdown } from "./PanelBreakdown";
import type { CatalogueTest, CatalogueCartItem } from "./types";

interface TestCardProps {
  test: CatalogueTest;
  inCart: boolean;
  onAdd: (item: CatalogueCartItem) => void;
  /** Controlled by parent — when true, inline details are shown. */
  expanded?: boolean;
  /** Full live catalogue keyed by `sku.toUpperCase()` for the panel
   *  breakdown's per-component price + Add lookup. When absent the
   *  detail view falls back to the legacy PanelIncludes "name + code"
   *  list — degrades gracefully for non-panel consumers. */
  componentsBySku?: Map<string, CatalogueTest>;
  /** Upper-cased SKUs currently in the cart, used by PanelBreakdown
   *  to mute component "Add" buttons for already-added items. */
  inCartSkus?: ReadonlySet<string>;
}

export function TestCard({
  test,
  inCart,
  onAdd,
  expanded = false,
  componentsBySku,
  inCartSkus,
}: TestCardProps) {
  const [justAdded, setJustAdded] = useState(false);

  const hasPrice = test.price_cad !== null;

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
    setJustAdded(true);
    setTimeout(() => setJustAdded(false), 1500);
  };

  const handleAdd = (e: React.MouseEvent) => {
    e.stopPropagation();
    addTest();
  };

  const showInCart = inCart || justAdded;

  return (
    <article
      id={`test-${test.id}`}
      className="flex flex-col rounded-xl border overflow-hidden transition-colors h-full"
      style={{ backgroundColor: "#FFFFFF", borderColor: "#E5E2D4" }}
    >
      <div className="px-5 pt-5 pb-4 flex-1 flex flex-col">
        {/* Badges */}
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <span
            className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border"
            style={{
              backgroundColor: "#F7F6F0",
              borderColor: "#88D45D",
              color: "#88D45D",
            }}
          >
            {test.lab.name}
          </span>
          {test.category && (
            <span
              className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border"
              style={{
                backgroundColor: "#F7F6F0",
                borderColor: "#C6A04B",
                color: "#C6A04B",
              }}
            >
              {test.category}
            </span>
          )}
        </div>

        {/* Test name — links to /tests?test=SKU (or ?id= fallback) so the
            catalogue detail view scrolls/expands to this test. */}
        <h3
          className="font-heading font-semibold leading-tight mb-3 break-words"
          style={{
            color: "#092819",
            fontFamily: '"Cormorant Garamond", Georgia, serif',
            fontSize: "20px",
            overflowWrap: "anywhere",
          }}
        >
          <Link
            href={
              test.sku
                ? `/tests?test=${encodeURIComponent(test.sku)}`
                : `/tests?id=${test.id}`
            }
            onClick={(e) => e.stopPropagation()}
            className="test-card-title-link cursor-pointer"
            style={{ color: "inherit", textDecoration: "none" }}
          >
            {test.name}
          </Link>
        </h3>

        {/* Price */}
        <p
          className="font-semibold mb-1"
          style={{ color: "#C6A04B", fontSize: "26px" }}
        >
          {hasPrice ? (
            <>
              {formatCurrency(test.price_cad as number)}
              <span
                className="text-xs font-normal ml-1.5"
                style={{ color: "#154D31" }}
              >
                CAD
              </span>
            </>
          ) : (
            <span style={{ fontSize: "18px" }}>Contact us for pricing</span>
          )}
        </p>
        <CollectionFeeQualifier
          hasPrice={hasPrice}
          collectionMethod={test.collection_method}
          className="mb-2"
        />

        {/* Requisition required notice */}
        {test.requisition_url && (
          <div
            className="flex items-start gap-2 rounded-md border px-3 py-2 mb-3"
            style={{
              backgroundColor: "rgba(196,151,58,0.1)",
              borderColor: "#C6A04B",
            }}
          >
            <FileText
              className="w-3.5 h-3.5 shrink-0 mt-0.5"
              style={{ color: "#C6A04B" }}
            />
            <span className="text-xs" style={{ color: "#C6A04B" }}>
              Physician requisition required — must be present at time of collection
            </span>
          </div>
        )}

        {/* Included panel tests (collapsible) */}
        {test.panel_tests && test.panel_tests.length > 0 && (
          <PanelIncludes panelTests={test.panel_tests} variant="card" />
        )}

        {/* Turnaround */}
        {test.turnaround_display && (
          <div
            className="flex items-start gap-1.5 text-xs mb-4"
            style={{ color: "#154D31" }}
          >
            <Clock
              className="w-3.5 h-3.5 shrink-0 mt-0.5"
              style={{ color: "#88D45D" }}
            />
            <span
              className="min-w-0 flex-1 break-words"
              style={{ overflowWrap: "anywhere" }}
            >
              {test.turnaround_display}
            </span>
          </div>
        )}

        {/* Expanded inline details */}
        {expanded && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="mb-4 space-y-3"
          >
            {test.description && (
              <p
                className="text-sm leading-relaxed"
                style={{ color: "#154D31" }}
              >
                {renderInline(test.description)}
              </p>
            )}

            {/* Handling + Stability intentionally removed from the
                client-side view — Tuesday-only / short-stability
                tests are already flagged upstream (schedule-ack modal
                on add, dedicated banners on Step 3 + Step 4). Showing
                the raw fields here just added clutter to every card
                for the majority of tests where it's not actionable. */}

            {test.panel_tests && test.panel_tests.length > 0 && (
              componentsBySku ? (
                <PanelBreakdown
                  panel={test}
                  componentsBySku={componentsBySku}
                  inCartSkus={inCartSkus ?? new Set()}
                  onAddPanel={addTest}
                  onAddComponent={onAdd}
                />
              ) : (
                <PanelIncludes panelTests={test.panel_tests} variant="detail" />
              )
            )}

            {test.requisition_url && (
              <a
                href={test.requisition_url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm transition-colors"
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
          </div>
        )}

        <div className="flex-1" />

        {/* Add to cart — or Contact Us when no price */}
        {hasPrice ? (
          <button
            type="button"
            onClick={handleAdd}
            disabled={showInCart}
            className="flex items-center justify-center gap-2 w-full px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors"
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
            className="flex items-center justify-center gap-2 w-full px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors"
            style={{ backgroundColor: "#C6A04B", color: "#ffffff" }}
          >
            Contact Us to Order
          </a>
        )}

        {/* View Details indicator */}
        <div
          className="flex items-center justify-center gap-1 mt-3 text-xs font-medium select-none"
          style={{ color: "rgba(196, 151, 58, 0.75)" }}
        >
          <span>{expanded ? "Hide Details" : "View Details"}</span>
          <ChevronDown
            className="w-3.5 h-3.5 transition-transform duration-200"
            style={{
              transform: expanded ? "rotate(180deg)" : "rotate(0deg)",
            }}
          />
        </div>
      </div>
    </article>
  );
}

function DetailField({
  label,
  value,
}: {
  label: string;
  value: string | null;
}) {
  return (
    <div className="min-w-0">
      <p
        className="text-xs uppercase tracking-wider mb-0.5"
        style={{ color: "#4a7a56" }}
      >
        {label}
      </p>
      <p
        className="text-sm break-words"
        style={{ color: "#092819", overflowWrap: "anywhere" }}
      >
        {value ?? "—"}
      </p>
    </div>
  );
}

