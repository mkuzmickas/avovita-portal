import { createServiceRoleClient } from "@/lib/supabase/server";
import { ClinicDayClient } from "@/components/admin/ClinicDayClient";

export const dynamic = "force-dynamic";

export type ClinicAppointment = {
  id: string;
  short_id: string;
  appointment_at: string;
  appointment_end_at: string | null;
  status: string;
  total_cad: number;
  collection_mode:
    | "mobile"
    | "clinic"
    | "out_of_town"
    | "consult"
    | "consult_virtual"
    | "oligoscan"
    | null;
  account: {
    id: string;
    email: string | null;
  } | null;
  client_label: string;
  /** DOB of the primary patient profile tied to this order (ISO date,
   *  no time). Mike generates Mayo labels from the clinic page and
   *  Mayo requires DOB per patient, so this is first-class. */
  client_dob: string | null;
  /** Phone of the primary patient profile tied to this order — used
   *  by Mike to text/call the client from the clinic page. */
  client_phone: string | null;
  test_summaries: string[];
};

export type ClinicView = "day" | "week";

/**
 * /admin/clinic — Jenna Consults view.
 *
 * Day OR Week (?view=week), backed by the same underlying query that
 * pulls a whole 7-day window. The client decides how to render it.
 * Route path unchanged for bookmark stability; filter semantics are
 * consult-only (test orders live on /admin/calendar).
 */
export default async function ClinicDayPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; view?: string }>;
}) {
  const params = await searchParams;
  const today = new Date().toLocaleDateString("en-CA", {
    timeZone: "America/Edmonton",
  });
  const dateIso =
    params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date)
      ? params.date
      : today;
  const view: ClinicView = params.view === "week" ? "week" : "day";

  // Week window: Sunday → Saturday spanning the picked date. Use
  // Sunday as the start because the rest of the codebase/Intl uses
  // JS weekday (0=Sun..6=Sat) and this keeps the math obvious.
  const weekStart = shiftToStartOfWeek(dateIso);
  const weekEnd = addDays(weekStart, 6);

  const service = createServiceRoleClient();

  // Query the whole visible window. For day view we'll filter the
  // results client-side (the week is at most ~10 rows — cheaper than
  // two round trips).
  const windowStartLocal = new Date(`${weekStart}T00:00:00-07:00`);
  const windowEndLocal = new Date(`${weekEnd}T23:59:59-06:00`);

  const { data: ordersRaw } = await service
    .from("orders")
    .select(
      `
      id, status, total_cad, appointment_at, appointment_end_at,
      collection_mode,
      account:accounts ( id, email ),
      order_lines (
        test:tests ( name, sku ),
        profile:patient_profiles ( first_name, last_name, date_of_birth, phone, is_primary )
      )
    `,
    )
    .not("appointment_at", "is", null)
    .in("collection_mode", ["consult", "consult_virtual", "oligoscan"])
    .gte("appointment_at", windowStartLocal.toISOString())
    .lte("appointment_at", windowEndLocal.toISOString())
    .order("appointment_at", { ascending: true });

  type RawOrder = {
    id: string;
    status: string;
    total_cad: number | null;
    appointment_at: string;
    appointment_end_at: string | null;
    collection_mode: string | null;
    account: { id: string; email: string | null } | null;
    order_lines: Array<{
      test: { name: string | null; sku: string | null } | null;
      profile: {
        first_name: string | null;
        last_name: string | null;
        date_of_birth: string | null;
        phone: string | null;
        is_primary: boolean | null;
      } | null;
    }>;
  };

  const appointments: ClinicAppointment[] = (
    (ordersRaw ?? []) as unknown as RawOrder[]
  ).map((o) => {
    const profiles = (o.order_lines ?? [])
      .map((l) => l.profile)
      .filter((p): p is NonNullable<typeof p> => p != null);
    const primary = profiles.find((p) => p.is_primary) ?? profiles[0];
    const name =
      primary && (primary.first_name || primary.last_name)
        ? `${primary.first_name ?? ""} ${primary.last_name ?? ""}`.trim()
        : (o.account?.email ?? "(unknown client)");
    const dob =
      primary?.date_of_birth ??
      profiles.find((p) => p.date_of_birth)?.date_of_birth ??
      null;
    const phone =
      primary?.phone ??
      profiles.find((p) => p.phone)?.phone ??
      null;

    const testSummaries = Array.from(
      new Set(
        (o.order_lines ?? [])
          .map((l) => l.test?.sku ?? l.test?.name ?? null)
          .filter((v): v is string => !!v),
      ),
    );

    return {
      id: o.id,
      short_id: o.id.slice(0, 8).toUpperCase(),
      appointment_at: o.appointment_at,
      appointment_end_at: o.appointment_end_at,
      status: o.status,
      total_cad: Number(o.total_cad ?? 0),
      collection_mode: (o.collection_mode as ClinicAppointment["collection_mode"]) ?? null,
      account: o.account,
      client_label: name,
      client_dob: dob,
      client_phone: phone,
      test_summaries: testSummaries,
    };
  });

  return (
    <div className="p-4 sm:p-6 max-w-[1600px] mx-auto">
      <ClinicDayClient
        dateIso={dateIso}
        appointments={appointments}
        view={view}
        weekStart={weekStart}
      />
    </div>
  );
}

function shiftToStartOfWeek(dateIso: string): string {
  const [y, m, d] = dateIso.split("-").map((s) => parseInt(s, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay(); // 0=Sun
  dt.setUTCDate(dt.getUTCDate() - day);
  return dt.toISOString().slice(0, 10);
}

function addDays(dateIso: string, days: number): string {
  const [y, m, d] = dateIso.split("-").map((s) => parseInt(s, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}
