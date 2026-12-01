import type { CatalogueTest, CartItem } from "@/components/catalogue/types";

/**
 * Detect panel ↔ component duplication in the cart.
 *
 * Shipped in Dec 2026 as the guard that was supposed to land alongside
 * the per-component Add buttons on panel pages. Without it, a customer
 * could add Ferritin for $110 then add the Vitamins & Minerals
 * Essential Panel for $599 and pay $709 to receive one Ferritin
 * result. The on-ramp created that failure mode; this guard closes it.
 *
 * Two collision shapes:
 *   (a) Adding a PANEL when the cart already holds one or more of its
 *       components. Offer: "Replace component with the panel" (removes
 *       the duplicate, adds the panel), or "Keep both" (acknowledged
 *       duplicate), or Cancel.
 *   (b) Adding a COMPONENT when the cart already holds a panel that
 *       includes it. Offer: "Add anyway" or Cancel. Removing the panel
 *       to add one component is a worse outcome, so that option is
 *       not surfaced.
 *
 * Nested panels resolve one level deep — if COVID_PANEL is in the
 * cart and the customer tries to add a thyroid marker, the collision
 * fires because COVID_PANEL nests the full Thyroid Function Panel.
 *
 * Returns null when there is no collision (the vast majority of
 * cart additions).
 */

export type CollisionShape =
  | "adding_panel_with_components_in_cart"
  | "adding_component_already_in_panel_in_cart";

export interface CartDuplicate {
  /** cartItemId key used by CartContext to identify the line for removal. */
  cart_item_id: string;
  /** What the cart shows the customer — e.g. "Ferritin". */
  name: string;
  /** Catalogue SKU of the duplicate line. */
  sku: string;
  /** Human sentence explaining why it's a duplicate — rendered in the
   *  modal. Context-specific per shape. */
  reason: string;
}

export interface PanelCollision {
  shape: CollisionShape;
  /** The item the customer is trying to add. */
  adding: {
    name: string;
    sku: string;
  };
  /** The already-in-cart line(s) that would collide. */
  duplicates: CartDuplicate[];
}

interface DetectArgs {
  /** The candidate test the customer clicked Add on. */
  newTest: Pick<CatalogueTest, "name" | "sku" | "panel_tests">;
  /** Current cart contents. */
  cart: CartItem[];
  /** Full catalogue keyed by `sku.toUpperCase()` — used to resolve
   *  panel membership for items already in the cart. */
  componentsBySku: Map<string, CatalogueTest>;
}

export function detectPanelCollision(args: DetectArgs): PanelCollision | null {
  const newSku = args.newTest.sku?.toUpperCase() ?? null;
  if (!newSku) return null;

  const newIsPanel =
    !!args.newTest.panel_tests && args.newTest.panel_tests.length > 0;

  // Build a quick index of cart test lines keyed by uppercased SKU.
  interface CartTest {
    cart_item_id: string;
    sku: string;
    name: string;
  }
  const cartTestLines: CartTest[] = [];
  for (const item of args.cart) {
    if (item.line_type !== "test") continue;
    if (!item.sku) continue;
    cartTestLines.push({
      cart_item_id: `test:${item.instance_id ?? item.test_id}`,
      sku: item.sku.toUpperCase(),
      name: item.test_name,
    });
  }

  // Shape (a): adding a PANEL, cart has one of its components.
  if (newIsPanel) {
    const panelComponentSkus = new Set<string>();
    for (const entry of args.newTest.panel_tests!) {
      panelComponentSkus.add(entry.code.toUpperCase());
      // Nested-panel resolution: if this entry is itself a panel,
      // its inner components also count as members of the outer
      // panel for dedup purposes.
      const nested = args.componentsBySku.get(entry.code.toUpperCase());
      if (nested?.panel_tests) {
        for (const inner of nested.panel_tests) {
          panelComponentSkus.add(inner.code.toUpperCase());
        }
      }
    }

    const duplicates: CartDuplicate[] = cartTestLines
      .filter((l) => panelComponentSkus.has(l.sku))
      .map((l) => ({
        cart_item_id: l.cart_item_id,
        name: l.name,
        sku: l.sku,
        reason: `${l.name} is already included in ${args.newTest.name}.`,
      }));

    if (duplicates.length === 0) return null;
    return {
      shape: "adding_panel_with_components_in_cart",
      adding: { name: args.newTest.name, sku: newSku },
      duplicates,
    };
  }

  // Shape (b): adding a COMPONENT, cart already has a panel that
  // contains it.
  const duplicates: CartDuplicate[] = [];
  for (const l of cartTestLines) {
    const panel = args.componentsBySku.get(l.sku);
    if (!panel || !panel.panel_tests || panel.panel_tests.length === 0) continue;
    // Direct containment.
    if (panel.panel_tests.some((e) => e.code.toUpperCase() === newSku)) {
      duplicates.push({
        cart_item_id: l.cart_item_id,
        name: l.name,
        sku: l.sku,
        reason: `${args.newTest.name} is already included in ${panel.name}.`,
      });
      continue;
    }
    // Nested containment (one level — e.g., Thyroid markers inside
    // COVID_PANEL via its THYROID_FUNCTION_PANEL entry).
    for (const entry of panel.panel_tests) {
      const nested = args.componentsBySku.get(entry.code.toUpperCase());
      if (!nested?.panel_tests) continue;
      if (nested.panel_tests.some((e) => e.code.toUpperCase() === newSku)) {
        duplicates.push({
          cart_item_id: l.cart_item_id,
          name: l.name,
          sku: l.sku,
          reason: `${args.newTest.name} is already included in the ${nested.name} that comes with ${panel.name}.`,
        });
        break;
      }
    }
  }

  if (duplicates.length === 0) return null;
  return {
    shape: "adding_component_already_in_panel_in_cart",
    adding: { name: args.newTest.name, sku: newSku },
    duplicates,
  };
}
