import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/requireAdmin";

export const runtime = "nodejs";

/**
 * DELETE /api/admin/consults/availability/overrides/[id]
 *
 * Removes an override. Hard delete — overrides are self-describing
 * and cheap to re-create if Jenna changes her mind.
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
    .from("consult_availability_overrides")
    .delete()
    .eq("id", id);
  if (error) {
    console.error("[admin/overrides DELETE] failed", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
