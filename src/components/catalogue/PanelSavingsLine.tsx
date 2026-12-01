import { formatCurrency } from "@/lib/utils";
import { getPanelSavings } from "@/lib/catalogue/panelSavings";
import type { CatalogueTest } from "./types";

/**
 * Catalogue-listing badge + "bought separately" line for panels.
 *
 * Per the Dec 2026 "show panel savings in the catalogue listing"
 * refinements note: a visitor scrolling the catalogue sees a column
 * of prices with no value information. $699 reads as expensive
 * against $250, and the visitors who filter themselves out there
 * never reach the product page where the argument lives. A SAVE %
 * badge beside the price reframes the number before the customer
 * decides.
 *
 * Renders nothing for non-panel tests (null getPanelSavings), for
 * zero-savings panels (nothing to claim), and for panels whose
 * components couldn't be resolved against the live catalogue. The
 * words "bought separately" stay adjacent to the number — a bare
 * strikethrough on $1,543 reads as a former price, which it has
 * never been (Competition Act ordinary-selling-price area).
 */
interface Props {
  test: CatalogueTest;
  componentsBySku: Map<string, CatalogueTest> | undefined;
  /** Compact layout for mobile rows. Keeps the badge inline with the
   *  price and the comparison line sub-13px to fit the width. */
  variant?: "compact" | "normal";
}

export function PanelSavingsBadge({ test, componentsBySku }: Props) {
  const info = getPanelSavings(test, componentsBySku);
  if (!info || info.savings <= 0) return null;
  const pct = Math.round(info.savingsPct);
  return (
    <span
      className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase whitespace-nowrap"
      style={{
        backgroundColor: "#88D45D",
        color: "#0a1a0d",
        letterSpacing: "0.06em",
      }}
      aria-label={`Save ${pct} percent as a panel`}
    >
      Save {pct}%
    </span>
  );
}

export function PanelBoughtSeparately({ test, componentsBySku, variant = "normal" }: Props) {
  const info = getPanelSavings(test, componentsBySku);
  if (!info || info.savings <= 0) return null;
  const rounded = Math.round(info.partsTotal);
  return (
    <p
      className={`${variant === "compact" ? "text-[11px]" : "text-xs"} leading-snug`}
      style={{ color: "#4a7a56" }}
    >
      {formatCurrency(rounded)} bought separately
    </p>
  );
}
