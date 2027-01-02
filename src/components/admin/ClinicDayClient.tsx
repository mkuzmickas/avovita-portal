"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Calendar as CalendarIcon,
  X,
  CreditCard,
  Pencil,
  Trash2,
  FlaskConical,
  MapPin,
  Video,
  Clock,
} from "lucide-react";
import Link from "next/link";
import { formatCurrency, formatDate } from "@/lib/utils";
import { ClientNameLink } from "./ClientNameLink";
import type { ClinicAppointment } from "@/app/(admin)/admin/clinic/page";

// Agenda view — one variable-height block per appointment, sized by
// its actual duration (60 min consult, 90 min OligoScan, 30 min default
// for any legacy test-flow order that still lands here). No fixed-lane
// grid anymore: Jenna has at most a handful of bookings a day and an
// agenda is easier to scan than a 40-row timeline with mostly-empty
// cells.

interface Props {
  dateIso: string;
  appointments: ClinicAppointment[];
}

export function ClinicDayClient({ dateIso, appointments }: Props) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [rescheduling, setRescheduling] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  // Chronological sort — Calgary local. appointment_at is an ISO TZ
  // timestamp so a raw ascending compare is already Calgary-local
  // order (offsets are uniform within the same day).
  const sortedAppointments = useMemo(() => {
    return [...appointments].sort((a, b) =>
      a.appointment_at.localeCompare(b.appointment_at),
    );
  }, [appointments]);

  const prevDate = shiftDate(dateIso, -1);
  const nextDate = shiftDate(dateIso, 1);
  const today = new Date().toLocaleDateString("en-CA", {
    timeZone: "America/Edmonton",
  });

  const selected =
    selectedId != null ? appointments.find((a) => a.id === selectedId) : null;

  const reschedule = async (orderId: string) => {
    const input = prompt(
      "New appointment time (YYYY-MM-DD HH:MM, 24-hour, Calgary local).\nLeave blank to cancel.",
      selected
        ? new Intl.DateTimeFormat("en-CA", {
            timeZone: "America/Edmonton",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          })
            .format(new Date(selected.appointment_at))
            .replace(",", "")
            .replace(/(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/, "$1-$2-$3 $4:$5")
        : "",
    );
    if (!input) return;
    const m = input.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/);
    if (!m) {
      alert("Format must be YYYY-MM-DD HH:MM");
      return;
    }
    const [, y, mo, d, h, mi] = m;
    const iso = `${y}-${mo}-${d}T${h}:${mi}:00-06:00`;
    setRescheduling(true);
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/appointment`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appointment_at: iso }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        alert(data.error ?? `Failed (${res.status})`);
        return;
      }
      router.refresh();
    } finally {
      setRescheduling(false);
    }
  };

  const cancel = async (orderId: string) => {
    if (!confirm("Mark this appointment as cancelled? The order remains.")) return;
    setCancelling(true);
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/appointment`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appointment_date: null }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        alert(data.error ?? `Failed (${res.status})`);
        return;
      }
      setSelectedId(null);
      router.refresh();
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="flex flex-col lg:flex-row gap-6">
      {/* Left — day grid */}
      <div className="flex-1 min-w-0">
        <div className="mb-4 flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h1
              className="font-heading text-3xl font-semibold"
              style={{
                color: "#ffffff",
                fontFamily:
                  '"Playfair Display", "Cormorant Garamond", Georgia, serif',
              }}
            >
              Jenna <span style={{ color: "#c4973a" }}>Consults</span>
            </h1>
            <p className="mt-1 text-sm" style={{ color: "#8dc63f" }}>
              Consult + OligoScan appointments · Tue &amp; Thu to 14:30.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href={`/admin/clinic?date=${prevDate}`}
              className="inline-flex items-center p-2 rounded-lg border transition-colors"
              style={{
                borderColor: "#2d6b35",
                color: "#e8d5a3",
                backgroundColor: "transparent",
              }}
              aria-label="Previous day"
            >
              <ChevronLeft className="w-4 h-4" />
            </Link>
            <input
              type="date"
              value={dateIso}
              onChange={(e) => {
                const v = e.target.value;
                if (v) router.push(`/admin/clinic?date=${v}`);
              }}
              className="px-3 py-2 rounded-lg border text-sm"
              style={{
                backgroundColor: "#0f2614",
                borderColor: "#2d6b35",
                color: "#e8d5a3",
                colorScheme: "dark",
              }}
            />
            <Link
              href={`/admin/clinic?date=${nextDate}`}
              className="inline-flex items-center p-2 rounded-lg border transition-colors"
              style={{
                borderColor: "#2d6b35",
                color: "#e8d5a3",
                backgroundColor: "transparent",
              }}
              aria-label="Next day"
            >
              <ChevronRight className="w-4 h-4" />
            </Link>
            {dateIso !== today && (
              <Link
                href={`/admin/clinic?date=${today}`}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border text-sm transition-colors"
                style={{
                  borderColor: "#c4973a",
                  color: "#c4973a",
                  backgroundColor: "transparent",
                }}
              >
                <CalendarIcon className="w-3.5 h-3.5" />
                Today
              </Link>
            )}
            <Link
              href="/admin/clinic/availability"
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border text-sm transition-colors"
              style={{
                borderColor: "#2d6b35",
                color: "#e8d5a3",
                backgroundColor: "transparent",
              }}
            >
              <Clock className="w-3.5 h-3.5" />
              Availability
            </Link>
          </div>
        </div>

        <div
          className="rounded-xl border overflow-hidden"
          style={{ backgroundColor: "#0f2614", borderColor: "#2d6b35" }}
        >
          <div
            className="px-4 py-2 text-xs font-bold uppercase tracking-wider border-b flex items-center justify-between gap-3"
            style={{
              color: "#c4973a",
              letterSpacing: "0.08em",
              borderColor: "#1a3d22",
              backgroundColor: "#1a3d22",
            }}
          >
            <span>
              {new Date(`${dateIso}T12:00:00-06:00`).toLocaleDateString(
                "en-CA",
                {
                  timeZone: "America/Edmonton",
                  weekday: "long",
                  year: "numeric",
                  month: "long",
                  day: "numeric",
                },
              )}
            </span>
            <span style={{ color: "#8dc63f" }}>
              {appointments.length} appt{appointments.length === 1 ? "" : "s"}
            </span>
          </div>

          {sortedAppointments.length === 0 ? (
            <div
              className="px-6 py-10 text-center text-sm"
              style={{ color: "#8dc63f" }}
            >
              No appointments on this day.
              <div className="mt-3">
                <Link
                  href={`/admin/clinic/new?date=${dateIso}`}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold"
                  style={{ backgroundColor: "#c4973a", color: "#0a1a0d" }}
                >
                  <Plus className="w-3.5 h-3.5" />
                  New appointment
                </Link>
              </div>
            </div>
          ) : (
            <div
              className="divide-y px-3 py-3 space-y-2"
              style={{ borderColor: "#1a3d22" }}
            >
              {sortedAppointments.map((a) => (
                <AppointmentBlock
                  key={a.id}
                  appt={a}
                  selected={selectedId === a.id}
                  onClick={() =>
                    setSelectedId((prev) => (prev === a.id ? null : a.id))
                  }
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right — side panel */}
      <aside className="w-full lg:w-[380px] shrink-0">
        {selected ? (
          <AppointmentPanel
            appt={selected}
            onClose={() => setSelectedId(null)}
            onReschedule={() => reschedule(selected.id)}
            onCancel={() => cancel(selected.id)}
            cancelling={cancelling}
            rescheduling={rescheduling}
          />
        ) : (
          <QuickActionsCard dateIso={dateIso} />
        )}
      </aside>
    </div>
  );
}

// ─── Appointment block ────────────────────────────────────────────────

function AppointmentBlock({
  appt,
  selected,
  onClick,
}: {
  appt: ClinicAppointment;
  selected: boolean;
  onClick: () => void;
}) {
  const mode = appt.collection_mode ?? "mobile";
  const { durationMinutes, endLabel } = computeDuration(
    appt.appointment_at,
    appt.appointment_end_at,
    mode,
  );

  // Delivery badge — the thing Jenna needs at a glance. Zoom vs in
  // person is the one piece of day-planning info she can't recover
  // from anywhere else on the screen.
  const delivery = classifyDelivery(mode);

  // Colour per product type; consult / oligoscan win over the old
  // mobile / clinic / out_of_town palette because every legacy row
  // coming through here is now a rarity (page is filtered to consult
  // modes at the query level).
  const palette =
    mode === "oligoscan"
      ? { bg: "rgba(196,151,58,0.15)", border: "#c4973a", accent: "#c4973a" }
      : mode === "consult_virtual"
        ? { bg: "rgba(77,163,255,0.12)", border: "#4da3ff", accent: "#87c4ff" }
        : mode === "consult"
          ? { bg: "rgba(141,198,63,0.12)", border: "#8dc63f", accent: "#8dc63f" }
          : { bg: "rgba(21,77,49,0.4)", border: "#2d6b35", accent: "#e8d5a3" };

  const startLabel = formatTimeLocal(appt.appointment_at);

  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full text-left rounded-lg border transition-colors"
      style={{
        backgroundColor: palette.bg,
        borderColor: selected ? "#c4973a" : palette.border,
        borderWidth: selected ? 2 : 1,
      }}
    >
      <div className="flex items-stretch">
        {/* Time gutter with block height tied to duration */}
        <div
          className="w-24 shrink-0 flex flex-col items-start justify-center px-3 py-3 gap-0.5"
          style={{
            backgroundColor: "rgba(0,0,0,0.25)",
            borderRight: `1px solid ${palette.border}`,
          }}
        >
          <div
            className="text-sm font-semibold font-mono"
            style={{ color: "#ffffff" }}
          >
            {startLabel}
          </div>
          <div
            className="text-[10px] font-mono"
            style={{ color: palette.accent }}
          >
            → {endLabel}
          </div>
          <div
            className="text-[10px] flex items-center gap-1 mt-1"
            style={{ color: "#8dc63f" }}
          >
            <Clock className="w-3 h-3" />
            {durationMinutes} min
          </div>
        </div>

        {/* Main content */}
        <div
          className="flex-1 min-w-0 px-4 py-3 flex flex-col justify-center gap-1.5"
          style={{
            minHeight: `${Math.max(64, Math.min(144, durationMinutes * 1.2))}px`,
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <div
              className="text-sm font-semibold truncate"
              style={{ color: "#ffffff" }}
            >
              {appt.client_label}
            </div>
            <DeliveryBadge kind={delivery} />
          </div>

          {(appt.test_summaries.length > 0 || appt.total_cad > 0) && (
            <div
              className="text-xs flex items-center gap-2 flex-wrap"
              style={{ color: palette.accent }}
            >
              {appt.test_summaries.length > 0 && (
                <span>
                  {appt.test_summaries.slice(0, 3).join(", ")}
                  {appt.test_summaries.length > 3
                    ? ` +${appt.test_summaries.length - 3}`
                    : ""}
                </span>
              )}
            </div>
          )}

          <div className="flex items-center justify-between text-[10px] mt-auto">
            <span className="font-mono" style={{ color: "#8dc63f" }}>
              #{appt.short_id}
            </span>
            {appt.total_cad > 0 && (
              <span
                className="font-semibold av-nums text-xs"
                style={{ color: "#ffffff" }}
              >
                {formatCurrency(appt.total_cad)}
              </span>
            )}
          </div>
        </div>
      </div>
    </button>
  );
}

type DeliveryKind = "in_person" | "zoom" | "mobile" | "other";

function classifyDelivery(mode: string): DeliveryKind {
  if (mode === "consult_virtual") return "zoom";
  if (mode === "consult" || mode === "oligoscan") return "in_person";
  if (mode === "mobile") return "mobile";
  return "other";
}

function DeliveryBadge({ kind }: { kind: DeliveryKind }) {
  const cfg = (() => {
    switch (kind) {
      case "zoom":
        return {
          label: "ZOOM",
          icon: Video,
          bg: "rgba(77,163,255,0.18)",
          border: "#4da3ff",
          color: "#87c4ff",
        };
      case "in_person":
        return {
          label: "IN PERSON",
          icon: MapPin,
          bg: "rgba(141,198,63,0.18)",
          border: "#8dc63f",
          color: "#b3e37a",
        };
      case "mobile":
        return {
          label: "MOBILE DRAW",
          icon: MapPin,
          bg: "rgba(232,213,163,0.15)",
          border: "#c4973a",
          color: "#e8d5a3",
        };
      default:
        return {
          label: kind.toUpperCase(),
          icon: MapPin,
          bg: "rgba(232,213,163,0.12)",
          border: "#2d6b35",
          color: "#e8d5a3",
        };
    }
  })();
  const Icon = cfg.icon;
  return (
    <span
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider shrink-0"
      style={{
        backgroundColor: cfg.bg,
        border: `1px solid ${cfg.border}`,
        color: cfg.color,
      }}
    >
      <Icon className="w-3 h-3" />
      {cfg.label}
    </span>
  );
}

function computeDuration(
  startIso: string,
  endIso: string | null,
  mode: string,
): { durationMinutes: number; endLabel: string } {
  let endMs: number;
  const startMs = new Date(startIso).getTime();
  if (endIso) {
    endMs = new Date(endIso).getTime();
  } else {
    // Fall back to product convention when appointment_end_at wasn't
    // persisted: OligoScan 90, consult 60, anything else 30 min to
    // match the legacy clinic-pilot default.
    const fallback =
      mode === "oligoscan" ? 90 : mode === "consult" || mode === "consult_virtual" ? 60 : 30;
    endMs = startMs + fallback * 60_000;
  }
  const durationMinutes = Math.round((endMs - startMs) / 60_000);
  const endLabel = formatTimeLocal(new Date(endMs).toISOString());
  return { durationMinutes, endLabel };
}

function formatTimeLocal(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Edmonton",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso));
}

// ─── Appointment side panel ───────────────────────────────────────────

function AppointmentPanel({
  appt,
  onClose,
  onReschedule,
  onCancel,
  cancelling,
  rescheduling,
}: {
  appt: ClinicAppointment;
  onClose: () => void;
  onReschedule: () => void;
  onCancel: () => void;
  cancelling: boolean;
  rescheduling: boolean;
}) {
  const time = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Edmonton",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(appt.appointment_at));
  return (
    <div
      className="rounded-xl border overflow-hidden"
      style={{ backgroundColor: "#0f2614", borderColor: "#c4973a" }}
    >
      <div
        className="px-4 py-3 flex items-center justify-between gap-2 border-b"
        style={{ borderColor: "#2d6b35", backgroundColor: "#1a3d22" }}
      >
        <div
          className="text-xs font-bold uppercase tracking-wider"
          style={{ color: "#c4973a", letterSpacing: "0.08em" }}
        >
          Appointment · {time}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded transition-colors"
          style={{ color: "#8dc63f" }}
          aria-label="Close"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="px-4 py-4 space-y-3">
        <div>
          <div className="text-xs" style={{ color: "#6ab04c" }}>
            Client
          </div>
          <div className="text-sm" style={{ color: "#ffffff" }}>
            <ClientNameLink accountId={appt.account?.id}>
              {appt.client_label}
            </ClientNameLink>
          </div>
          {appt.account?.email && (
            <div className="text-xs" style={{ color: "#8dc63f" }}>
              {appt.account.email}
            </div>
          )}
          {appt.client_dob && (
            <div
              className="text-xs mt-1 flex items-center gap-2 font-mono select-all"
              style={{ color: "#c4973a" }}
              title="Copy DOB for Mayo label"
            >
              <span
                className="text-[10px] uppercase tracking-wider font-sans"
                style={{ color: "#6ab04c", letterSpacing: "0.08em" }}
              >
                DOB
              </span>
              <span style={{ color: "#ffffff" }}>
                {formatDate(appt.client_dob)}
              </span>
            </div>
          )}
          {appt.client_phone && (
            <div
              className="text-xs mt-0.5 flex items-center gap-2 font-mono"
              style={{ color: "#c4973a" }}
            >
              <span
                className="text-[10px] uppercase tracking-wider font-sans"
                style={{ color: "#6ab04c", letterSpacing: "0.08em" }}
              >
                Phone
              </span>
              <a
                href={`tel:${appt.client_phone}`}
                className="select-all"
                style={{ color: "#ffffff", textDecoration: "none" }}
                title="Tap to call · click-drag to copy"
              >
                {appt.client_phone}
              </a>
            </div>
          )}
        </div>
        <div
          className="rounded-lg border p-3"
          style={{ backgroundColor: "#1a3d22", borderColor: "#2d6b35" }}
        >
          <div className="text-xs mb-1" style={{ color: "#6ab04c" }}>
            Tests on this appointment ({appt.test_summaries.length})
          </div>
          {appt.test_summaries.length === 0 ? (
            <div className="text-xs italic" style={{ color: "#8dc63f" }}>
              No tests yet. Add some before checkout.
            </div>
          ) : (
            <div className="flex flex-wrap gap-1">
              {appt.test_summaries.map((t, i) => (
                <span
                  key={i}
                  className="text-xs px-2 py-0.5 rounded-full font-mono"
                  style={{
                    backgroundColor: "rgba(141,198,63,0.1)",
                    color: "#8dc63f",
                    border: "1px solid rgba(141,198,63,0.3)",
                  }}
                >
                  {t}
                </span>
              ))}
            </div>
          )}
        </div>
        <div
          className="flex items-center justify-between text-xs"
          style={{ color: "#e8d5a3" }}
        >
          <span>Mode: {appt.collection_mode ?? "mobile"}</span>
          <span>
            Status: <strong style={{ color: "#ffffff" }}>{appt.status}</strong>
          </span>
          <span className="av-nums" style={{ color: "#ffffff" }}>
            {formatCurrency(appt.total_cad)}
          </span>
        </div>
      </div>
      <div
        className="px-4 py-3 flex flex-col gap-2 border-t"
        style={{ borderColor: "#2d6b35", backgroundColor: "#0a1a0d" }}
      >
        <div className="flex gap-2">
          <button
            type="button"
            disabled
            className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold"
            style={{
              backgroundColor: "rgba(196,151,58,0.15)",
              color: "#c4973a",
              border: "1px solid #c4973a",
              opacity: 0.55,
              cursor: "not-allowed",
            }}
            title="Phase 2 — reuse the QuoteBuilder test picker"
          >
            <FlaskConical className="w-3.5 h-3.5" />
            Add tests (soon)
          </button>
          <Link
            href={`/admin/orders?patient_id=${appt.account?.id ?? ""}`}
            className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border transition-colors"
            style={{
              borderColor: "#2d6b35",
              color: "#e8d5a3",
              backgroundColor: "transparent",
            }}
          >
            <Pencil className="w-3.5 h-3.5" />
            Open order
          </Link>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onReschedule}
            disabled={rescheduling}
            className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border transition-colors"
            style={{
              borderColor: "#c4973a",
              color: "#c4973a",
              backgroundColor: "transparent",
              opacity: rescheduling ? 0.6 : 1,
            }}
          >
            <CalendarIcon className="w-3.5 h-3.5" />
            {rescheduling ? "Saving…" : "Reschedule"}
          </button>
          <button
            type="button"
            onClick={onCancel}
            disabled={cancelling}
            className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border transition-colors"
            style={{
              borderColor: "#e05252",
              color: "#e05252",
              backgroundColor: "transparent",
              opacity: cancelling ? 0.6 : 1,
            }}
          >
            <Trash2 className="w-3.5 h-3.5" />
            {cancelling ? "Cancelling…" : "Cancel"}
          </button>
        </div>
        <button
          type="button"
          disabled
          className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold"
          style={{
            backgroundColor: "#c4973a",
            color: "#0a1a0d",
            opacity: 0.55,
            cursor: "not-allowed",
          }}
          title="Phase 2 — admin Stripe PaymentElement checkout"
        >
          <CreditCard className="w-3.5 h-3.5" />
          Charge card (Phase 2)
        </button>
      </div>
    </div>
  );
}

function QuickActionsCard({ dateIso }: { dateIso: string }) {
  return (
    <div
      className="rounded-xl border overflow-hidden"
      style={{ backgroundColor: "#0f2614", borderColor: "#2d6b35" }}
    >
      <div
        className="px-4 py-3 border-b text-xs font-bold uppercase tracking-wider"
        style={{
          color: "#c4973a",
          letterSpacing: "0.08em",
          borderColor: "#1a3d22",
          backgroundColor: "#1a3d22",
        }}
      >
        Day actions
      </div>
      <div className="px-4 py-4 space-y-2">
        <p className="text-xs" style={{ color: "#8dc63f" }}>
          Click any appointment for details. Reschedule and cancel work
          from the side panel.
        </p>
        <Link
          href={`/admin/clinic/new?date=${dateIso}`}
          className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold transition-colors"
          style={{ backgroundColor: "#c4973a", color: "#0a1a0d" }}
        >
          <Plus className="w-4 h-4" />
          New appointment
        </Link>
      </div>
    </div>
  );
}

// ─── helpers ──────────────────────────────────────────────────────────

function shiftDate(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map((s) => parseInt(s, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}
