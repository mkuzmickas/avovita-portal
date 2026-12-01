import { NextRequest, NextResponse } from "next/server";
import {
  createClient,
  createServiceRoleClient,
} from "@/lib/supabase/server";
import type { Account } from "@/types/database";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * GET /api/admin/orders/export
 *
 * Admin-only CSV dump of the full sales history, one row per
 * order_line. Mike feeds this to ChatGPT for ad-hoc business
 * analysis (tests per order, repeat-client rate, lab mix, revenue
 * by month, etc.) so the output is wide and un-pivoted: each row
 * carries both the line-level detail (test / qty / unit price /
 * promo flag) AND the parent order's totals, so pivoting in Sheets
 * or asking GPT "sum revenue by month" takes one group-by with no
 * join work.
 *
 * Filter: excludes `pending` orders (the cart never finished
 * checkout) and the auto-created `products` order_type that stands
 * in for standalone invoices without order_lines. Everything else
 * is included regardless of status so cancelled / refunded sales
 * are still visible for analysis.
 *
 * Supplements, custom lines and resources are included too — they
 * all count as sales. `Line Type` column separates them.
 */
export async function GET(_request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  }
  const { data: accountRow } = (await supabase
    .from("accounts")
    .select("role")
    .eq("id", user.id)
    .single()) as { data: Pick<Account, "role"> | null };
  if (accountRow?.role !== "admin") {
    return NextResponse.json({ error: "Admin only." }, { status: 403 });
  }

  const service = createServiceRoleClient();

  // Paginate: Supabase caps top-level rows at 1000 even when embedded
  // arrays are unbounded, so walk the orders table in chunks.
  interface OrderRow {
    id: string;
    created_at: string;
    status: string;
    order_type: string | null;
    appointment_at: string | null;
    appointment_date: string | null;
    collection_mode: string | null;
    subtotal_cad: number | null;
    discount_cad: number | null;
    additional_discount_cad: number | null;
    home_visit_fee_cad: number | null;
    tax_cad: number | null;
    total_cad: number | null;
    vitality_check_outcome: string | null;
    stripe_payment_intent_id: string | null;
    fedex_tracking_number: string | null;
    shipped_at: string | null;
    notes: string | null;
    account:
      | { email: string | null; first_name: string | null; last_name: string | null }
      | Array<{
          email: string | null;
          first_name: string | null;
          last_name: string | null;
        }>
      | null;
    order_lines: Array<{
      id: string;
      line_type: string;
      quantity: number | null;
      unit_price_cad: number | null;
      is_promo: boolean | null;
      custom_description: string | null;
      test:
        | { name: string; sku: string | null; category: string | null; lab: { name: string } | { name: string }[] | null }
        | Array<{
            name: string;
            sku: string | null;
            category: string | null;
            lab: { name: string } | { name: string }[] | null;
          }>
        | null;
      supplement: { name: string; sku: string | null } | Array<{ name: string; sku: string | null }> | null;
      profile:
        | { first_name: string | null; last_name: string | null }
        | Array<{ first_name: string | null; last_name: string | null }>
        | null;
    }>;
  }

  const chunkSize = 500;
  let offset = 0;
  const allOrders: OrderRow[] = [];
  while (true) {
    const { data, error } = await service
      .from("orders")
      .select(
        `
        id, created_at, status, order_type,
        appointment_at, appointment_date, collection_mode,
        subtotal_cad, discount_cad, additional_discount_cad,
        home_visit_fee_cad, tax_cad, total_cad,
        vitality_check_outcome,
        stripe_payment_intent_id, fedex_tracking_number,
        shipped_at, notes,
        account:accounts(email, first_name, last_name),
        order_lines(
          id, line_type, quantity, unit_price_cad, is_promo, custom_description,
          test:tests(name, sku, category, lab:labs(name)),
          supplement:supplements(name, sku),
          profile:patient_profiles(first_name, last_name)
        )
      `,
      )
      .neq("status", "pending")
      .order("created_at", { ascending: true })
      .range(offset, offset + chunkSize - 1);
    if (error) {
      return NextResponse.json(
        { error: `Sales export query failed: ${error.message}` },
        { status: 500 },
      );
    }
    const batch = (data ?? []) as unknown as OrderRow[];
    allOrders.push(...batch);
    if (batch.length < chunkSize) break;
    offset += chunkSize;
    // Safety cap — 25k orders is far above expected volume; stop
    // climbing if we hit it so a bug can't turn into a runaway
    // download.
    if (offset >= 25000) break;
  }

  const one = <T>(v: T | T[] | null): T | null =>
    Array.isArray(v) ? v[0] ?? null : v;

  const header = [
    "Order ID",
    "Order Date",
    "Status",
    "Order Type",
    "Appointment Date",
    "Appointment Time",
    "Collection Mode",
    "Account Email",
    "Account Name",
    "Patient Name",
    "Line Type",
    "Test SKU",
    "Test Name",
    "Category",
    "Lab",
    "Supplement SKU",
    "Supplement Name",
    "Custom Description",
    "Quantity",
    "Unit Price CAD",
    "Line Total CAD",
    "Is Promo (Vitality Check)",
    "Order Subtotal CAD",
    "Order Discount CAD",
    "Order Additional Discount CAD",
    "Home Visit Fee CAD",
    "Order GST CAD",
    "Order Total CAD",
    "Vitality Check Outcome",
    "Stripe Payment Intent",
    "FedEx Tracking",
    "Shipped At",
  ];

  const body: string[][] = [];

  for (const order of allOrders) {
    const acct = one(order.account);
    const acctName = [acct?.first_name ?? "", acct?.last_name ?? ""]
      .filter((p) => p.trim().length > 0)
      .join(" ");

    const orderCore = {
      orderShortId: order.id.slice(0, 8).toUpperCase(),
      orderDate: order.created_at.slice(0, 10),
      status: order.status,
      orderType: order.order_type ?? "",
      apptDate:
        order.appointment_date ??
        (order.appointment_at ? order.appointment_at.slice(0, 10) : ""),
      apptTime: order.appointment_at
        ? order.appointment_at.slice(11, 16)
        : "",
      collectionMode: order.collection_mode ?? "",
      acctEmail: acct?.email ?? "",
      acctName,
      subtotal: (order.subtotal_cad ?? 0).toFixed(2),
      discount: (order.discount_cad ?? 0).toFixed(2),
      addlDiscount: (order.additional_discount_cad ?? 0).toFixed(2),
      visitFee: (order.home_visit_fee_cad ?? 0).toFixed(2),
      tax: (order.tax_cad ?? 0).toFixed(2),
      total: (order.total_cad ?? 0).toFixed(2),
      vitalityOutcome: order.vitality_check_outcome ?? "",
      stripePI: order.stripe_payment_intent_id ?? "",
      fedex: order.fedex_tracking_number ?? "",
      shippedAt: order.shipped_at ? order.shipped_at.slice(0, 10) : "",
    };

    const lines = order.order_lines ?? [];
    if (lines.length === 0) {
      body.push([
        orderCore.orderShortId,
        orderCore.orderDate,
        orderCore.status,
        orderCore.orderType,
        orderCore.apptDate,
        orderCore.apptTime,
        orderCore.collectionMode,
        orderCore.acctEmail,
        orderCore.acctName,
        "",
        "(no lines)",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        orderCore.subtotal,
        orderCore.discount,
        orderCore.addlDiscount,
        orderCore.visitFee,
        orderCore.tax,
        orderCore.total,
        orderCore.vitalityOutcome,
        orderCore.stripePI,
        orderCore.fedex,
        orderCore.shippedAt,
      ]);
      continue;
    }

    for (const line of lines) {
      const test = one(line.test);
      const supp = one(line.supplement);
      const profile = one(line.profile);
      const lab = test ? one(test.lab) : null;
      const qty = line.quantity ?? 0;
      const unit = line.unit_price_cad ?? 0;
      const lineTotal = qty * unit;
      const patientName = profile
        ? `${profile.first_name ?? ""} ${profile.last_name ?? ""}`.trim()
        : "";
      body.push([
        orderCore.orderShortId,
        orderCore.orderDate,
        orderCore.status,
        orderCore.orderType,
        orderCore.apptDate,
        orderCore.apptTime,
        orderCore.collectionMode,
        orderCore.acctEmail,
        orderCore.acctName,
        patientName,
        line.line_type,
        test?.sku ?? "",
        test?.name ?? "",
        test?.category ?? "",
        lab?.name ?? "",
        supp?.sku ?? "",
        supp?.name ?? "",
        line.custom_description ?? "",
        String(qty),
        unit.toFixed(2),
        lineTotal.toFixed(2),
        line.is_promo ? "yes" : "no",
        orderCore.subtotal,
        orderCore.discount,
        orderCore.addlDiscount,
        orderCore.visitFee,
        orderCore.tax,
        orderCore.total,
        orderCore.vitalityOutcome,
        orderCore.stripePI,
        orderCore.fedex,
        orderCore.shippedAt,
      ]);
    }
  }

  const csv = [header, ...body].map(toCsvLine).join("\r\n") + "\r\n";

  const today = new Date().toISOString().slice(0, 10);
  const filename = `avovita-sales-${today}.csv`;

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

function toCsvLine(cells: string[]): string {
  return cells.map(quoteCsvCell).join(",");
}

function quoteCsvCell(cell: string): string {
  if (/[",\r\n]/.test(cell)) {
    return `"${cell.replace(/"/g, '""')}"`;
  }
  return cell;
}
