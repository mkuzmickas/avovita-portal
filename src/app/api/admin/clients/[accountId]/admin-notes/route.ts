import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/requireAdmin";

export const runtime = "nodejs";

/**
 * PUT /api/admin/clients/[accountId]/admin-notes
 *
 * Body: { admin_notes: string | null }
 *
 * Saves the admin-only notes on this account. NEVER rendered to the
 * client — the field is scoped to admin surfaces only (JennaConsults
 * side panel, /admin/clients/* detail views).
 *
 * Text is trimmed and capped at 10 000 chars — plenty for a running
 * log, enough to fail obvious paste-an-essay accidents.
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ accountId: string }> },
) {
  const gate = await requireAdmin();
  if (gate instanceof NextResponse) return gate;
  const service = gate;

  const { accountId } = await params;
  if (!accountId) {
    return NextResponse.json({ error: "Missing accountId" }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const raw = body?.admin_notes;
  const notes =
    typeof raw === "string"
      ? raw.trim().slice(0, 10_000) || null
      : raw === null
        ? null
        : undefined;
  if (notes === undefined) {
    return NextResponse.json(
      { error: "admin_notes must be a string or null" },
      { status: 400 },
    );
  }

  const { error } = await service
    .from("accounts")
    .update({ admin_notes: notes, updated_at: new Date().toISOString() })
    .eq("id", accountId);
  if (error) {
    console.error("[admin-notes PUT] failed", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, admin_notes: notes });
}
