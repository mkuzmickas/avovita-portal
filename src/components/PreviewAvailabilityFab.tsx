"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { usePathname } from "next/navigation";
import { Calendar, X, Loader2, Info } from "lucide-react";
import { useAnalytics } from "@/lib/analytics/useAnalytics";

/**
 * Floating "Check availability" button + preview-only calendar modal.
 *
 * Catches hesitating shoppers before they bounce: lets them eyeball
 * FloLabs collection availability without committing to checkout.
 *
 * Under the hood: /api/availability/preview hits FloLabs' Acuity
 * public JSON endpoint server-side, aggregates 14 days into a compact
 * per-day summary, caches it, and we render the resulting grid here.
 * No iframe, no interactive booking possible from this widget.
 * (Previous versions embedded Acuity's booking iframe with
 * pointer-events:none — too clunky and hard to read.)
 *
 * Visible on /tests ONLY (and org-scoped equivalents like
 * /org/[slug]/tests). Per Mike (Oct 2026): the FAB was popping up on
 * the home landing, checkout success, portal pages — too much "did you
 * see our calendar?" chatter on every surface. The catalogue page is
 * where a hesitating shopper actually needs to peek at availability.
 */

function shouldHide(pathname: string | null): boolean {
  if (!pathname) return true;
  // Show on the main catalogue page and the org-scoped equivalent.
  if (pathname === "/tests" || pathname.startsWith("/tests/")) return false;
  if (/^\/org\/[^/]+\/tests($|\/)/.test(pathname)) return false;
  // Hide everywhere else.
  return true;
}

interface DaySummary {
  date: string;
  weekday: string;
  slotCount: number;
  firstTime: string | null;
  lastTime: string | null;
}

interface PreviewData {
  fetchedAt: string;
  days: DaySummary[];
  cached: boolean;
}

