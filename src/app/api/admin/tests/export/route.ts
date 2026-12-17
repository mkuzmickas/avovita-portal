import { NextRequest, NextResponse } from "next/server";
import {
  createClient,
  createServiceRoleClient,
} from "@/lib/supabase/server";
import { SHIP_TEMP_LABELS, type ShipTemp } from "@/lib/tests/shipTempDisplay";
import { FLOLABS_COLLECTION_COST_CAD } from "@/lib/costs/collection";
import type { Account } from "@/types/database";

export const runtime = "nodejs";

/**
 * GET /api/admin/tests/export
 *
 * Admin-only CSV dump of the full test catalogue with the fields Mike
 * needs for outside analysis (he pastes this into a ChatGPT business
 * analyst conversation). One row per test; one file; downloaded via
 * Content-Disposition so the browser hands it off as a .csv.
 *
 * Columns match what the prior ad-hoc CSVs carried (SKU, Name,
 * Category, Lab, Active, Cost CAD, Price CAD, Gross profit CAD,
 * Margin %) plus the operational fields a cost-of-goods analysis
 * actually needs: Ship Temp, Collection Method, Turnaround,
 * Specimen, Mayo Test ID.
 */
export async function GET(_request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  }
  const { data: account } = (await supabase
    .from("accounts")
    .select("role")
    .eq("id", user.id)
    .single()) as { data: Pick<Account, "role"> | null };
  if (account?.role !== "admin") {
    return NextResponse.json({ error: "Admin only." }, { status: 403 });
  }

  const service = createServiceRoleClient();
  const { data: testsRaw, error } = await service
    .from("tests")
    .select(
      `
      sku, name, category, active,
      cost_cad, price_cad,
      ship_temp, stability_days, stability_days_frozen,
      collection_method,
      turnaround_display, specimen_type, mayo_test_id,
      lab:labs(name)
    `,
    )
    .order("name", { ascending: true })
    // Catalogue exceeds Supabase's default 1000-row cap.
    .range(0, 9999);

  if (error) {
    return NextResponse.json(
      { error: `Catalogue lookup failed: ${error.message}` },
      { status: 500 },
    );
  }

  type Row = {
    sku: string | null;
    name: string;
    category: string | null;
    active: boolean;
    cost_cad: number | null;
    price_cad: number | null;
    ship_temp: ShipTemp | null;
    stability_days: number | null;
    stability_days_frozen: number | null;
    collection_method: string | null;
    turnaround_display: string | null;
    specimen_type: string | null;
    mayo_test_id: string | null;
    lab: { name: string } | { name: string }[] | null;
  };
  const rows = (testsRaw ?? []) as unknown as Row[];

  const header = [
    "SKU",
    "Name",
    "Category",
    "Lab",
    "Active",
    "Lab cost CAD",
    "FloLabs collection CAD",
    "Effective cost CAD",
    "Price CAD",
    "Gross profit CAD",
    "Margin %",
    "Ship Temp",
    "Stability Days (at ship temp)",
    "Stability Days (frozen)",
    "Collection Method",
    "Turnaround",
    "Specimen",
    "Mayo Test ID",
  ];

  const body = rows.map((t) => {
    const lab = Array.isArray(t.lab) ? t.lab[0] : t.lab;
    const labCost = t.cost_cad ?? 0;
    const price = t.price_cad ?? 0;
    // All-inclusive pricing (Dec 2026): single-test worst case folds
    // the $94 FloLabs collection into the effective cost. Kit tests
    // have no phlebotomist visit so stay at labCost. Multi-test
    // carts spread the collection and the per-test margin rises.
    const flolabsCost =
      t.collection_method === "self_collected_kit"
        ? 0
        : FLOLABS_COLLECTION_COST_CAD;
    const effectiveCost = labCost + flolabsCost;
    const gross = price - effectiveCost;
    const margin = price > 0 ? (gross / price) * 100 : 0;
    const shipTemp = t.ship_temp ? SHIP_TEMP_LABELS[t.ship_temp] : "";
    const collectionMethod =
      t.collection_method === "self_collected_kit"
        ? "Self-collected kit"
        : t.collection_method === "phlebotomist_draw"
          ? "Phlebotomist draw"
          : (t.collection_method ?? "");
    return [
      t.sku ?? "",
      t.name,
      t.category ?? "",
      lab?.name ?? "",
      t.active ? "yes" : "no",
      labCost.toFixed(2),
      flolabsCost.toFixed(2),
      effectiveCost.toFixed(2),
      price.toFixed(2),
      gross.toFixed(2),
      margin.toFixed(1),
      shipTemp,
      t.stability_days != null ? String(t.stability_days) : "",
      t.stability_days_frozen != null ? String(t.stability_days_frozen) : "",
      collectionMethod,
      t.turnaround_display ?? "",
      t.specimen_type ?? "",
      t.mayo_test_id ?? "",
    ];
  });

  const csv = [header, ...body].map(toCsvLine).join("\r\n") + "\r\n";

  const today = new Date().toISOString().slice(0, 10);
  const filename = `avovita-tests-${today}.csv`;

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

/**
 * CSV field quoting per RFC 4180: wrap in double quotes when the
 * field contains comma, quote, CR or LF; double any embedded quotes.
 * Numeric cells pass through unchanged — Excel/Sheets won't coerce
 * the leading-zero SKUs because the unquoted ones never have leading
 * zeros anyway.
 */
function toCsvLine(cells: string[]): string {
  return cells.map(quoteCsvCell).join(",");
}

function quoteCsvCell(cell: string): string {
  if (/[",\r\n]/.test(cell)) {
    return `"${cell.replace(/"/g, '""')}"`;
  }
  return cell;
}
