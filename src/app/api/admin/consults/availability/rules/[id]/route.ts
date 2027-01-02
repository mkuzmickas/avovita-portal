import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/requireAdmin";

export const runtime = "nodejs";

/**
 * DELETE /api/admin/consults/availability/rules/[id]
 *
 * Removes a weekly recurring slot. Does NOT touch existing bookings —
 * an appointment already scheduled at this time stays; only future
 * availability lookups stop surfacing it.
 */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;
  const service = gate;

  const { id } = await params;
  if (!id) {
    return NextResponse.json({ error: "Missing id" }, { status: 400 });
  }

  const { error } = await service
    .from("consult_availability_rules")
    .delete()
    .eq("id", id);
  if (error) {
    console.error("[admin/rules DELETE] failed", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
