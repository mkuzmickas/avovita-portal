import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import { OrderStatusBadge } from "@/components/OrderStatusBadge";
import { formatCurrency, formatDate } from "@/lib/utils";
import {
  FlaskConical,
  Package,
  Eye,
  ArrowRight,
  Users,
  ClipboardList,
  FileText,
  Video,
  MapPin,
  Calendar as CalendarIcon,
} from "lucide-react";
import type { PatientProfile, OrderStatus } from "@/types/database";

export const dynamic = "force-dynamic";

type OrderRow = {
  id: string;
  status: string;
  total_cad: number | null;
  created_at: string;
  appointment_at: string | null;
  appointment_end_at: string | null;
  collection_mode: string | null;
  zoom_join_url: string | null;
  order_lines: Array<{
    id: string;
    quantity: number;
    test: { name: string } | null;
    profile: { first_name: string; last_name: string } | null;
  }>;
};

const ACTIVE_STATUSES = ["confirmed", "collected", "shipped", "resulted"];

export default async function PortalDashboard() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login?returnUrl=/portal");

  // Parallel queries for everything the dashboard needs
  const [
    { data: primaryProfileRaw },
    { data: profilesRaw },
    { data: ordersRaw },
    { data: accountRaw },
  ] = await Promise.all([
    supabase
      .from("patient_profiles")
      .select("first_name, last_name")
      .eq("account_id", user.id)
      .eq("is_primary", true)
      .maybeSingle(),
    supabase
      .from("patient_profiles")
      .select("id, first_name, last_name, is_dependent, relationship, date_of_birth")
      .eq("account_id", user.id),
    supabase
      .from("orders")
      .select(
        `
        id, status, total_cad, created_at, appointment_at, appointment_end_at,
        collection_mode, zoom_join_url,
        order_lines(
          id, quantity,
          test:tests(name),
          profile:patient_profiles(first_name, last_name)
        )
      `
      )
      .eq("account_id", user.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("accounts")
      .select("is_representative")
      .eq("id", user.id)
      .maybeSingle(),
  ]);

  const primaryProfile = primaryProfileRaw as Pick<
    PatientProfile,
    "first_name" | "last_name"
  > | null;
  const profiles = (profilesRaw ?? []) as Array<{
    id: string;
    first_name: string;
    last_name: string;
    is_dependent: boolean | null;
    relationship: string | null;
    date_of_birth: string;
  }>;
  const orders = (ordersRaw ?? []) as unknown as OrderRow[];
  const account = accountRaw as { is_representative: boolean | null } | null;
  const dependents = profiles.filter((p) => p.is_dependent);
  const isRepresentative =
    !!account?.is_representative && dependents.length > 0;

  const profileIds = profiles.map((p) => p.id);

  // Count unviewed results (for the gold banner + Results Ready metric)
  let unviewedCount = 0;
  if (profileIds.length > 0) {
    const { count } = await supabase
      .from("results")
      .select("id", { count: "exact", head: true })
      .in("profile_id", profileIds)
      .is("viewed_at", null);
    unviewedCount = count ?? 0;
  }

  const activeOrders = orders.filter((o) => ACTIVE_STATUSES.includes(o.status));
  const lifetimeTests = orders.reduce(
    (sum, o) =>
      sum +
      o.order_lines.reduce((ls, l) => ls + (l.quantity ?? 1), 0),
    0
  );

  const hasProfile = !!primaryProfile;
  const firstName = primaryProfile?.first_name ?? "";
  const recentOrders = orders.slice(0, 5);

  // Upcoming consult / OligoScan bookings — show at the top of the
  // dashboard so clients can find their Zoom link or the address
  // without hunting through the order history. Chronological, most
  // imminent first. Filtered to future + not-cancelled; the rest of
  // the portal already renders past orders in the usual list.
  const CONSULT_MODES = ["consult", "consult_virtual", "oligoscan"];
  const nowMs = Date.now();
  const upcomingConsults = orders
    .filter(
      (o) =>
        o.collection_mode &&
        CONSULT_MODES.includes(o.collection_mode) &&
        o.appointment_at &&
        new Date(o.appointment_at).getTime() >= nowMs &&
        o.status !== "cancelled",
    )
    .sort((a, b) =>
      (a.appointment_at ?? "").localeCompare(b.appointment_at ?? ""),
    );

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-5xl mx-auto">
      {/* Welcome header — variant for new users with no profiles */}
      {hasProfile ? (
        <div className="mb-6">
          <h1
            className="font-heading text-3xl sm:text-4xl font-semibold"
            style={{
              color: "#092819",
              fontFamily: '"Cormorant Garamond", Georgia, serif',
            }}
          >
            Welcome back,{" "}
            <span style={{ color: "#C6A04B" }}>{firstName}</span>
          </h1>
          <p className="mt-1 text-sm sm:text-base" style={{ color: "#154D31" }}>
            {isRepresentative
              ? "Manage orders, results, and collection appointments for the clients in your care."
              : "Manage your lab tests and results from your AvoVita patient portal."}
          </p>
        </div>
      ) : (
        <div
          className="mb-6 rounded-xl border p-6 sm:p-8"
          style={{ backgroundColor: "#FFFFFF", borderColor: "#C6A04B" }}
        >
          <h1
            className="font-heading text-3xl sm:text-4xl font-semibold mb-2"
            style={{
              color: "#092819",
              fontFamily: '"Cormorant Garamond", Georgia, serif',
            }}
          >
            Welcome to <span style={{ color: "#C6A04B" }}>AvoVita</span>
          </h1>
          <p className="text-sm sm:text-base mb-5" style={{ color: "#154D31" }}>
            Browse our test catalogue to place your first order.
          </p>
          <Link
            href="/tests"
            className="mf-btn-primary px-6 py-3 inline-flex"
          >
            <FlaskConical className="w-4 h-4" />
            Browse Tests
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      )}

      {/* Upcoming consult / OligoScan — surfaces Zoom link or address */}
      {upcomingConsults.length > 0 && (
        <div className="mb-6 space-y-3">
          {upcomingConsults.slice(0, 3).map((o) => (
            <UpcomingConsultCard key={o.id} order={o} />
          ))}
        </div>
      )}

      {/* Unviewed results gold banner */}
      {unviewedCount > 0 && (
        <div
          className="rounded-xl border p-5 mb-6 flex flex-col sm:flex-row sm:items-center gap-4"
          style={{
            backgroundColor: "#FFFFFF",
            borderColor: "#C6A04B",
            boxShadow: "0 0 0 1px #C6A04B",
          }}
        >
          <div
            className="w-12 h-12 rounded-xl flex items-center justify-center shrink-0 border"
            style={{ backgroundColor: "#F7F6F0", borderColor: "#C6A04B" }}
          >
            <Eye className="w-6 h-6" style={{ color: "#C6A04B" }} />
          </div>
          <div className="flex-1 min-w-0">
            <p
              className="font-heading text-lg sm:text-xl font-semibold"
              style={{
                color: "#092819",
                fontFamily: '"Cormorant Garamond", Georgia, serif',
              }}
            >
              You have{" "}
              <span style={{ color: "#C6A04B" }}>
                {unviewedCount} new result{unviewedCount !== 1 ? "s" : ""}
              </span>{" "}
              ready to view
            </p>
            <p className="text-sm mt-0.5" style={{ color: "#154D31" }}>
              Log in to view and download your lab results securely.
            </p>
          </div>
          <Link
            href="/portal/results"
            className="mf-btn-primary px-5 shrink-0"
          >
            View Results
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      )}

      {/* Metric cards — 2 cols mobile, 4 cols desktop */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-8">
        <MetricCard
          label="Active Orders"
          value={activeOrders.length}
          icon={Package}
        />
        <MetricCard
          label="Results Ready"
          value={unviewedCount}
          icon={FileText}
          highlight={unviewedCount > 0}
        />
        <MetricCard
          label="Tests Ordered"
          value={lifetimeTests}
          icon={ClipboardList}
        />
        <MetricCard
          label={isRepresentative ? "Clients in Care" : "Profiles"}
          value={isRepresentative ? dependents.length : profiles.length}
          icon={Users}
        />
      </div>

      {/* Clients in Your Care (rep variant only) */}
      {isRepresentative && dependents.length > 0 && (
        <div className="mb-8">
          <h2
            className="font-heading text-2xl font-semibold mb-4"
            style={{
              color: "#092819",
              fontFamily: '"Cormorant Garamond", Georgia, serif',
            }}
          >
            Clients in Your <span style={{ color: "#C6A04B" }}>Care</span>
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {dependents.map((d) => (
              <div
                key={d.id}
                className="rounded-xl border p-4"
                style={{
                  backgroundColor: "#FFFFFF",
                  borderColor: "#E5E2D4",
                }}
              >
                <div className="flex items-start gap-3">
                  <div
                    className="w-10 h-10 rounded-lg flex items-center justify-center border shrink-0"
                    style={{
                      backgroundColor: "#F7F6F0",
                      borderColor: "#C6A04B",
                    }}
                  >
                    <Users className="w-5 h-5" style={{ color: "#C6A04B" }} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p
                      className="font-semibold"
                      style={{ color: "#092819" }}
                    >
                      {d.first_name} {d.last_name}
                    </p>
                    <p
                      className="text-xs mt-0.5"
                      style={{ color: "#4a7a56" }}
                    >
                      DOB {formatDate(d.date_of_birth)}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recent orders */}
      <div className="mb-6 flex items-center justify-between">
        <h2
          className="font-heading text-2xl font-semibold"
          style={{
            color: "#092819",
            fontFamily: '"Cormorant Garamond", Georgia, serif',
          }}
        >
          Recent Orders
        </h2>
        {orders.length > 5 && (
          <Link
            href="/portal/orders"
            className="text-sm font-medium flex items-center gap-1"
            style={{ color: "#C6A04B" }}
          >
            All orders <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        )}
      </div>

      {recentOrders.length === 0 ? (
        <div
          className="rounded-xl border px-6 py-12 text-center"
          style={{ backgroundColor: "#FFFFFF", borderColor: "#E5E2D4" }}
        >
          <FlaskConical
            className="w-10 h-10 mx-auto mb-3"
            style={{ color: "#E5E2D4" }}
          />
          <p style={{ color: "#4a7a56" }}>No orders yet</p>
          <Link
            href="/tests"
            className="inline-flex items-center gap-1.5 mt-4 px-4 py-2 text-sm font-semibold rounded-lg"
            style={{ backgroundColor: "#C6A04B", color: "#ffffff" }}
          >
            Browse Tests
          </Link>
        </div>
      ) : (
        <div className="space-y-3 mb-8">
          {recentOrders.map((order) => (
            <div
              key={order.id}
              className="rounded-xl border p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4"
              style={{ backgroundColor: "#FFFFFF", borderColor: "#E5E2D4" }}
            >
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap mb-1">
                  <span
                    className="font-mono text-xs"
                    style={{ color: "#4a7a56" }}
                  >
                    #{order.id.slice(0, 8).toUpperCase()}
                  </span>
                  <OrderStatusBadge status={order.status as OrderStatus} />
                </div>
                <p
                  className="text-sm truncate"
                  style={{ color: "#092819" }}
                >
                  {order.order_lines
                    .map((l) => l.test?.name)
                    .filter(Boolean)
                    .join(", ") || "—"}
                </p>
                <p className="text-xs mt-0.5" style={{ color: "#4a7a56" }}>
                  {formatDate(order.created_at)}
                </p>
              </div>
              <div className="flex items-center gap-3 sm:gap-4 shrink-0">
                <p
                  className="text-base font-semibold"
                  style={{ color: "#C6A04B" }}
                >
                  {order.total_cad != null
                    ? formatCurrency(order.total_cad)
                    : "—"}
                </p>
                <Link
                  href="/portal/orders"
                  className="text-xs font-semibold px-3 py-1.5 rounded-lg border transition-colors"
                  style={{
                    color: "#154D31",
                    borderColor: "#E5E2D4",
                    backgroundColor: "transparent",
                  }}
                >
                  View
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Browse more tests CTA */}
      <Link
        href="/tests"
        className="flex items-center justify-center gap-2 w-full sm:w-auto sm:inline-flex mx-auto px-6 py-3 text-sm font-semibold rounded-xl transition-colors"
        style={{ backgroundColor: "#C6A04B", color: "#ffffff" }}
      >
        <FlaskConical className="w-4 h-4" />
        Browse More Tests
        <ArrowRight className="w-4 h-4" />
      </Link>
    </div>
  );
}

function UpcomingConsultCard({ order }: { order: OrderRow }) {
  const mode = order.collection_mode ?? "";
  const isVirtual = mode === "consult_virtual";
  const isOligoScan = mode === "oligoscan";
  const productName = isOligoScan
    ? "OligoScan + Consult"
    : isVirtual
      ? "Virtual Consult"
      : "In-Person Consult";
  const when = order.appointment_at
    ? new Date(order.appointment_at).toLocaleString("en-CA", {
        timeZone: "America/Edmonton",
        weekday: "long",
        month: "long",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : "";

  return (
    <div
      className="rounded-xl border p-5 flex flex-col sm:flex-row sm:items-center gap-4"
      style={{
        backgroundColor: "#FFFFFF",
        borderColor: "#C6A04B",
        boxShadow: "0 0 0 1px #C6A04B",
      }}
    >
      <div
        className="w-12 h-12 rounded-xl flex items-center justify-center shrink-0 border"
        style={{ backgroundColor: "#F7F6F0", borderColor: "#C6A04B" }}
      >
        {isVirtual ? (
          <Video className="w-6 h-6" style={{ color: "#C6A04B" }} />
        ) : (
          <CalendarIcon className="w-6 h-6" style={{ color: "#C6A04B" }} />
        )}
      </div>
      <div className="flex-1 min-w-0">
        <p
          className="text-[10px] uppercase tracking-widest font-bold"
          style={{ color: "#C6A04B", letterSpacing: "0.12em" }}
        >
          Upcoming · {productName}
        </p>
        <p
          className="font-heading text-lg sm:text-xl font-semibold mt-0.5"
          style={{
            color: "#092819",
            fontFamily: '"Cormorant Garamond", Georgia, serif',
          }}
        >
          {when} <span style={{ fontSize: "0.7em", color: "#154D31" }}>ABT</span>
        </p>
        {isVirtual ? (
          order.zoom_join_url ? (
            <p className="text-xs mt-1" style={{ color: "#154D31" }}>
              Join a few minutes before — no Zoom account needed.
            </p>
          ) : (
            <p className="text-xs mt-1" style={{ color: "#154D31" }}>
              Jenna will email your Zoom link before the appointment.
            </p>
          )
        ) : (
          <p className="text-xs mt-1 flex items-center gap-1" style={{ color: "#154D31" }}>
            <MapPin className="w-3 h-3" />
            204 Cougartown Close SW, Calgary AB T3H 0B2
          </p>
        )}
      </div>
      <div className="flex sm:flex-col gap-2 shrink-0">
        {isVirtual && order.zoom_join_url && (
          <a
            href={order.zoom_join_url}
            target="_blank"
            rel="noreferrer"
            className="mf-btn-primary px-5 shrink-0"
            style={{ display: "inline-flex" }}
          >
            <Video className="w-4 h-4" />
            Join Zoom
          </a>
        )}
        {!isVirtual && (
          <a
            href="https://www.google.com/maps/search/?api=1&query=204+Cougartown+Close+SW+Calgary+AB+T3H+0B2"
            target="_blank"
            rel="noreferrer"
            className="mf-btn-primary px-5 shrink-0"
            style={{ display: "inline-flex" }}
          >
            <MapPin className="w-4 h-4" />
            Directions
          </a>
        )}
      </div>
    </div>
  );
}

function MetricCard({
  label,
  value,
  icon: Icon,
  highlight = false,
}: {
  label: string;
  value: number;
  icon: typeof Package;
  highlight?: boolean;
}) {
  return (
    <div
      className="rounded-xl border p-4 sm:p-5"
      style={{
        backgroundColor: "#FFFFFF",
        borderColor: highlight ? "#C6A04B" : "#E5E2D4",
      }}
    >
      <div className="flex items-center gap-2 mb-2">
        <div
          className="w-8 h-8 rounded-lg flex items-center justify-center border shrink-0"
          style={{
            backgroundColor: "#F7F6F0",
            borderColor: highlight ? "#C6A04B" : "#E5E2D4",
          }}
        >
          <Icon
            className="w-4 h-4"
            style={{ color: highlight ? "#C6A04B" : "#88D45D" }}
          />
        </div>
        <p
          className="text-xs font-medium truncate"
          style={{ color: "#154D31" }}
        >
          {label}
        </p>
      </div>
      <p
        className="text-2xl sm:text-3xl font-semibold"
        style={{ color: highlight ? "#C6A04B" : "#ffffff" }}
      >
        {value}
      </p>
    </div>
  );
}
