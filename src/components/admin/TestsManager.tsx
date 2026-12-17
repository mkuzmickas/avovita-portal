"use client";

import { useState, useMemo } from "react";
import {
  Search,
  Plus,
  Edit2,
  X,
  Loader2,
  AlertCircle,
  Check,
  Sparkles,
  Trash2,
  AlertTriangle,
} from "lucide-react";
import { formatCurrency, slugify } from "@/lib/utils";
import { getShortLabName } from "@/lib/labs/labDisplay";
import { effectiveCostCad } from "@/lib/costs/collection";
import { CopyLinkButton } from "./CopyLinkButton";
import { createClient } from "@/lib/supabase/client";
import { InsightsChatModal } from "@/components/catalogue/InsightsChatModal";
import {
  MISSING_DATA_COLOR,
  SHIP_TEMP_LABELS,
  SHIP_TEMP_VALUES,
  formatShipTempShort,
  isShippingIncomplete,
  stabilityColorForTest,
  type ShipTemp,
} from "@/lib/tests/shipTempDisplay";
import type {
  AdminTestRow,
  AdminLabRow,
} from "@/app/(admin)/admin/tests/page";

interface TestsManagerProps {
  initialTests: AdminTestRow[];
  labs: AdminLabRow[];
}

type EditableFields = {
  name: string;
  description: string;
  /** One-line "what it measures + who commonly orders it" blurb
   *  rendered in panel detail rows on /tests. See the Dec 2026
   *  panel-page refinements spec. */
  panel_component_blurb: string;
  category: string;
  price_cad: string;
  cost_cad: string;
  specimen_type: string;
  ship_temp: ShipTemp | "";
  handling_instructions: string;
  stability_days: string;
  stability_days_frozen: string;
  turnaround_display: string;
  turnaround_min_days: string;
  turnaround_max_days: string;
  lab_id: string;
  sku: string;
  mayo_test_id: string;
  collection_method: string;
  active: boolean;
  featured: boolean;
  /** String form for the input; "" → null in the payload, parsed
   *  integer otherwise. */
  search_priority: string;
};

const EMPTY_FORM: EditableFields = {
  name: "",
  description: "",
  panel_component_blurb: "",
  category: "",
  price_cad: "",
  cost_cad: "",
  specimen_type: "",
  ship_temp: "",
  handling_instructions: "",
  stability_days: "",
  stability_days_frozen: "",
  turnaround_display: "",
  turnaround_min_days: "",
  turnaround_max_days: "",
  lab_id: "",
  sku: "",
  mayo_test_id: "",
  collection_method: "phlebotomist_draw",
  active: true,
  featured: false,
  search_priority: "0",
};

const MAYO_URL_BASE = "https://mayocliniclabs.com/test-catalog/overview/";

