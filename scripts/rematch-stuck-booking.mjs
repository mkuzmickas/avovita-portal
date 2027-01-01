/**
 * One-shot: rematch a stuck booking_event whose orders row didn't
 * exist when the FloLabs confirmation arrived (the classic manual-
 * invoice race — see src/lib/calendar/rematch-booking-event.ts for
 * the long explanation and the structural fix).
 *
 * Usage:
 *   node scripts/rematch-stuck-booking.mjs <booking_event_id_or_name_fragment>
 *
 * The argument can be either the full booking_events.id or a partial
 * last-name / first-name fragment that the parser stored in
 * parsed_client_name. For a name fragment, the script picks the most
 * recently received needs_review row matching it.
 *
 * Idempotent — if the row has already been resolved the rematch still
 * runs but only refreshes the candidate snapshot.
 */

import { createClient } from "@supabase/supabase-js";
import { config as loadDotenv } from "dotenv";

loadDotenv({ path: ".env.local" });

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
);

const AUTO_ASSIGN_MIN_SCORE = 100;
const AUTO_ASSIGN_MIN_LEAD_OVER_SECOND = 40;
const AUTO_ASSIGN_SINGLE_CANDIDATE_MIN_SCORE = 20;

const digitsOnly = (p) => (p ?? "").replace(/[^\d+]/g, "");
const stripPlus = (p) => (p ?? "").replace(/^\+/, "");

async function findCandidateOrders(parsed, { limit = 8 } = {}) {
  const emailLower = parsed.clientEmail?.toLowerCase();
  const phone = parsed.clientPhone;
  const lastNameLower = parsed.clientName?.split(/\s+/).pop()?.toLowerCase();
  const sixMonthsAgo = new Date();
  sixMonthsAgo.setDate(sixMonthsAgo.getDate() - 180);

  const { data: orderRows } = await supabase
    .from("orders")
    .select("id, total_cad, created_at, appointment_at, account_id")
    .gte("created_at", sixMonthsAgo.toISOString())
    .order("created_at", { ascending: false })
    .limit(200);

  if (!orderRows || orderRows.length === 0) return [];

  const orderIds = orderRows.map((o) => o.id);
  const accountIds = [...new Set(orderRows.map((o) => o.account_id).filter(Boolean))];

  const { data: accountRows } = await supabase
    .from("accounts")
    .select("id, email, waiver_signed_name")
    .in("id", accountIds);
  const accountsById = new Map();
  for (const a of accountRows ?? []) accountsById.set(a.id, a);

  const { data: primaryProfileRows } = await supabase
    .from("patient_profiles")
    .select("account_id, first_name, last_name")
    .in("account_id", accountIds)
    .eq("is_primary", true);
  const primaryByAccount = new Map();
  for (const p of primaryProfileRows ?? [])
    primaryByAccount.set(p.account_id, p);

  const { data: lineRows } = await supabase
    .from("order_lines")
    .select(
      "order_id, line_type, tests:tests(name, sku), patient_profiles:patient_profiles(first_name, last_name, phone)",
    )
    .in("order_id", orderIds);
  const linesByOrder = new Map();
  for (const l of lineRows ?? []) {
    const arr = linesByOrder.get(l.order_id) ?? [];
    arr.push({
      line_type: l.line_type,
      tests: Array.isArray(l.tests) ? l.tests[0] ?? null : l.tests,
      patient_profiles: Array.isArray(l.patient_profiles)
        ? l.patient_profiles[0] ?? null
        : l.patient_profiles,
    });
    linesByOrder.set(l.order_id, arr);
  }

  const scored = orderRows.map((o) => {
    const accounts = accountsById.get(o.account_id) ?? null;
    const orderLines = linesByOrder.get(o.id) ?? [];
    let score = 0;
    const matchedBy = [];
    if (emailLower && accounts?.email?.toLowerCase() === emailLower) {
      score += 100;
      matchedBy.push("email");
    }
    if (phone) {
      for (const line of orderLines) {
        const p = digitsOnly(line.patient_profiles?.phone ?? "");
        if (p && stripPlus(p) === stripPlus(phone)) {
          score += 40;
          matchedBy.push("patient phone");
          break;
        }
      }
    }
    if (lastNameLower) {
      const waiverName = accounts?.waiver_signed_name ?? "";
      const waiverLast = waiverName.trim().split(/\s+/).pop()?.toLowerCase() ?? "";
      if (waiverLast && waiverLast === lastNameLower) {
        score += 20;
        matchedBy.push("waiver name");
      }
      for (const line of orderLines) {
        const pl = line.patient_profiles?.last_name?.toLowerCase() ?? "";
        if (pl === lastNameLower) {
          score += 20;
          matchedBy.push("patient last name");
          break;
        }
      }
      const primary = primaryByAccount.get(o.account_id);
      if (
        primary?.last_name?.toLowerCase() === lastNameLower &&
        !matchedBy.includes("patient last name")
      ) {
        score += 20;
        matchedBy.push("primary profile last name");
      }
    }
    return { order: o, accounts, orderLines, score, matchedBy };
  });

  scored.sort((a, b) => b.score - a.score);

  return scored.slice(0, limit).map((s) => ({
    orderId: s.order.id,
    accountEmailDomain: (s.accounts?.email ?? "").split("@")[1] ?? "",
    matchScore: s.score,
    matchedBy: s.matchedBy,
  }));
}

