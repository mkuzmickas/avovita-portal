/**
 * Seeds dummy consult / OligoScan appointments for the next two weeks
 * so Mike can look at the Jenna Consults view with real rows in it.
 *
 * Every dummy is tagged:
 *   orders.notes = "DUMMY_CONSULT_SEED"
 * so the cleanup script can find and remove them in one query.
 *
 * Usage:
 *   node scripts/seed-dummy-consults.mjs          # insert
 *   node scripts/seed-dummy-consults.mjs --clean  # remove previously-seeded dummies
 *
 * Attaches the dummies to mike@avovita.ca so they don't need fake
 * auth users. All eight will show Mike's name on the day view — the
 * point is to render the shape, not the identities.
 */
import { createClient } from "@supabase/supabase-js";
import { config as loadDotenv } from "dotenv";
loadDotenv({ path: ".env.local" });

const SEED_TAG = "DUMMY_CONSULT_SEED";
const OWNER_EMAIL = "mike@avovita.ca";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
);

const clean = process.argv.includes("--clean");

const { data: acct } = await supabase
  .from("accounts")
  .select("id, email")
  .eq("email", OWNER_EMAIL)
  .maybeSingle();
if (!acct) {
  console.error(`No account found for ${OWNER_EMAIL}. Aborting.`);
  process.exit(1);
}

if (clean) {
  const { data: removed, error } = await supabase
    .from("orders")
    .delete()
    .eq("notes", SEED_TAG)
    .select("id");
  if (error) throw error;
  console.log(`Removed ${removed?.length ?? 0} dummy consult orders.`);
  process.exit(0);
}

// Calgary-local iso builder that handles DST
function calgaryOffsetFor(y, m, d) {
  const probe = new Date(Date.UTC(y, m - 1, d, 12));
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Edmonton",
    timeZoneName: "longOffset",
  }).formatToParts(probe);
  const raw = parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT-06:00";
  return raw.startsWith("GMT") ? raw.slice(3) : "-06:00";
}
const PRODUCTS = {
  consult: { price: 249, duration: 60, name: "Consult — In Person" },
  consult_virtual: { price: 249, duration: 60, name: "Consult — Virtual" },
  oligoscan: { price: 399, duration: 90, name: "OligoScan + Consult" },
};

// Build dummy appointments. Times + weekdays chosen to respect
// Jenna's seeded availability (Tue 12+13, Thu 10+11+13, 14:30 wrap)
// without overlap within a single day.
const DUMMY_PLAN = [
  // Week 1 — Tue Jan 5
  { dateOffset: 0, time: "12:00", product: "consult" },
  { dateOffset: 0, time: "13:00", product: "consult_virtual" },
  // Week 1 — Thu Jan 7
  { dateOffset: 2, time: "10:00", product: "oligoscan" }, // 90 min
  { dateOffset: 2, time: "13:00", product: "consult" },
  // Week 2 — Tue Jan 12
  { dateOffset: 7, time: "13:00", product: "oligoscan" }, // 90 min, fits 13-14:30
  // Week 2 — Thu Jan 14
  { dateOffset: 9, time: "10:00", product: "consult_virtual" },
  { dateOffset: 9, time: "11:00", product: "consult" },
  { dateOffset: 9, time: "13:00", product: "oligoscan" },
];

// Pin the "base Tuesday" to the next Tue after today in Calgary local
const today = new Date();
const calgaryToday = new Date(
  today.toLocaleString("en-US", { timeZone: "America/Edmonton" }),
);
const dayOfWeek = calgaryToday.getDay(); // 0=Sun..6=Sat
// Days to add to reach the next Tuesday (weekday 2). If today IS a Tue
// and the time is past 14:00, skip to next week's Tuesday.
let daysToTue = (2 - dayOfWeek + 7) % 7;
if (daysToTue === 0 && calgaryToday.getHours() >= 14) daysToTue = 7;
const base = new Date(calgaryToday);
base.setDate(base.getDate() + daysToTue);
const baseY = base.getFullYear();
const baseM = base.getMonth() + 1;
const baseD = base.getDate();

const rows = [];
for (let i = 0; i < DUMMY_PLAN.length; i += 1) {
  const p = DUMMY_PLAN[i];
  const d = new Date(Date.UTC(baseY, baseM - 1, baseD + p.dateOffset, 12));
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const da = String(d.getUTCDate()).padStart(2, "0");
  const dateIso = `${y}-${mo}-${da}`;
  const offset = calgaryOffsetFor(y, parseInt(mo), parseInt(da));
  const startIso = `${dateIso}T${p.time}:00${offset}`;
  const prod = PRODUCTS[p.product];
  const endMs = new Date(startIso).getTime() + prod.duration * 60_000;
  const endIso = new Date(endMs).toISOString();
  const subtotal = prod.price;
  const tax = Math.round(subtotal * 0.05 * 100) / 100;
  rows.push({
    account_id: acct.id,
    status: "complete",
    order_type: "consult",
    collection_mode: p.product,
    appointment_at: startIso,
    appointment_end_at: endIso,
    subtotal_cad: subtotal,
    tax_cad: tax,
    total_cad: subtotal + tax,
    sms_reminders_opted_in: true,
    notes: SEED_TAG,
  });
}

const { data: inserted, error } = await supabase
  .from("orders")
  .insert(rows)
  .select("id, appointment_at, collection_mode");

if (error) {
  console.error("insert error:", error);
  process.exit(1);
}
console.log(`Inserted ${inserted.length} dummy consult orders:`);
for (const r of inserted) {
  const when = new Date(r.appointment_at).toLocaleString("en-CA", {
    timeZone: "America/Edmonton",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  console.log(`  ${when.padEnd(26)}  ${r.collection_mode}`);
}
console.log(`\nAll tagged notes="${SEED_TAG}" for easy cleanup:`);
console.log(`  node scripts/seed-dummy-consults.mjs --clean`);
