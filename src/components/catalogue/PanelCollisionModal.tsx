"use client";

import { useEffect } from "react";
import { AlertTriangle, X } from "lucide-react";
import type { PanelCollision } from "@/lib/catalogue/panelCollision";

/**
 * The warning dialog that fires when adding an item would create a
 * panel ↔ component duplicate in the cart. Required guard alongside
 * the per-component Add buttons on panel pages — without it a
 * customer could add Ferritin and then the Vitamins & Minerals
 * Essential Panel and pay $709 to receive one Ferritin result.
 *
 * Button layout varies by collision shape:
 *
 *   adding_panel_with_components_in_cart:
 *     [ Replace with panel ]   [ Keep both ]   [ Cancel ]
 *
 *   adding_component_already_in_panel_in_cart:
 *     [ Add anyway ]           [ Cancel ]
 *
 * "Replace with panel" exists only on the first shape because
 * removing the panel to add one component (the reverse) is a worse
 * outcome for the customer and doesn't need to be surfaced.
 *
 * Per the original Task 1 spec: "Offer to remove the duplicate. Do
 * not silently de-duplicate."
 */
interface Props {
  collision: PanelCollision;
  /** Add the new item AND remove the duplicate line(s) from the cart.
   *  Only called for shape (a). */
  onReplace: () => void;
  /** Add the new item anyway; leave the existing cart line in place. */
  onAddAnyway: () => void;
  /** Close the modal without adding anything. */
  onCancel: () => void;
}

export function PanelCollisionModal({
  collision,
  onReplace,
  onAddAnyway,
  onCancel,
}: Props) {
  // Lock body scroll + escape-to-cancel while the modal is open.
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

  const isPanelAdding =
    collision.shape === "adding_panel_with_components_in_cart";

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center px-4 py-6"
      style={{ backgroundColor: "rgba(0,0,0,0.65)" }}
      onClick={onCancel}
    >
      <div
        className="w-full max-w-md rounded-2xl border overflow-hidden"
        style={{
          backgroundColor: "#FFFFFF",
          borderColor: "#C6A04B",
          boxShadow: "0 12px 40px rgba(0,0,0,0.3)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-start justify-between gap-3 px-5 py-4 border-b"
          style={{ borderColor: "#E5E2D4", backgroundColor: "#FFFBEB" }}
        >
          <div className="flex items-start gap-2">
            <AlertTriangle
              className="w-5 h-5 shrink-0 mt-0.5"
              style={{ color: "#C6A04B" }}
            />
            <h3
              className="font-heading text-lg font-semibold leading-tight"
              style={{
                color: "#092819",
                fontFamily: '"Cormorant Garamond", Georgia, serif',
              }}
            >
              Already in your cart
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel"
            className="shrink-0 rounded-full p-1 transition-colors"
            style={{ color: "#4a7a56" }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-5 py-4 space-y-3">
          <p className="text-sm leading-relaxed" style={{ color: "#154D31" }}>
            {isPanelAdding
              ? `${collision.adding.name} includes the following test${collision.duplicates.length === 1 ? "" : "s"} you already have in your cart:`
              : `${collision.adding.name} is already covered by a panel in your cart:`}
          </p>
          <ul
            className="space-y-1.5 text-sm pl-3"
            style={{
              color: "#092819",
              borderLeft: "2px solid #C6A04B",
            }}
          >
            {collision.duplicates.map((d) => (
              <li key={d.cart_item_id} className="font-medium">
                {d.name}
              </li>
            ))}
          </ul>
          <p
            className="text-xs leading-relaxed mt-2"
            style={{ color: "rgba(9, 40, 25, 0.65)" }}
          >
            {isPanelAdding
              ? `Adding the panel without removing the duplicate${collision.duplicates.length === 1 ? "" : "s"} means you'll be billed for the same test twice.`
              : "This marker is already included in the panel — adding it separately means you'll be billed for the same result twice."}
          </p>
        </div>

        {/* Buttons */}
        <div
          className="px-5 py-4 border-t flex flex-col sm:flex-row gap-2 sm:gap-3 sm:justify-end"
          style={{ borderColor: "#E5E2D4", backgroundColor: "#F7F6F0" }}
        >
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-lg text-sm font-semibold transition-colors order-last sm:order-none"
            style={{
              backgroundColor: "transparent",
              color: "#154D31",
              border: "1px solid #4a7a56",
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onAddAnyway}
            className="px-4 py-2 rounded-lg text-sm font-semibold transition-colors"
            style={{
              backgroundColor: "transparent",
              color: "#4a7a56",
              border: "1px solid #4a7a56",
            }}
          >
            {isPanelAdding ? "Keep both" : "Add anyway"}
          </button>
          {isPanelAdding && (
            <button
              type="button"
              onClick={onReplace}
              className="px-4 py-2 rounded-lg text-sm font-semibold transition-colors"
              style={{
                backgroundColor: "#C6A04B",
                color: "#FFFFFF",
                border: "none",
              }}
            >
              Replace with panel
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
