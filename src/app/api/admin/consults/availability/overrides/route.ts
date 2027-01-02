import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/requireAdmin";

export const runtime = "nodejs";

const ALL_PRODUCTS = ["consult", "consult_virtual", "oligoscan"] as const;

/**
 * POST /api/admin/consults/availability/overrides
 *
 * Body for a whole-day block:
 *   { date: "YYYY-MM-DD", kind: "block", reason?: string }
 * Body for a time-range block (e.g. dentist appointment blocking noon):
 *   { date, kind: "block", start_time: "HH:MM", end_time: "HH:MM", reason? }
 * Body for a one-off add:
 *   { date, kind: "add", start_time: "HH:MM",
 *     allowed_products: ("consult"|"consult_virtual"|"oligoscan")[],
 *     reason? }
 */
export async function POST(request: NextRequest) {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;
  const service = gate;

  const body = await request.json().catch(() => null);
  if (!body) {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const date = String(body.date ?? "").trim();
  const kind = String(body.kind ?? "").trim();
  const startTime =
    typeof body.start_time === "string" && /^\d{2}:\d{2}$/.test(body.start_time)
      ? body.start_time
      : null;
  const endTime =
    typeof body.end_time === "string" && /^\d{2}:\d{2}$/.test(body.end_time)
      ? body.end_time
      : null;
  const reason = typeof body.reason === "string" ? body.reason.slice(0, 200) : null;
  const allowedProducts = Array.isArray(body.allowed_products)
    ? body.allowed_products.filter(
        (p: unknown): p is string =>
          typeof p === "string" &&
          (ALL_PRODUCTS as readonly string[]).includes(p),
      )
    : null;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: "date must be YYYY-MM-DD" }, { status: 400 });
  }
  if (kind !== "block" && kind !== "add") {
    return NextResponse.json(
      { error: "kind must be 'block' or 'add'" },
      { status: 400 },
    );
  }
  if (kind === "add") {
    if (!startTime) {
      return NextResponse.json(
        { error: "add overrides need a start_time" },
        { status: 400 },
      );
    }
    if (!allowedProducts || allowedProducts.length === 0) {
      return NextResponse.json(
        { error: "add overrides need at least one product" },
        { status: 400 },
      );
    }
  }

  const { data, error } = await service
    .from("consult_availability_overrides")
    .insert({
      date,
      kind,
      start_time: startTime,
      end_time: endTime,
      reason,
      allowed_products: allowedProducts,
      active: true,
    })
    .select("*")
    .single();
  if (error) {
    console.error("[admin/overrides POST] failed", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ override: data });
}
