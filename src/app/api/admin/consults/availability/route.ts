import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/requireAdmin";

export const runtime = "nodejs";

/**
 * GET /api/admin/consults/availability
 *
 * Returns the full availability picture Jenna's editor renders:
 * weekly rules, per-weekday settings (wrap time, active), and every
 * active date-specific override from today forward.
 */
export async function GET() {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;
  const service = gate;

  const today = new Date().toLocaleDateString("en-CA", {
    timeZone: "America/Edmonton",
  });

  const [rulesRes, settingsRes, overridesRes] = await Promise.all([
    service
      .from("consult_availability_rules")
      .select("*")
      .order("weekday", { ascending: true })
      .order("start_time", { ascending: true }),
    service
      .from("consult_weekday_settings")
      .select("*")
      .order("weekday", { ascending: true }),
    service
      .from("consult_availability_overrides")
      .select("*")
      .gte("date", today)
      .order("date", { ascending: true }),
  ]);

  for (const res of [rulesRes, settingsRes, overridesRes]) {
    if (res.error) {
      console.error("[admin/consults/availability] read error", res.error);
      return NextResponse.json(
        { error: "Failed to load availability" },
        { status: 500 },
      );
    }
  }

  return NextResponse.json({
    rules: rulesRes.data ?? [],
    settings: settingsRes.data ?? [],
    overrides: overridesRes.data ?? [],
  });
}