export function TestsManager({ initialTests, labs }: TestsManagerProps) {
  const [tests, setTests] = useState<AdminTestRow[]>(initialTests);
  const [searchQuery, setSearchQuery] = useState("");
  const [labFilter, setLabFilter] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [featuredOnly, setFeaturedOnly] = useState(false);
  const [missingDataOnly, setMissingDataOnly] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);

  const scrollToTest = (testId: string) => {
    const el = document.getElementById(`test-${testId}`);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const categories = useMemo(() => {
    return Array.from(
      new Set(tests.map((t) => t.category).filter((c): c is string => !!c))
    ).sort();
  }, [tests]);

  const filtered = useMemo(() => {
    // Normalize both sides: lowercase, strip everything except letters
    // and digits. So "womens" matches "Women's" (straight OR curly
    // apostrophe), "menshormone" matches "MENS-HORMONE-PANEL", and
    // anything with parentheses or spaces still lines up. Handles any
    // Unicode punctuation the DB might have that specific regexes miss.
    const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
    const q = normalize(searchQuery);
    return tests.filter((t) => {
      if (q) {
        const matches =
          normalize(t.name).includes(q) ||
          (!!t.sku && normalize(t.sku).includes(q));
        if (!matches) return false;
      }
      if (labFilter !== "all" && t.lab_id !== labFilter) return false;
      if (categoryFilter !== "all" && t.category !== categoryFilter)
        return false;
      if (featuredOnly && !t.featured) return false;
      if (missingDataOnly && !isShippingIncomplete(t)) return false;
      return true;
    });
  }, [
    tests,
    searchQuery,
    labFilter,
    categoryFilter,
    featuredOnly,
    missingDataOnly,
  ]);

  const updateStock = async (testId: string, newQty: number) => {
    const safeQty = Math.max(0, Math.floor(newQty));
    const res = await fetch("/api/admin/tests/stock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ test_id: testId, stock_qty: safeQty }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({ error: "Unknown error" }));
      alert(`Failed to update stock: ${data.error ?? res.statusText}`);
      return;
    }
    setTests((prev) =>
      prev.map((t) => (t.id === testId ? { ...t, stock_qty: safeQty } : t))
    );
  };

  const saveEdit = async (testId: string, fields: EditableFields) => {
    const supabase = createClient();
    const shipTempPayload = buildShipTempPayload(fields);
    const payload = {
      name: fields.name,
      description: fields.description || null,
      panel_component_blurb: fields.panel_component_blurb.trim() || null,
      category: fields.category || null,
      price_cad: fields.price_cad ? parseFloat(fields.price_cad) : null,
      cost_cad: fields.cost_cad ? parseFloat(fields.cost_cad) : null,
      specimen_type: fields.specimen_type || null,
      handling_instructions: fields.handling_instructions || null,
      ...shipTempPayload,
      turnaround_display: fields.turnaround_display || null,
      turnaround_min_days: fields.turnaround_min_days
        ? parseInt(fields.turnaround_min_days, 10)
        : null,
      turnaround_max_days: fields.turnaround_max_days
        ? parseInt(fields.turnaround_max_days, 10)
        : null,
      lab_id: fields.lab_id,
      sku: fields.sku || null,
      mayo_test_id: fields.mayo_test_id || null,
      collection_method: fields.collection_method || "phlebotomist_draw",
      active: fields.active,
      featured: fields.featured,
      search_priority: parseSearchPriority(fields.search_priority),
    };

    const { error } = await supabase
      .from("tests")
      .update(payload)
      .eq("id", testId);

    if (error) {
      throw new Error(error.message);
    }

    const lab = labs.find((l) => l.id === fields.lab_id) ?? {
      id: fields.lab_id,
      name: "—",
    };

    setTests((prev) =>
      prev.map((t) =>
        t.id === testId
          ? ({ ...t, ...payload, lab } as AdminTestRow)
          : t
      )
    );
    setEditingId(null);
  };

  const deactivateTest = async (testId: string) => {
    const res = await fetch(`/api/admin/tests/${testId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: false }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error ?? "Failed to deactivate test");
    }
    setTests((prev) =>
      prev.map((t) => (t.id === testId ? { ...t, active: false } : t))
    );
    setEditingId(null);
  };

  const deleteTest = async (
    testId: string
  ): Promise<{ action: "deleted" | "deactivated"; message?: string }> => {
    const res = await fetch(`/api/admin/tests/${testId}`, {
      method: "DELETE",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error ?? "Failed to delete test");
    }
    if (data.action === "deleted") {
      setTests((prev) => prev.filter((t) => t.id !== testId));
    } else {
      // Server fell back to deactivation because order_lines exist.
      setTests((prev) =>
        prev.map((t) => (t.id === testId ? { ...t, active: false } : t))
      );
    }
    setEditingId(null);
    return {
      action: data.action as "deleted" | "deactivated",
      message: data.message as string | undefined,
    };
  };

  const createTest = async (fields: EditableFields) => {
    const supabase = createClient();
    const slug = slugify(fields.name);
    const shipTempPayload = buildShipTempPayload(fields);
    const payload = {
      name: fields.name,
      slug,
      description: fields.description || null,
      panel_component_blurb: fields.panel_component_blurb.trim() || null,
      category: fields.category || null,
      price_cad: fields.price_cad ? parseFloat(fields.price_cad) : null,
      cost_cad: fields.cost_cad ? parseFloat(fields.cost_cad) : null,
      specimen_type: fields.specimen_type || null,
      handling_instructions: fields.handling_instructions || null,
      ...shipTempPayload,
      turnaround_display: fields.turnaround_display || null,
      turnaround_min_days: fields.turnaround_min_days
        ? parseInt(fields.turnaround_min_days, 10)
        : null,
      turnaround_max_days: fields.turnaround_max_days
        ? parseInt(fields.turnaround_max_days, 10)
        : null,
      lab_id: fields.lab_id,
      sku: fields.sku || null,
      mayo_test_id: fields.mayo_test_id || null,
      collection_method: fields.collection_method || "phlebotomist_draw",
      active: fields.active,
      featured: fields.featured,
      search_priority: parseSearchPriority(fields.search_priority),
    };

    const { data, error } = await supabase
      .from("tests")
      .insert(payload)
      .select(
        `
        id, lab_id, name, slug, description, category, price_cad,
        turnaround_display, turnaround_min_days, turnaround_max_days,
        turnaround_note, specimen_type, ship_temp,
        handling_instructions, stability_days, stability_days_frozen,
        search_priority,
        active, featured, created_at, updated_at,
        sku, mayo_test_id, cost_cad, collection_method,
        track_inventory, stock_qty, low_stock_threshold
      `
      )
      .single();

    if (error || !data) {
      throw new Error(error?.message ?? "Failed to create test");
    }

    const lab = labs.find((l) => l.id === fields.lab_id) ?? {
      id: fields.lab_id,
      name: "—",
    };

    setTests((prev) => [
      { ...(data as unknown as Omit<AdminTestRow, "lab">), lab },
      ...prev,
    ]);
    setCreating(false);
  };

  return (
    <>
      {/* Filter row */}
      <div className="flex flex-col sm:flex-row gap-3 mb-4">
        <div className="relative flex-1">
          <Search
            className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none"
            style={{ color: "#6ab04c" }}
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by test name or SKU…"
            className="mf-input pl-10"
          />
        </div>
        <select
          value={labFilter}
          onChange={(e) => setLabFilter(e.target.value)}
          className="mf-input sm:max-w-[200px] cursor-pointer"
        >
          <option value="all">All Labs</option>
          {labs.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="mf-input sm:max-w-[200px] cursor-pointer"
        >
          <option value="all">All Categories</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <label
          className="flex items-center gap-2 px-3 rounded-lg border cursor-pointer shrink-0"
          style={{
            backgroundColor: featuredOnly ? "#1a3d22" : "transparent",
            borderColor: featuredOnly ? "#c4973a" : "#2d6b35",
          }}
        >
          <input
            type="checkbox"
            checked={featuredOnly}
            onChange={(e) => setFeaturedOnly(e.target.checked)}
            className="cursor-pointer"
            style={{ accentColor: "#c4973a" }}
          />
          <span
            className="text-sm font-medium"
            style={{ color: featuredOnly ? "#c4973a" : "#e8d5a3" }}
          >
            Featured only
          </span>
        </label>
        <label
          className="flex items-center gap-2 px-3 rounded-lg border cursor-pointer shrink-0"
          style={{
            backgroundColor: missingDataOnly ? "#1a3d22" : "transparent",
            borderColor: missingDataOnly ? MISSING_DATA_COLOR : "#2d6b35",
          }}
          title="Show only tests where ship_temp, stability_days, or (for refrigerated-or-frozen tests) stability_days_frozen is NULL"
        >
          <input
            type="checkbox"
            checked={missingDataOnly}
            onChange={(e) => setMissingDataOnly(e.target.checked)}
            className="cursor-pointer"
            style={{ accentColor: MISSING_DATA_COLOR }}
          />
          <span
            className="text-sm font-medium"
            style={{
              color: missingDataOnly ? MISSING_DATA_COLOR : "#e8d5a3",
            }}
          >
            Missing stability/ship temp
          </span>
        </label>
        <button
          type="button"
          onClick={() => setAiOpen(true)}
          className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold border transition-colors shrink-0"
          style={{
            backgroundColor: "transparent",
            borderColor: "#c4973a",
            color: "#c4973a",
          }}
        >
          <Sparkles className="w-4 h-4" />
          Ask AvoVita
        </button>
        <button
          onClick={() => setCreating((v) => !v)}
          className="flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold transition-colors shrink-0"
          style={{ backgroundColor: "#c4973a", color: "#0a1a0d" }}
        >
          <Plus className="w-4 h-4" />
          {creating ? "Cancel New" : "Add New Test"}
        </button>
      </div>

      {/* New test inline form */}
      {creating && (
        <div className="mb-4">
          <InlineTestForm
            mode="create"
            labs={labs}
            categories={categories}
            initialFields={EMPTY_FORM}
            onCancel={() => setCreating(false)}
            onSubmit={createTest}
          />
        </div>
      )}

      {/* Table */}
      <div
        className="rounded-xl border overflow-hidden"
        style={{ backgroundColor: "#1a3d22", borderColor: "#2d6b35" }}
      >
        <div className="overflow-x-auto">
          {/* table-layout: fixed makes the colgroup widths binding rather
              than advisory — without it, nowrap cells (SKU, Status) blew
              past their intended share. */}
          <table className="w-full text-sm" style={{ tableLayout: "fixed" }}>
            <colgroup>
              <col style={{ width: "20%" }} />
              <col style={{ width: "7%" }} />
              <col style={{ width: "8%" }} />
              <col style={{ width: "12%" }} />
              <col style={{ width: "12%" }} />
              <col style={{ width: "10%" }} />
              <col style={{ width: "12%" }} />
              <col style={{ width: "8%" }} />
              <col style={{ width: "11%" }} />
            </colgroup>
            <thead>
              <tr style={{ backgroundColor: "#0f2614" }}>
                {[
                  "Name",
                  "SKU",
                  "Lab",
                  "Category",
                  "Ship Temp",
                  "Stability",
                  "Pricing",
                  "Status",
                  "",
                ].map((h, i) => (
                  <th
                    key={i}
                    className="px-3 py-3 text-left text-xs font-bold uppercase tracking-wider"
                    style={{
                      color: "#c4973a",
                      fontFamily: '"DM Sans", sans-serif',
                    }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="px-6 py-16 text-center"
                    style={{
                      backgroundColor: "#0a1a0d",
                      color: "#6ab04c",
                    }}
                  >
                    {tests.length === 0
                      ? "No tests yet"
                      : "No tests match your filters"}
                  </td>
                </tr>
              ) : (
                filtered.map((test, idx) => {
                  const rowBg = idx % 2 === 0 ? "#0a1a0d" : "#1a3d22";
                  const isEditing = editingId === test.id;

                  return (
                    <TestRow
                      key={test.id}
                      test={test}
                      rowBg={rowBg}
                      labs={labs}
                      categories={categories}
                      isEditing={isEditing}
                      onEdit={() => setEditingId(test.id)}
                      onCancel={() => setEditingId(null)}
                      onSave={(fields) => saveEdit(test.id, fields)}
                      onUpdateStock={updateStock}
                      onDeactivate={() => deactivateTest(test.id)}
                      onDelete={() => deleteTest(test.id)}
                    />
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <p className="mt-3 text-xs text-right" style={{ color: "#6ab04c" }}>
        Showing {filtered.length} of {tests.length} tests
      </p>

      <InsightsChatModal
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        onScrollToTest={scrollToTest}
      />
    </>
  );
}

// ─── Row + inline edit ──────────────────────────────────────────────────

function TestRow({
  test,
  rowBg,
  labs,
  categories,
  isEditing,
  onEdit,
  onCancel,
  onSave,
  onUpdateStock,
  onDeactivate,
  onDelete,
}: {
  test: AdminTestRow;
  rowBg: string;
  labs: AdminLabRow[];
  categories: string[];
  isEditing: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onSave: (fields: EditableFields) => Promise<void>;
  onUpdateStock: (testId: string, newQty: number) => Promise<void>;
  onDeactivate: () => Promise<void>;
  onDelete: () => Promise<{ action: "deleted" | "deactivated"; message?: string }>;
}) {
  const initialFields: EditableFields = {
    name: test.name,
    description: test.description ?? "",
    panel_component_blurb: test.panel_component_blurb ?? "",
    category: test.category ?? "",
    price_cad: test.price_cad != null ? String(test.price_cad) : "",
    cost_cad: test.cost_cad != null ? String(test.cost_cad) : "",
    specimen_type: test.specimen_type ?? "",
    ship_temp: test.ship_temp ?? "",
    handling_instructions: test.handling_instructions ?? "",
    stability_days:
      test.stability_days != null ? String(test.stability_days) : "",
    stability_days_frozen:
      test.stability_days_frozen != null
        ? String(test.stability_days_frozen)
        : "",
    turnaround_display: test.turnaround_display ?? "",
    turnaround_min_days:
      test.turnaround_min_days != null ? String(test.turnaround_min_days) : "",
    turnaround_max_days:
      test.turnaround_max_days != null ? String(test.turnaround_max_days) : "",
    lab_id: test.lab_id,
    sku: test.sku ?? "",
    mayo_test_id: test.mayo_test_id ?? "",
    collection_method: test.collection_method ?? "phlebotomist_draw",
    active: test.active,
    featured: test.featured,
    search_priority:
      test.search_priority != null ? String(test.search_priority) : "0",
  };

  return (
    <>
      <tr
        id={`test-${test.id}`}
        style={{
          backgroundColor: rowBg,
          borderTop: "1px solid #1a3d22",
        }}
      >
        <td className="px-3 py-4 font-medium" style={{ color: "#ffffff" }}>
          <div>{test.name}</div>
          {test.track_inventory && <StockBadge test={test} />}
        </td>
        <td
          className="px-3 py-4 whitespace-nowrap"
          style={{ color: "#ffffff" }}
        >
          {test.sku ?? "—"}
        </td>
        <td
          className="px-3 py-4 whitespace-nowrap"
          style={{ color: "#e8d5a3" }}
          title={test.lab.name}
        >
          {getShortLabName(test.lab.name)}
        </td>
        <td className="px-3 py-4" style={{ color: "#e8d5a3" }}>
          {test.category ?? "—"}
        </td>
        <td
          className="px-3 py-4 text-xs whitespace-nowrap"
          title={
            test.ship_temp ? SHIP_TEMP_LABELS[test.ship_temp] : "Ship temp not set"
          }
          style={{
            color:
              test.ship_temp == null ? MISSING_DATA_COLOR : "#e8d5a3",
          }}
        >
          {test.ship_temp == null
            ? "—"
            : formatShipTempShort(test.ship_temp)}
        </td>
        <td
          className="px-3 py-4 text-xs whitespace-nowrap"
          style={{
            color:
              test.stability_days == null ? MISSING_DATA_COLOR : "#e8d5a3",
          }}
          title={test.handling_instructions ?? ""}
        >
          {test.stability_days == null ? (
            "—"
          ) : (
            <span className="inline-flex items-center gap-1.5">
              {(() => {
                const dot = stabilityColorForTest(test);
                return dot ? (
                  <span
                    aria-hidden
                    className="inline-block w-2 h-2 rounded-full"
                    style={{ backgroundColor: dot }}
                  />
                ) : null;
              })()}
              {test.stability_days} days
              {test.ship_temp === "refrigerated_or_frozen" &&
                test.stability_days_frozen != null && (
                  <span style={{ opacity: 0.7 }}>
                    {" / "}
                    {test.stability_days_frozen} frozen
                  </span>
                )}
            </span>
          )}
        </td>
        <td className="px-3 py-4 whitespace-nowrap">
          <PricingCell
            price={test.price_cad}
            cost={test.cost_cad}
            collectionMethod={test.collection_method as "phlebotomist_draw" | "self_collected_kit" | null}
          />
        </td>
        <td className="px-3 py-4 whitespace-nowrap">
          <StatusCell active={test.active} featured={test.featured} />
        </td>
        <td className="px-3 py-4 text-right">
          <div className="flex items-center justify-end gap-2">
            {test.mayo_test_id && (
              <a
                href={`${MAYO_URL_BASE}${test.mayo_test_id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors"
                style={{
                  color: "#8dc63f",
                  border: "1px solid #2d6b35",
                  backgroundColor: "transparent",
                }}
              >
                Mayo ↗
              </a>
            )}
          <button
            onClick={isEditing ? onCancel : onEdit}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors"
            style={{
              color: "#c4973a",
              border: "1px solid #2d6b35",
              backgroundColor: "transparent",
            }}
          >
            {isEditing ? (
              <>
                <X className="w-3.5 h-3.5" />
                Close
              </>
            ) : (
              <>
                <Edit2 className="w-3.5 h-3.5" />
                Edit
              </>
            )}
          </button>
          </div>
        </td>
      </tr>

      {isEditing && (
        <tr style={{ backgroundColor: rowBg }}>
          <td colSpan={9} className="p-0">
            <div
              className="px-6 py-5 border-t"
              style={{
                borderColor: "#2d6b35",
                backgroundColor: "#0f2614",
              }}
            >
              <InlineTestForm
                mode="edit"
                labs={labs}
                categories={categories}
                initialFields={initialFields}
                onCancel={onCancel}
                onSubmit={onSave}
                stockTest={test}
                onUpdateStock={onUpdateStock}
                onDeactivate={onDeactivate}
                onDelete={onDelete}
                testName={test.name}
              />
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

// ─── Pricing cell (client price + cost + margin stacked) ───────────────
//
// Dec 2026 all-inclusive pricing: the catalogue price carries +$95 to
// cover the FloLabs collection on the first test in a cart. For admin
// margin math we fold the $94 FloLabs COGS into the effective cost
// (phlebotomist tests only) so the "Margin" chip reflects the
// single-test worst case, not the lab-cost-only figure that would
// look rosy on a $200 catalogue price with a $37 Mayo cost.

function PricingCell({
  price,
  cost,
  collectionMethod,
}: {
  price: number | null;
  cost: number | null;
  collectionMethod: "phlebotomist_draw" | "self_collected_kit" | null;
}) {
  if (price == null && cost == null) {
    return <span style={{ color: "#6ab04c" }}>—</span>;
  }
  const effectiveCost = effectiveCostCad(cost, collectionMethod);
  const includesCollection =
    collectionMethod !== "self_collected_kit" && cost != null;
  const margin =
    price != null && effectiveCost != null ? price - effectiveCost : null;
  const marginColor =
    margin == null
      ? "#6ab04c"
      : margin >= 50
        ? "#8dc63f"
        : margin >= 20
          ? "#c4973a"
          : "#e05252";
  return (
    <div className="leading-tight">
      <div className="font-semibold" style={{ color: "#c4973a" }}>
        {price != null ? formatCurrency(price) : "—"}
      </div>
      <div
        className="text-[11px] mt-0.5"
        style={{ color: "#6ab04c" }}
      >
        <span>
          Cost{" "}
          {effectiveCost != null ? formatCurrency(effectiveCost) : "—"}
        </span>
        <span style={{ opacity: 0.6 }}> · </span>
        <span style={{ color: marginColor }}>
          Margin {margin != null ? formatCurrency(margin) : "—"}
        </span>
      </div>
      {includesCollection && (
        <div
          className="text-[10px] mt-0.5"
          style={{ color: "#6ab04c", opacity: 0.7 }}
          title="Mayo wholesale plus $94 FloLabs collection — single-test worst case. Multi-test carts spread the collection across lines."
        >
          Lab ${(cost as number).toFixed(2)} + $94 collection
        </div>
      )}
    </div>
  );
}

// ─── Status cell (display-only active + featured pills) ────────────────

function StatusCell({
  active,
  featured,
}: {
  active: boolean;
  featured: boolean;
}) {
  return (
    <div className="flex flex-col gap-1 items-start">
      {active ? (
        <span
          className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold"
          style={{ backgroundColor: "#8dc63f", color: "#0a1a0d" }}
        >
          Active
        </span>
      ) : (
        <span
          className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border"
          style={{
            backgroundColor: "transparent",
            borderColor: "#6b7280",
            color: "#9ca3af",
          }}
        >
          Inactive
        </span>
      )}
      {featured && (
        <span
          className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold"
          style={{ backgroundColor: "#c4973a", color: "#0a1a0d" }}
        >
          Featured
        </span>
      )}
    </div>
  );
}

// ─── Stock badge (display-only, in Name cell) ───────────────────────────

function StockBadge({ test }: { test: AdminTestRow }) {
  const qty = test.stock_qty ?? 0;
  const threshold = test.low_stock_threshold ?? 2;
  const color =
    qty === 0 ? "#e05252" : qty <= threshold ? "#c4973a" : "#8dc63f";
  return (
    <div style={{ color, fontSize: "11px" }}>Stock: {qty}</div>
  );
}

// ─── Stock cell ─────────────────────────────────────────────────────────

function StockCell({
  test,
  onUpdateStock,
}: {
  test: AdminTestRow;
  onUpdateStock: (testId: string, newQty: number) => Promise<void>;
}) {
  const [input, setInput] = useState<string>(
    test.stock_qty != null ? String(test.stock_qty) : ""
  );
  const [busy, setBusy] = useState(false);

  if (!test.track_inventory) {
    return <span style={{ color: "#6ab04c" }}>—</span>;
  }

  const qty = test.stock_qty ?? 0;
  const threshold = test.low_stock_threshold ?? 2;
  const isOut = qty === 0;
  const isLow = !isOut && qty <= threshold;

  const color = isOut ? "#e05252" : isLow ? "#c4973a" : "#8dc63f";

  const step = async (delta: number) => {
    setBusy(true);
    try {
      const next = Math.max(0, qty + delta);
      await onUpdateStock(test.id, next);
      setInput(String(next));
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    const parsed = parseInt(input, 10);
    if (!Number.isFinite(parsed)) {
      setInput(String(qty));
      return;
    }
    if (parsed === qty) return;
    setBusy(true);
    try {
      await onUpdateStock(test.id, parsed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => step(-1)}
        disabled={busy || qty === 0}
        className="w-6 h-6 rounded flex items-center justify-center text-sm font-bold"
        style={{
          backgroundColor: "#2d6b35",
          color: "#e8d5a3",
          opacity: busy || qty === 0 ? 0.4 : 1,
        }}
        aria-label="Decrease stock"
      >
        −
      </button>
      <input
        type="number"
        min={0}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onBlur={submit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            (e.target as HTMLInputElement).blur();
          }
        }}
        disabled={busy}
        className="w-14 text-center rounded border text-sm font-semibold"
        style={{
          backgroundColor: "#0f2614",
          borderColor: color,
          color,
          padding: "2px 4px",
        }}
      />
      <button
        type="button"
        onClick={() => step(1)}
        disabled={busy}
        className="w-6 h-6 rounded flex items-center justify-center text-sm font-bold"
        style={{
          backgroundColor: "#2d6b35",
          color: "#e8d5a3",
          opacity: busy ? 0.4 : 1,
        }}
        aria-label="Increase stock"
      >
        +
      </button>
    </div>
  );
}

// ─── Toggle switch ──────────────────────────────────────────────────────

function ToggleSwitch({
  on,
  onClick,
  label,
  onLabel,
  offLabel,
}: {
  on: boolean;
  onClick: () => void;
  label: string;
  onLabel?: string;
  offLabel?: string;
}) {
  const visibleLabel = on ? (onLabel ?? label) : (offLabel ?? "Off");
  return (
    <button
      type="button"
      onClick={onClick}
      role="switch"
      aria-checked={on}
      aria-label={label}
      className="inline-flex items-center gap-1.5"
    >
      <span
        className="relative inline-block w-9 h-5 rounded-full transition-colors shrink-0"
        style={{
          backgroundColor: on ? "#8dc63f" : "#4b5563",
        }}
      >
        <span
          className="absolute top-0.5 w-4 h-4 rounded-full transition-transform"
          style={{
            backgroundColor: on ? "#0a1a0d" : "#e8d5a3",
            transform: on ? "translateX(18px)" : "translateX(2px)",
          }}
        />
      </span>
      <span className="text-sm whitespace-nowrap" style={{ color: "#ffffff" }}>
        {visibleLabel}
      </span>
    </button>
  );
}

// ─── Inline form (shared by create + edit) ──────────────────────────────

function InlineTestForm({
  mode,
  labs,
  categories,
  initialFields,
  onCancel,
  onSubmit,
  stockTest,
  onUpdateStock,
  onDeactivate,
  onDelete,
  testName,
}: {
  mode: "create" | "edit";
  labs: AdminLabRow[];
  categories: string[];
  initialFields: EditableFields;
  onCancel: () => void;
  onSubmit: (fields: EditableFields) => Promise<void>;
  stockTest?: AdminTestRow;
  onUpdateStock?: (testId: string, newQty: number) => Promise<void>;
  onDeactivate?: () => Promise<void>;
  onDelete?: () => Promise<{ action: "deleted" | "deactivated"; message?: string }>;
  testName?: string;
}) {
  const [fields, setFields] = useState<EditableFields>(initialFields);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState<
    null | "deactivate" | "delete"
  >(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const update = <K extends keyof EditableFields>(
    key: K,
    value: EditableFields[K]
  ) => {
    setFields((prev) => ({ ...prev, [key]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!fields.name.trim()) {
      setError("Name is required");
      return;
    }
    if (!fields.lab_id) {
      setError("Lab is required");
      return;
    }
    if (!fields.category.trim()) {
      setError(
        "Category is required — pick from the dropdown or choose 'Add new category'."
      );
      return;
    }
    setSaving(true);
    try {
      await onSubmit(fields);
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-xl border p-5 space-y-4"
      style={{ backgroundColor: "#1a3d22", borderColor: "#2d6b35" }}
    >
      <h3
        className="font-heading text-lg font-semibold"
        style={{
          color: "#ffffff",
          fontFamily: '"Cormorant Garamond", Georgia, serif',
        }}
      >
        {mode === "create" ? "New Test" : "Edit Test"}
      </h3>

      {mode === "edit" && initialFields.sku && (
        <CopyLinkButton
          url={`${process.env.NEXT_PUBLIC_APP_URL ?? "https://portal.avovita.ca"}/tests?test=${encodeURIComponent(initialFields.sku)}`}
        />
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <Field label="Name" required>
          <input
            type="text"
            value={fields.name}
            onChange={(e) => update("name", e.target.value)}
            className="mf-input"
          />
        </Field>
        <Field label="Lab" required>
          <select
            value={fields.lab_id}
            onChange={(e) => update("lab_id", e.target.value)}
            className="mf-input cursor-pointer"
          >
            <option value="">Select lab…</option>
            {labs.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Category"
          required
          helper="Pick an existing category to keep the taxonomy consistent. Use 'Add new category' only when no existing one fits."
        >
          <CategoryPicker
            value={fields.category}
            categories={categories}
            onChange={(next) => update("category", next)}
          />
        </Field>
        <Field label="SKU">
          <input
            type="text"
            value={fields.sku}
            onChange={(e) => update("sku", e.target.value)}
            className="mf-input"
            placeholder="e.g. AVO-12345"
          />
        </Field>
        <Field
          label="Mayo Test ID"
          helper="Numeric ID from mayocliniclabs.com URL (e.g. 63416)"
        >
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={fields.mayo_test_id}
              onChange={(e) => update("mayo_test_id", e.target.value)}
              className="mf-input"
              placeholder="63416"
            />
            {fields.mayo_test_id.trim() && (
              <a
                href={`${MAYO_URL_BASE}${fields.mayo_test_id.trim()}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-semibold whitespace-nowrap"
                style={{ color: "#8dc63f" }}
              >
                View on Mayo ↗
              </a>
            )}
          </div>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Price (CAD)">
            <input
              type="number"
              step="0.01"
              value={fields.price_cad}
              onChange={(e) => update("price_cad", e.target.value)}
              className="mf-input"
            />
          </Field>
          <Field label="Cost (CAD)">
            <input
              type="number"
              step="0.01"
              value={fields.cost_cad}
              onChange={(e) => update("cost_cad", e.target.value)}
              className="mf-input"
            />
          </Field>
        </div>
        <Field label="Specimen Type">
          <input
            type="text"
            value={fields.specimen_type}
            onChange={(e) => update("specimen_type", e.target.value)}
            className="mf-input"
          />
        </Field>
        <Field label="Collection Method" helper="Self-collected kits incur a courier fee at checkout">
          <select
            value={fields.collection_method}
            onChange={(e) => update("collection_method", e.target.value)}
            className="mf-input cursor-pointer"
          >
            <option value="phlebotomist_draw">Phlebotomist draw (default)</option>
            <option value="self_collected_kit">Self-collected kit (stool/saliva)</option>
          </select>
        </Field>
        <Field
          label="Ship Temp"
          helper="Required shipping temperature. If Mayo lists BOTH a refrigerated and a frozen stability, pick 'Refrigerated or Frozen' and enter both numbers below. Ignore any ambient-only entry listed alongside them."
        >
          <ShipTempSelect
            value={fields.ship_temp}
            onChange={(next) => {
              update("ship_temp", next);
              // Re-check: clear the frozen value whenever the new
              // selection isn't refrigerated_or_frozen so we don't
              // violate the DB check constraint on save.
              if (next !== "refrigerated_or_frozen") {
                update("stability_days_frozen", "");
              }
            }}
          />
        </Field>
        {fields.ship_temp === "refrigerated_or_frozen" ? (
          <div className="grid grid-cols-2 gap-3">
            <Field
              label="Refrigerated stability (days)"
              helper="Days stable under refrigerated shipping."
            >
              <input
                type="number"
                min={1}
                value={fields.stability_days}
                onChange={(e) => update("stability_days", e.target.value)}
                className="mf-input"
                placeholder="e.g. 28"
              />
            </Field>
            <Field
              label="Frozen stability (days)"
              helper="Days stable under frozen shipping."
            >
              <input
                type="number"
                min={1}
                value={fields.stability_days_frozen}
                onChange={(e) =>
                  update("stability_days_frozen", e.target.value)
                }
                className="mf-input"
                placeholder="e.g. 30"
              />
            </Field>
          </div>
        ) : (
          <Field
            label="Stability (days)"
            helper={
              fields.ship_temp
                ? "Days from collection to lab arrival before results are compromised. Consult Mayo or lab documentation."
                : "Select a ship temp above first."
            }
          >
            <input
              type="number"
              min={1}
              value={fields.stability_days}
              onChange={(e) => update("stability_days", e.target.value)}
              className="mf-input"
              placeholder={
                fields.ship_temp
                  ? "e.g. 7"
                  : "Select ship temp first"
              }
              disabled={!fields.ship_temp}
            />
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Turnaround min (days)">
            <input
              type="number"
              value={fields.turnaround_min_days}
              onChange={(e) => update("turnaround_min_days", e.target.value)}
              className="mf-input"
            />
          </Field>
          <Field label="Turnaround max (days)">
            <input
              type="number"
              value={fields.turnaround_max_days}
              onChange={(e) => update("turnaround_max_days", e.target.value)}
              className="mf-input"
            />
          </Field>
        </div>
      </div>

      <Field label="Turnaround Display">
        <input
          type="text"
          value={fields.turnaround_display}
          onChange={(e) => update("turnaround_display", e.target.value)}
          className="mf-input"
          placeholder="e.g. Days performed: Mon-Fri | Report available: 1-3 days | Fasting: Yes"
        />
      </Field>

      <Field label="Description">
        <textarea
          value={fields.description}
          onChange={(e) => update("description", e.target.value)}
          className="mf-input"
          rows={3}
        />
      </Field>

      <Field
        label="Panel Component Blurb"
        helper="One-line description shown inside panel detail rows on /tests (e.g. Fatigue Bundle, Men's Hormone). Says WHAT it measures AND WHO commonly orders it. Descriptive, never diagnostic ('Common for anyone tracking X' — not 'if you have X'). 120-char cap, no trailing ellipsis. Leave blank to render no blurb row."
      >
        <input
          type="text"
          value={fields.panel_component_blurb}
          onChange={(e) => update("panel_component_blurb", e.target.value)}
          className="mf-input"
          maxLength={120}
          placeholder="e.g. Your morning stress hormone. Common for fatigue, poor sleep, stubborn weight."
        />
      </Field>

      <Field
        label="Handling Instructions"
        helper="Special collection or processing instructions for FloLabs (e.g., protect from light, centrifuge within 30 min, avoid hemolysis). Do NOT restate shipping stability — that's captured by the Ship Temp and stability fields above."
      >
        <textarea
          value={fields.handling_instructions}
          onChange={(e) => update("handling_instructions", e.target.value)}
          className="mf-input"
          rows={2}
        />
      </Field>

      {stockTest && stockTest.track_inventory && onUpdateStock && (
        <Field label="Stock">
          <StockCell test={stockTest} onUpdateStock={onUpdateStock} />
        </Field>
      )}

      <div
        className="rounded-lg border p-4"
        style={{ borderColor: "#2d6b35", backgroundColor: "#0f2614" }}
      >
        <p
          className="text-xs font-semibold uppercase tracking-wider mb-3"
          style={{ color: "#c4973a" }}
        >
          Visibility
        </p>
        <div className="flex flex-col sm:flex-row gap-4">
          <ToggleSwitch
            on={fields.active}
            onClick={() => update("active", !fields.active)}
            label="Active"
            onLabel="Active"
            offLabel="Inactive"
          />
          <ToggleSwitch
            on={fields.featured}
            onClick={() => update("featured", !fields.featured)}
            label="Featured"
            onLabel="Featured"
            offLabel="Not Featured"
          />
        </div>
        <div className="mt-4">
          <Field
            label="Search Priority"
            helper="Higher values rank higher in customer search results. Leave at 0 unless you specifically want to pin this test."
          >
            <input
              type="number"
              step="1"
              value={fields.search_priority}
              onChange={(e) => update("search_priority", e.target.value)}
              className="mf-input sm:max-w-[160px]"
              placeholder="0"
            />
          </Field>
        </div>
      </div>

      {error && (
        <div
          className="flex items-center gap-2 p-3 rounded-lg text-sm border"
          style={{
            backgroundColor: "rgba(224, 82, 82, 0.12)",
            borderColor: "#e05252",
            color: "#e05252",
          }}
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={saving}
          className="flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold transition-colors"
          style={{
            backgroundColor: "#c4973a",
            color: "#0a1a0d",
            opacity: saving ? 0.6 : 1,
          }}
        >
          {saving && <Loader2 className="w-4 h-4 animate-spin" />}
          {savedFlash && <Check className="w-4 h-4" />}
          {saving ? "Saving…" : savedFlash ? "Saved" : mode === "create" ? "Create" : "Save Changes"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="px-5 py-2.5 rounded-lg text-sm font-semibold border transition-colors"
          style={{
            color: "#e8d5a3",
            borderColor: "#2d6b35",
            backgroundColor: "transparent",
          }}
        >
          Cancel
        </button>
      </div>

      {/* Danger zone — only in edit mode, visually separated from the
          main action row so it can't be clicked by muscle memory. */}
      {mode === "edit" && onDeactivate && onDelete && (
        <div
          className="mt-6 rounded-lg border p-4"
          style={{
            borderColor: "#e05252",
            backgroundColor: "rgba(224, 82, 82, 0.06)",
          }}
        >
          <div className="flex items-center gap-2 mb-3">
            <AlertTriangle className="w-4 h-4" style={{ color: "#e05252" }} />
            <h4
              className="text-sm font-semibold uppercase tracking-wider"
              style={{ color: "#e05252" }}
            >
              Danger Zone
            </h4>
          </div>

          {!confirmingDelete ? (
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <p className="text-xs" style={{ color: "#e8d5a3" }}>
                Remove this test from the catalogue. If it has been
                ordered, it will be deactivated instead of deleted.
              </p>
              <button
                type="button"
                onClick={() => {
                  setConfirmingDelete(true);
                  setDeleteError(null);
                }}
                className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-colors shrink-0"
                style={{
                  backgroundColor: "transparent",
                  color: "#e05252",
                  border: "1px solid #e05252",
                }}
              >
                <Trash2 className="w-4 h-4" />
                Delete test…
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm" style={{ color: "#ffffff" }}>
                Are you sure you want to delete{" "}
                <strong style={{ color: "#e05252" }}>
                  {testName ?? "this test"}
                </strong>
                ? This cannot be undone. If this test has been ordered by
                clients, consider deactivating it instead.
              </p>

              {deleteError && (
                <div
                  className="flex items-center gap-2 p-3 rounded-lg text-sm border"
                  style={{
                    backgroundColor: "rgba(224, 82, 82, 0.12)",
                    borderColor: "#e05252",
                    color: "#e05252",
                  }}
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  {deleteError}
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-2">
                {/* Safer default — gold primary button */}
                <button
                  type="button"
                  disabled={deleteBusy !== null}
                  onClick={async () => {
                    setDeleteError(null);
                    setDeleteBusy("deactivate");
                    try {
                      await onDeactivate();
                    } catch (err) {
                      setDeleteError(
                        err instanceof Error
                          ? err.message
                          : "Failed to deactivate test"
                      );
                      setDeleteBusy(null);
                    }
                  }}
                  className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors"
                  style={{
                    backgroundColor: "#c4973a",
                    color: "#0a1a0d",
                    opacity: deleteBusy !== null ? 0.6 : 1,
                  }}
                >
                  {deleteBusy === "deactivate" && (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  )}
                  Deactivate instead (recommended)
                </button>

                {/* Destructive — red outline button */}
                <button
                  type="button"
                  disabled={deleteBusy !== null}
                  onClick={async () => {
                    setDeleteError(null);
                    setDeleteBusy("delete");
                    try {
                      const result = await onDelete();
                      if (result.action === "deactivated" && result.message) {
                        // Server fell back — tell the admin why.
                        alert(result.message);
                      }
                    } catch (err) {
                      setDeleteError(
                        err instanceof Error
                          ? err.message
                          : "Failed to delete test"
                      );
                      setDeleteBusy(null);
                    }
                  }}
                  className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors"
                  style={{
                    backgroundColor: "transparent",
                    color: "#e05252",
                    border: "1px solid #e05252",
                    opacity: deleteBusy !== null ? 0.6 : 1,
                  }}
                >
                  {deleteBusy === "delete" && (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  )}
                  <Trash2 className="w-4 h-4" />
                  Delete permanently
                </button>

                <button
                  type="button"
                  disabled={deleteBusy !== null}
                  onClick={() => {
                    setConfirmingDelete(false);
                    setDeleteError(null);
                  }}
                  className="px-4 py-2.5 rounded-lg text-sm font-semibold border transition-colors"
                  style={{
                    color: "#e8d5a3",
                    borderColor: "#2d6b35",
                    backgroundColor: "transparent",
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </form>
  );
}

/**
 * ShipTempSelect — strictly enumerated ship_temp values enforced
 * by the DB check constraint + ship_temp_enum. Blank maps to NULL
 * so missing data stays visibly missing.
 */
function ShipTempSelect({
  value,
  onChange,
}: {
  value: ShipTemp | "";
  onChange: (next: ShipTemp | "") => void;
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value as ShipTemp | "")}
      className="mf-input cursor-pointer"
    >
      <option value="">— Not set —</option>
      {SHIP_TEMP_VALUES.map((v) => (
        <option key={v} value={v}>
          {SHIP_TEMP_LABELS[v]}
        </option>
      ))}
    </select>
  );
}

/**
 * Parses the search-priority input string into an integer for the
 * payload. Empty / non-numeric → 0 (the column default). Negatives
 * are accepted — Mike could in theory de-prioritise a test below
 * unranked peers, though that's not a current use case.
 */
function parseSearchPriority(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed === "") return 0;
  const n = parseInt(trimmed, 10);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Coerces form strings into the exact payload shape the DB expects,
 * including the stability_days_frozen invariant enforced by the
 * stability_days_frozen_logic check constraint. Throws a user-facing
 * Error on invalid input so the form surface can display it.
 */
function buildShipTempPayload(fields: EditableFields): {
  ship_temp: ShipTemp | null;
  stability_days: number | null;
  stability_days_frozen: number | null;
} {
  const shipTemp = fields.ship_temp === "" ? null : fields.ship_temp;
  const parsePositiveInt = (raw: string, label: string): number | null => {
    if (!raw) return null;
    const n = parseInt(raw, 10);
    if (!Number.isFinite(n) || n <= 0) {
      throw new Error(`${label} must be a positive integer`);
    }
    return n;
  };
  const days = parsePositiveInt(fields.stability_days, "Stability (days)");
  const frozenDays = parsePositiveInt(
    fields.stability_days_frozen,
    "Frozen stability (days)"
  );
  if (shipTemp === "refrigerated_or_frozen") {
    if (days == null || frozenDays == null) {
      throw new Error(
        "Both refrigerated and frozen stability are required when ship temp is 'Refrigerated or Frozen'"
      );
    }
    return {
      ship_temp: shipTemp,
      stability_days: days,
      stability_days_frozen: frozenDays,
    };
  }
  if (frozenDays != null) {
    throw new Error(
      "Frozen stability can only be set when ship temp is 'Refrigerated or Frozen'"
    );
  }
  return {
    ship_temp: shipTemp,
    stability_days: days,
    stability_days_frozen: null,
  };
}

/**
 * CategoryPicker — dropdown of existing category names with a sentinel
 * "+ Add new category…" option that swaps the select for a text input
 * so admins can add a new category only when they explicitly opt in,
 * keeping the existing taxonomy tight by default.
 */
function CategoryPicker({
  value,
  categories,
  onChange,
}: {
  value: string;
  categories: string[];
  onChange: (next: string) => void;
}) {
  // If the current value is a category that doesn't exist in the list
  // (e.g. a legacy free-text value on an older test), treat it as
  // "adding new" so it remains editable and doesn't get dropped.
  const isExisting = value === "" || categories.includes(value);
  const [adding, setAdding] = useState(!isExisting && value !== "");

  if (adding) {
    return (
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="mf-input"
          placeholder="Enter new category name"
          autoFocus
        />
        <button
          type="button"
          onClick={() => {
            setAdding(false);
            onChange("");
          }}
          className="text-xs font-semibold whitespace-nowrap px-3 py-2 rounded-lg border"
          style={{
            color: "#e8d5a3",
            borderColor: "#2d6b35",
            backgroundColor: "transparent",
          }}
        >
          Use existing instead
        </button>
      </div>
    );
  }

  return (
    <select
      value={value}
      onChange={(e) => {
        const next = e.target.value;
        if (next === "__NEW__") {
          setAdding(true);
          onChange("");
          return;
        }
        onChange(next);
      }}
      className="mf-input cursor-pointer"
    >
      <option value="" disabled>
        Select a category…
      </option>
      {categories.map((c) => (
        <option key={c} value={c}>
          {c}
        </option>
      ))}
      <option value="__NEW__">+ Add new category…</option>
    </select>
  );
}

function Field({
  label,
  required,
  helper,
  children,
}: {
  label: string;
  required?: boolean;
  helper?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label
        className="block text-xs font-medium mb-1.5"
        style={{ color: "#e8d5a3" }}
      >
        {label}
        {required && <span style={{ color: "#e05252" }}> *</span>}
      </label>
      {children}
      {helper && (
        <p
          className="mt-1 text-xs"
          style={{ color: "#6ab04c" }}
        >
          {helper}
        </p>
      )}
    </div>
  );
}