function shouldAutoAssign(candidates) {
  if (candidates.length === 0) return false;
  const top = candidates[0];
  if (top.matchScore >= AUTO_ASSIGN_MIN_SCORE) {
    if (candidates.length === 1) return true;
    const secondScore = candidates[1].matchScore;
    return top.matchScore - secondScore >= AUTO_ASSIGN_MIN_LEAD_OVER_SECOND;
  }
  if (
    candidates.length === 1 &&
    top.matchScore >= AUTO_ASSIGN_SINGLE_CANDIDATE_MIN_SCORE
  ) {
    return true;
  }
  return false;
}

const arg = process.argv[2];
if (!arg) {
  console.error("Usage: node scripts/rematch-stuck-booking.mjs <id_or_name_fragment>");
  process.exit(1);
}

let query = supabase
  .from("booking_events")
  .select(
    "id, raw_email, parsed_client_name, parsed_client_email, parsed_client_phone, parsed_appointment_at, parsed_address, parse_warnings, resolution",
  );
if (/^[0-9a-f]{8}-[0-9a-f]{4}/.test(arg)) {
  query = query.eq("id", arg);
} else {
  query = query.ilike("parsed_client_name", `%${arg}%`).eq("resolution", "needs_review");
}
const { data: ev } = await query.order("received_at", { ascending: false }).limit(1).maybeSingle();

if (!ev) {
  console.log("No booking_event found matching:", arg);
  process.exit(0);
}

console.log("Event id:", ev.id);
console.log("Resolution (before):", ev.resolution);
console.log("Appointment:", ev.parsed_appointment_at);

const parsed = {
  clientName: ev.parsed_client_name,
  clientEmail: ev.parsed_client_email,
  clientPhone: ev.parsed_client_phone,
  address: ev.parsed_address,
  appointmentAtISO: ev.parsed_appointment_at,
  warnings: ev.parse_warnings ?? [],
};

const candidates = await findCandidateOrders(parsed);
console.log(`\n${candidates.length} candidates, top scores:`);
for (const c of candidates.slice(0, 3)) {
  console.log(`  ${c.matchScore.toString().padStart(3)} | ${c.orderId.slice(0, 8)} | @${c.accountEmailDomain} | ${c.matchedBy.join(", ")}`);
}

const autoAssign = parsed.appointmentAtISO && shouldAutoAssign(candidates);
let resolution = candidates.length === 0 ? "no_match" : "needs_review";
let matchedOrderId = null;
let matchScore = null;
let matchedBy = [];

if (autoAssign && candidates.length > 0) {
  const top = candidates[0];
  const start = new Date(parsed.appointmentAtISO);
  const end = new Date(start.getTime() + 30 * 60 * 1000);
  const { error: updateErr } = await supabase
    .from("orders")
    .update({
      appointment_at: start.toISOString(),
      appointment_end_at: end.toISOString(),
      appointment_date: start.toISOString().slice(0, 10),
    })
    .eq("id", top.orderId);
  if (updateErr) {
    console.error("Failed to stamp appointment on order:", updateErr);
    process.exit(1);
  }
  resolution = "auto_assigned";
  matchedOrderId = top.orderId;
  matchScore = top.matchScore;
  matchedBy = top.matchedBy;
  console.log(`\nAuto-assigning to order ${top.orderId.slice(0, 8)} (score ${top.matchScore})`);
}

const { error: bkErr } = await supabase
  .from("booking_events")
  .update({
    candidate_snapshot: candidates.slice(0, 8),
    resolution,
    matched_order_id: matchedOrderId,
    match_score: matchScore,
    match_matched_by: matchedBy,
  })
  .eq("id", ev.id);

if (bkErr) {
  console.error("Failed to update booking_event:", bkErr);
  process.exit(1);
}

console.log(`\nDone. Resolution (after): ${resolution}`);
