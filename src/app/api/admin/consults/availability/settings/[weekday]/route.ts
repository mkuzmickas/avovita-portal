import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/requireAdmin";

export const runtime = "nodejs";

/**
 * PUT /api/admin/consults/availability/settings/[weekday]
 *
 * Upserts per-weekday settings. Body:
 *   { hard_end_time: "HH:MM" | null, active: boolean }
 *
 * Passing active=false effectively disables every rule for that day
 * without having to delete them — Jenna can pause Thursdays for a
 * month by flipping one toggle.
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ weekday: string }> },
) {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;
  const service = gate;

  const { weekday: weekdayStr } = await params;
  const weekday = Number(weekdayStr);
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
    return NextResponse.json(
      { error: "weekday must be 0..6" },
      { status: 400 },
    );
  }

  const body = await request.json().catch(() => ({}));
  const hardEnd =
    typeof body?.hard_end_time === "string" && /^\d{2}:\d{2}$/.test(body.hard_end_time)
      ? body.hard_end_time
      : null;
  const active = body?.active !== false;

  const { data, error } = await service
    .from("consult_weekday_settings")
    .upsert(
      {
        weekday,
        hard_end_time: hardEnd,
        active,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "weekday" },
    )
    .select("*")
    .single();
  if (error) {
    console.error("[admin/settings PUT] upsert failed", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ setting: data });
}