export function PreviewAvailabilityFab() {
  const pathname = usePathname();
  const { trackEvent } = useAnalytics();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<PreviewData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fabRef = useRef<HTMLButtonElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  const hiddenByRoute = shouldHide(pathname);

  // Hide the FAB while a panel detail is expanded on mobile — the
  // "Check available dates" pill overlaps the OR-ADD-INDIVIDUAL-TESTS
  // heading and clips the first component row. PanelBreakdown
  // dispatches av:panel-detail-open / av:panel-detail-close on mount
  // and unmount so the two components stay decoupled.
  const [panelOpenCount, setPanelOpenCount] = useState(0);
  useEffect(() => {
    const onOpen = () => setPanelOpenCount((n) => n + 1);
    const onClose = () => setPanelOpenCount((n) => Math.max(0, n - 1));
    window.addEventListener("av:panel-detail-open", onOpen);
    window.addEventListener("av:panel-detail-close", onClose);
    return () => {
      window.removeEventListener("av:panel-detail-open", onOpen);
      window.removeEventListener("av:panel-detail-close", onClose);
    };
  }, []);
  const hidden = hiddenByRoute || panelOpenCount > 0;

  // Reset modal state whenever the route changes (incl. into a hidden
  // route). This keeps "each FAB click shows a fresh preview" true and
  // avoids a stale open modal reappearing when returning to a visible
  // page. Adjust-state-during-render is the React-sanctioned pattern
  // for "reset on change" — no effect needed.
  const [lastPath, setLastPath] = useState(pathname);
  if (pathname !== lastPath) {
    setLastPath(pathname);
    if (open) setOpen(false);
  }

  const fetchAvailability = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/availability/preview", { cache: "no-store" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(
          body.error ??
            "Availability preview is temporarily unavailable — you can still see full availability on the booking page.",
        );
        return;
      }
      const json = (await res.json()) as PreviewData;
      setData(json);
    } catch {
      setError(
        "Couldn't reach availability preview. Try again in a moment or open the booking page for the full calendar.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const openModal = useCallback(() => {
    setOpen(true);
    // Don't refetch if we already have fresh data from an earlier open
    // in the same page session — server-side is already cached 10min,
    // but sparing the round-trip is nice UX.
    if (!data) fetchAvailability();
    trackEvent("availability_preview_opened", {
      page_path:
        typeof window !== "undefined" ? window.location.pathname : pathname,
    });
  }, [trackEvent, pathname, data, fetchAvailability]);

  const closeModal = useCallback(() => {
    setOpen(false);
    // Return focus to the FAB once the modal is gone.
    requestAnimationFrame(() => fabRef.current?.focus());
  }, []);

  // Escape to close + focus trap (Tab cycles within the modal).
  useEffect(() => {
    if (!open) return;

    // Move focus into the modal on open.
    requestAnimationFrame(() => closeBtnRef.current?.focus());

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeModal();
        return;
      }
      if (e.key !== "Tab") return;

      const root = modalRef.current;
      if (!root) return;
      const focusable = root.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), textarea, input, select, iframe, [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement as HTMLElement | null;

      if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    // Lock background scroll while the modal is open.
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, closeModal]);

  if (hidden) return null;

  return (
    <>
      {/* ── Floating action button ─────────────────────────────────── */}
      <button
        ref={fabRef}
        type="button"
        onClick={openModal}
        aria-haspopup="dialog"
        aria-label="Preview collection availability"
        className="fixed z-40 inline-flex items-center gap-2 rounded-full font-semibold text-sm transition-transform hover:scale-105 active:scale-95"
        style={{
          // Sit above mobile system gesture areas via safe-area inset.
          // Bottom offset uses a CSS variable set by CartBar (falls back
          // to 1rem when the bar isn't mounted), so the FAB always
          // floats CLEAR of the sticky cart bar on mobile — before this
          // they overlapped on every phone-width viewport.
          right: "max(1rem, env(safe-area-inset-right))",
          bottom:
            "calc(var(--cart-bar-height, 0px) + max(1rem, env(safe-area-inset-bottom)) + 0.5rem)",
          backgroundColor: "#C6A04B",
          color: "#ffffff",
          padding: "0.75rem 1.125rem",
          boxShadow:
            "0 4px 14px rgba(0,0,0,0.45), 0 0 0 1px rgba(106,176,76,0.25)",
        }}
      >
        <Calendar className="w-4 h-4 shrink-0" />
        <span>Check available dates</span>
      </button>

      {/* ── Preview modal ──────────────────────────────────────────── */}
      {open && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center px-4 py-6"
          style={{ backgroundColor: "rgba(0,0,0,0.75)" }}
          onMouseDown={(e) => {
            // Backdrop click closes — but only when the press starts on
            // the backdrop itself, not on a drag out of the panel.
            if (e.target === e.currentTarget) closeModal();
          }}
        >
          <div
            ref={modalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="availability-preview-title"
            className="w-full max-w-2xl rounded-2xl border flex flex-col"
            style={{
              backgroundColor: "#FFFFFF",
              borderColor: "#C6A04B",
              // 100dvh uses the dynamic viewport (excludes Safari's
              // collapsing bottom chrome) so the modal never overflows
              // under the URL bar on mobile.
              maxHeight: "calc(100dvh - 3rem)",
            }}
          >
            {/* Header */}
            <div
              className="flex items-center justify-between gap-3 p-5 border-b shrink-0"
              style={{ borderColor: "#E5E2D4" }}
            >
              <div className="flex items-center gap-3">
                <div
                  className="w-10 h-10 rounded-lg flex items-center justify-center border shrink-0"
                  style={{
                    backgroundColor: "rgba(196,151,58,0.15)",
                    borderColor: "#C6A04B",
                  }}
                >
                  <Calendar className="w-5 h-5" style={{ color: "#C6A04B" }} />
                </div>
                <div>
                  <h2
                    id="availability-preview-title"
                    className="font-heading text-xl font-semibold leading-tight"
                    style={{
                      color: "#092819",
                      fontFamily: '"Cormorant Garamond", Georgia, serif',
                    }}
                  >
                    Availability Preview
                  </h2>
                  <p
                    className="text-xs uppercase tracking-wider font-semibold mt-0.5"
                    style={{ color: "#C6A04B" }}
                  >
                    Not a booking · Book after checkout
                  </p>
                </div>
              </div>
              <button
                ref={closeBtnRef}
                type="button"
                onClick={closeModal}
                aria-label="Close availability preview"
                className="p-1.5 rounded-lg transition-colors shrink-0"
                style={{ color: "#154D31" }}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable body */}
            <div
              ref={bodyRef}
              className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4"
              style={{ maxHeight: "calc(100vh - 12rem)" }}
            >
              {/* Short, loud banner (Mike, Oct 2026). The earlier
                  three-paragraph wall was unreadable on mobile and
                  burying the one thing that actually mattered. */}
              <div
                className="rounded-xl p-4 sm:p-5"
                style={{ backgroundColor: "#C6A04B" }}
              >
                <p
                  className="font-semibold leading-snug text-center"
                  style={{
                    color: "#092819",
                    fontSize: "17px",
                  }}
                >
                  This is a preview only — actual booking happens after
                  checkout.
                </p>
              </div>

              {/* Secondary note — stability-window / fasting nuance. */}
              <div
                className="flex gap-3 rounded-lg border p-3"
                style={{
                  backgroundColor: "rgba(217,169,57,0.10)",
                  borderColor: "#D6AF5B",
                }}
              >
                <Info
                  className="w-4 h-4 shrink-0 mt-0.5"
                  style={{ color: "#D6AF5B" }}
                />
                <p
                  className="text-xs leading-relaxed"
                  style={{ color: "#154D31" }}
                >
                  Tests with short stability windows (CBC, Basic Metabolic
                  Panel, potassium panels, etc.) are Tuesday-only; other
                  tests may have fasting or timing requirements confirmed
                  at checkout.
                </p>
              </div>

              {/* Calendar body */}
              {loading && !data && (
                <div className="flex flex-col items-center gap-2 py-12">
                  <Loader2
                    className="w-6 h-6 animate-spin"
                    style={{ color: "#C6A04B" }}
                  />
                  <p className="text-xs" style={{ color: "#154D31" }}>
                    Loading availability…
                  </p>
                </div>
              )}
              {error && !loading && (
                <div
                  className="rounded-lg border p-4 space-y-3"
                  style={{
                    backgroundColor: "rgba(224,82,82,0.10)",
                    borderColor: "#e05252",
                  }}
                >
                  <p className="text-sm" style={{ color: "#154D31" }}>
                    {error}
                  </p>
                  <p className="text-sm" style={{ color: "#154D31" }}>
                    Order your tests first — the live booking calendar
                    opens as soon as checkout is complete.
                  </p>
                </div>
              )}
              {data && data.days.length > 0 && (
                <>
                  {/* Legend — green = available, amber = limited slots
                      running out, muted gray = nothing left. Fully-booked
                      cells are deliberately dulled so a wall of empty
                      days doesn't visually read as "everything's fine". */}
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <LegendSwatch color="#88D45D" label="Open" />
                    <LegendSwatch color="#D1D5DB" label="Fully booked" />
                  </div>

                  {/* Mobile: 2-col sequential list starting today. */}
                  <div className="grid grid-cols-2 sm:hidden gap-2">
                    {data.days.map((day) => (
                      <DayCell key={day.date} day={day} />
                    ))}
                  </div>

                  {/* Desktop: 7-col grid aligned Sun─Sat like a real
                      calendar. Leading + trailing empty cells pad the
                      first and last rows so the columns stay honest to
                      day-of-week. Weekday header row above the grid
                      labels the columns. */}
                  <div className="hidden sm:block">
                    <div className="grid grid-cols-7 gap-2 mb-2">
                      {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(
                        (label) => (
                          <div
                            key={label}
                            className="text-[10px] uppercase tracking-wider font-bold text-center"
                            style={{ color: "#C6A04B" }}
                          >
                            {label}
                          </div>
                        ),
                      )}
                    </div>
                    <div className="grid grid-cols-7 gap-2">
                      {(() => {
                        const first = data.days[0];
                        const [y, m, d] = first.date.split("-").map(Number);
                        const firstDate = new Date(
                          Date.UTC(y, m - 1, d, 12, 0, 0),
                        );
                        // 0 = Sunday, 6 = Saturday
                        const leading = firstDate.getUTCDay();
                        const trailing =
                          (7 - ((leading + data.days.length) % 7)) % 7;
                        const cells: Array<DaySummary | null> = [
                          ...Array<null>(leading).fill(null),
                          ...data.days,
                          ...Array<null>(trailing).fill(null),
                        ];
                        return cells.map((cell, i) =>
                          cell ? (
                            <DayCell key={cell.date} day={cell} />
                          ) : (
                            <div key={`pad-${i}`} aria-hidden="true" />
                          ),
                        );
                      })()}
                    </div>
                  </div>

                  {/* Timestamp + refresh */}
                  <div
                    className="flex items-center justify-between text-xs pt-2 border-t"
                    style={{ borderColor: "#E5E2D4", color: "#4a7a56" }}
                  >
                    <span>
                      Snapshot from our booking system · updated{" "}
                      {new Date(data.fetchedAt).toLocaleTimeString("en-CA", {
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </span>
                    <button
                      type="button"
                      onClick={fetchAvailability}
                      disabled={loading}
                      className="underline disabled:opacity-50"
                      style={{ color: "#C6A04B" }}
                    >
                      {loading ? "Refreshing…" : "Refresh"}
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* Footer */}
            <div
              className="p-5 border-t shrink-0 flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between"
              style={{
                borderColor: "#E5E2D4",
                // Respect iOS Safari's bottom chrome (home indicator + URL
                // bar). Without this the Close button on mobile hid
                // behind the browser nav; the max() clamp keeps the
                // regular 1.25rem bottom padding on desktop where the
                // inset is 0.
                paddingBottom:
                  "max(1.25rem, calc(1rem + env(safe-area-inset-bottom)))",
              }}
            >
              <p className="text-xs" style={{ color: "#154D31" }}>
                To book a specific slot, order your tests first — the
                live booking calendar opens as soon as checkout is
                complete.
              </p>
              <button
                type="button"
                onClick={closeModal}
                className="inline-flex items-center justify-center px-5 py-2.5 rounded-lg text-sm font-semibold transition-colors"
                style={{ backgroundColor: "#C6A04B", color: "#ffffff" }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ─── Helpers ──────────────────────────────────────────────────────────

function LegendSwatch({ color, label }: { color: string; label: string }) {
  return (
    <span
      className="inline-flex items-center gap-1.5"
      style={{ color: "#154D31" }}
    >
      <span
        aria-hidden="true"
        className="inline-block w-3 h-3 rounded-sm border"
        style={{ backgroundColor: color, borderColor: color }}
      />
      {label}
    </span>
  );
}

function DayCell({ day }: { day: DaySummary }) {
  // Bucket by slot count. Numbers tuned to FloLabs' typical daily
  // capacity — if their scheduling changes materially the thresholds
  // Two states only (Mike, Oct 2026): either the day has at least
  // one slot or it doesn't. The old three-way (good / limited / none)
  // added "almost full" amber which users read as a warning when
  // really it's still bookable. Simpler + more accurate.
  const bucket: "open" | "none" = day.slotCount > 0 ? "open" : "none";

  const palette = {
    open: {
      bg: "rgba(136,212,93,0.14)",
      border: "#88D45D",
      accent: "#154D31",
      dateColor: "#092819",
      countColor: "#154D31",
      rangeColor: "#154D31",
    },
    none: {
      bg: "#F3F4F6",
      border: "#D1D5DB",
      accent: "#6B7280",
      dateColor: "#6B7280",
      countColor: "#6B7280",
      rangeColor: "#6B7280",
    },
  }[bucket];

  // "Aug 11" style. Constructed via UTC noon so the tz offset can't
  // flip the label onto the wrong day.
  const [y, m, d] = day.date.split("-").map(Number);
  const dayLabel = new Intl.DateTimeFormat("en-CA", {
    month: "short",
    day: "numeric",
  }).format(new Date(Date.UTC(y, m - 1, d, 12, 0, 0)));

  const rangeLabel =
    day.firstTime && day.lastTime
      ? day.firstTime === day.lastTime
        ? day.firstTime
        : `${day.firstTime} – ${day.lastTime}`
      : null;

  const countLabel =
    day.slotCount === 0
      ? "Fully booked"
      : day.slotCount === 1
        ? "1 slot"
        : `${day.slotCount} slots`;

  return (
    <div
      className="rounded-lg border p-2.5 flex flex-col gap-1"
      style={{ backgroundColor: palette.bg, borderColor: palette.border }}
    >
      <p
        className="text-[10px] uppercase tracking-wider font-semibold"
        style={{ color: palette.accent }}
      >
        {day.weekday}
      </p>
      <p
        className="text-sm font-semibold leading-tight"
        style={{ color: palette.dateColor }}
      >
        {dayLabel}
      </p>
      <p
        className="text-xs font-semibold"
        style={{ color: palette.countColor }}
      >
        {countLabel}
      </p>
      {rangeLabel && (
        <p className="text-[10px]" style={{ color: palette.rangeColor }}>
          {rangeLabel}
        </p>
      )}
    </div>
  );
}
