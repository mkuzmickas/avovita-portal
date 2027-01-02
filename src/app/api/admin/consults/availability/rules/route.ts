import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/requireAdmin";

export const runtime = "nodejs";

const ALL_PRODUCTS = ["consult", "consult_virtual", "oligoscan"] as const;

/**
 * POST /api/admin/consults/availability/rules
 *
 * Body: { weekday: 0..6, start_time: "HH:MM", allowed_products: string[] }
 *
 * Creates a weekly recurring slot. Upserts on (weekday, start_time) so
 * re-adding the same slot behaves like an edit rather than erroring.
 */
export async function POST(request: NextRequest) {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;
  const service = gate;

  const body = await request.json().catch(() => null);
  if (!body) {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const weekday = Number(body.weekday);
  const startTime = String(body.start_time ?? "").trim();
  const allowedProducts = Array.isArray(body.allowed_products)
    ? body.allowed_products.filter(
        (p: unknown): p is string => typeof p === "string",
      )
    : [];

  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
    return NextResponse.json(
      { error: "weekday must be 0..6" },
      { status: 400 },
    );
  }
  if (!/^\d{2}:\d{2}$/.test(startTime)) {
    return NextResponse.json(
      { error: "start_time must be HH:MM" },
      { status: 400 },
    );
  }
  const products = allowedProducts.filter((p: string) =>
    (ALL_PRODUCTS as readonly string[]).includes(p),
  );
  if (products.length === 0) {
    return NextResponse.json(
      { error: "Pick at least one product for this slot" },
      { status: 400 },
    );
  }

  const { data, error } = await service
    .from("consult_availability_rules")
    .upsert(
      {
        weekday,
        start_time: startTime,
        allowed_products: products,
        active: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "weekday,start_time" },
    )
    .select("*")
    .single();

  if (error) {
    console.error("[admin/rules POST] upsert failed", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ rule: data });
}
