import { Suspense } from "react";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { CatalogueClient } from "@/components/catalogue/CatalogueClient";
import { CatalogueSkeleton } from "@/components/catalogue/Skeleton";
import { pickPanels } from "@/lib/catalogue/panels";
import type { CatalogueTest } from "@/components/catalogue/types";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Lab Test Catalogue",
  description:
    "Browse private lab tests available for in-home collection in Calgary. Hormones, fertility, autoimmune, heart health, cancer screening, and more — delivered by Mayo Clinic Laboratories, Armin Labs, Dynacare, ReligenDx, and Precision Epigenomics.",
  openGraph: {
    title: "Lab Test Catalogue — AvoVita",
    description:
      "Browse private lab tests available for in-home collection in Calgary.",
    type: "website",
  },
};

export default function TestsPage() {
  return (
    <Suspense fallback={<CatalogueSkeleton />}>
      <CatalogueData />
    </Suspense>
  );
}

async function CatalogueData() {
  const supabase = await createClient();

  // Fetch all active tests with lab joined — single query, then split client-side
  const { data: testsRaw } = await supabase
    .from("tests")
    .select(
      `
      id,
      name,
      slug,
      description,
      panel_component_blurb,
      category,
      price_cad,
      turnaround_display,
      specimen_type,
      ship_temp_legacy_freeform,
      ship_temp,
      handling_instructions,
      stability_days,
      stability_days_frozen,
      search_priority,
      collection_method,
      featured,
      sku,
      requisition_url,
      panel_tests,
      lab:labs(id, name)
      `
    )
    .eq("active", true)
    .order("name", { ascending: true });

  type RawRow = Omit<CatalogueTest, "lab" | "sales_count"> & {
    lab: { id: string; name: string } | { id: string; name: string }[] | null;
  };

  // Sales-based ranking input (Mike, Oct 2026). Group every test
  // line_item by test_id and count — gives us a popularity signal to
  // break ties in the catalogue sort so Men's Hormone Panel floats
  // above alphabetically-first obscurities, Vitamin D leads Vitamins,
  // etc. All-time rather than trailing-N-days — the portal is still
  // young enough that recent-window counts would be too noisy.
  const { data: salesRaw } = await supabase
    .from("order_lines")
    .select("test_id")
    .eq("line_type", "test")
    .not("test_id", "is", null);
  const salesByTestId = new Map<string, number>();
  for (const row of (salesRaw ?? []) as Array<{ test_id: string | null }>) {
    if (!row.test_id) continue;
    salesByTestId.set(row.test_id, (salesByTestId.get(row.test_id) ?? 0) + 1);
  }

  const allTests: CatalogueTest[] = ((testsRaw ?? []) as unknown as RawRow[]).map(
    (row) => {
      const lab = Array.isArray(row.lab) ? row.lab[0] : row.lab;
      return {
        ...row,
        sales_count: salesByTestId.get(row.id) ?? 0,
        lab: lab ?? { id: "", name: "—" },
      };
    }
  );

  // Featured tests, sorted so no-requisition tests always lead. This is
  // ORDER BY, NOT WHERE — a requisition-required test can still be
  // featured (admin campaigns for FRAT / EpiSeek / etc.), it just
  // can't be the OPENER on /tests. The opening impression must not be
  // "you need a doctor's note" — that's the single most common reason
  // a first-timer bounces from private-lab-testing. DO NOT convert
  // this into a filter (`filter(t => !t.requisition_url)`) — you'd
  // silently make it impossible to promote requisition-required tests
  // from the admin UI and six months from now nobody will remember
  // why the featured flag "doesn't work" for FRAT.
  const featuredTests = allTests
    .filter((t) => t.featured)
    .sort((a, b) => {
      const aReq = !!a.requisition_url;
      const bReq = !!b.requisition_url;
      if (aReq !== bReq) return aReq ? 1 : -1;
      return a.name.localeCompare(b.name);
    });
  const panelTests = pickPanels(allTests);

  const categories = Array.from(
    new Set(allTests.map((t) => t.category).filter((c): c is string => !!c))
  ).sort();

  const labs = Array.from(new Set(allTests.map((t) => t.lab.name))).sort();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <CatalogueClient
      featuredTests={featuredTests}
      panelTests={panelTests}
      allTests={allTests}
      categories={categories}
      labs={labs}
      isLoggedIn={!!user}
    />
  );
}
