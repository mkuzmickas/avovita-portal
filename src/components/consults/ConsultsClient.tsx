"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Calendar as CalendarIcon,
  Check,
  Clock,
  Loader2,
  Mail,
  Phone,
  Video,
  MapPin,
  Sparkles,
} from "lucide-react";
import {
  CONSULT_PRODUCTS,
  CONSULT_PRODUCT_ORDER,
  type ConsultProductSlug,
} from "@/lib/consults/products";
import type { AvailableSlot } from "@/types/consults";

// Reuse the /tests ivory palette so the two public entry points read
// as one visual system.
const C = {
  forest: "#092819",
  ivory: "#F7F6F0",
  white: "#FFFFFF",
  deepGreen: "#154D31",
  gold: "#C6A04B",
  lime: "#88D45D",
  textMuted: "rgba(9, 40, 25, 0.6)",
  border: "#E5E2D4",
};

type Step = 1 | 2 | 3;

export function ConsultsClient() {
  const [step, setStep] = useState<Step>(1);
  const [productSlug, setProductSlug] = useState<ConsultProductSlug | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<AvailableSlot | null>(null);
  const [slots, setSlots] = useState<AvailableSlot[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [slotsError, setSlotsError] = useState<string | null>(null);

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [smsOptIn, setSmsOptIn] = useState(true);
  // null = unanswered, true = existing, false = new. Controls the copy
  // shown on the details step; backend already dedupes by email so
  // this is an expectation-setter, not a routing decision.
  const [isExistingClient, setIsExistingClient] = useState<boolean | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const product = productSlug ? CONSULT_PRODUCTS[productSlug] : null;

  // Load availability whenever the product selection changes.
  useEffect(() => {
    if (!productSlug) return;
    let cancelled = false;
    setLoadingSlots(true);
    setSlotsError(null);
    fetch(`/api/consults/availability?product=${productSlug}`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        if (data?.error) {
          setSlotsError(data.error);
          setSlots([]);
        } else {
          setSlots(data.slots ?? []);
        }
      })
      .catch((e) => {
        if (!cancelled) setSlotsError(e.message ?? "Couldn't load availability");
      })
      .finally(() => {
        if (!cancelled) setLoadingSlots(false);
      });
    return () => {
      cancelled = true;
    };
  }, [productSlug]);

  const canContinueToDetails = !!selectedSlot;
  const canSubmit =
    !!selectedSlot &&
    !!productSlug &&
    firstName.trim() &&
    lastName.trim() &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) &&
    phone.replace(/\D/g, "").length >= 10;

  async function handleSubmit() {
    if (!canSubmit || !selectedSlot || !productSlug) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch("/api/consults/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          product: productSlug,
          slot: {
            appointment_at: selectedSlot.appointment_at,
            appointment_end_at: selectedSlot.appointment_end_at,
          },
          client: {
            first_name: firstName.trim(),
            last_name: lastName.trim(),
            email: email.trim().toLowerCase(),
            phone: phone.trim(),
          },
          sms_reminders_opted_in: smsOptIn,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.url) {
        throw new Error(data?.error || "Could not start checkout");
      }
      window.location.href = data.url;
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : "Something went wrong");
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen pb-24" style={{ backgroundColor: C.ivory }}>
      <header
        className="w-full px-4 py-6 mb-8"
        style={{ backgroundColor: C.forest, color: C.white }}
      >
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div>
            <h1
              className="text-2xl sm:text-3xl font-semibold"
              style={{ color: C.gold }}
            >
              Book a Consult or OligoScan
            </h1>
            <p className="text-sm mt-1" style={{ color: "rgba(255,255,255,0.7)" }}>
              Delivered by Jenna. One-hour sessions in person or over Zoom.
            </p>
          </div>
          <Sparkles className="hidden sm:block w-8 h-8" style={{ color: C.gold }} />
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-4">
        <StepIndicator current={step} />

        {step === 1 && (
          <ProductPicker
            selected={productSlug}
            onSelect={(slug) => {
              setProductSlug(slug);
              setSelectedSlot(null);
            }}
            onContinue={() => productSlug && setStep(2)}
          />
        )}

        {step === 2 && product && (
          <SlotPicker
            product={product.slug}
            productName={product.name}
            productDuration={product.duration_minutes}
            slots={slots}
            loading={loadingSlots}
            error={slotsError}
            selected={selectedSlot}
            onSelect={setSelectedSlot}
            onBack={() => setStep(1)}
            onContinue={() => canContinueToDetails && setStep(3)}
          />
        )}

        {step === 3 && product && selectedSlot && (
          <DetailsStep
            productName={product.name}
            productPrice={product.price_cad}
            slot={selectedSlot}
            firstName={firstName}
            lastName={lastName}
            email={email}
            phone={phone}
            smsOptIn={smsOptIn}
            delivery={product.delivery}
            isExistingClient={isExistingClient}
            onFirst={setFirstName}
            onLast={setLastName}
            onEmail={setEmail}
            onPhone={setPhone}
            onSmsOptIn={setSmsOptIn}
            onIsExistingClient={setIsExistingClient}
            onBack={() => setStep(2)}
            onSubmit={handleSubmit}
            submitting={submitting}
            error={submitError}
            canSubmit={Boolean(canSubmit)}
          />
        )}

        <ContactJennaCard />
      </div>
    </div>
  );
}

// ─── Step indicator ──────────────────────────────────────────────────

function StepIndicator({ current }: { current: Step }) {
  const labels: Array<{ n: Step; label: string }> = [
    { n: 1, label: "Choose your appointment" },
    { n: 2, label: "Pick a time" },
    { n: 3, label: "Your details" },
  ];
  return (
    <div className="mb-8 flex items-center gap-2 text-sm">
      {labels.map((l, i) => (
        <div key={l.n} className="flex items-center gap-2">
          <div
            className="flex items-center justify-center w-7 h-7 rounded-full font-semibold"
            style={{
              backgroundColor: current >= l.n ? C.deepGreen : "transparent",
              border: `1.5px solid ${current >= l.n ? C.deepGreen : C.border}`,
              color: current >= l.n ? C.white : C.textMuted,
            }}
          >
            {current > l.n ? <Check className="w-4 h-4" /> : l.n}
          </div>
          <span
            style={{
              color: current >= l.n ? C.forest : C.textMuted,
              fontWeight: current === l.n ? 600 : 400,
            }}
          >
            {l.label}
          </span>
          {i < labels.length - 1 && (
            <div
              className="w-8 h-px mx-1"
              style={{ backgroundColor: C.border }}
            />
          )}
        </div>
      ))}
    </div>
  );
}

// ─── Step 1 — product picker ─────────────────────────────────────────

function ProductPicker({
  selected,
  onSelect,
  onContinue,
}: {
  selected: ConsultProductSlug | null;
  onSelect: (s: ConsultProductSlug) => void;
  onContinue: () => void;
}) {
  return (
    <div>
      <div className="grid gap-4 sm:grid-cols-3">
        {CONSULT_PRODUCT_ORDER.map((slug) => {
          const p = CONSULT_PRODUCTS[slug];
          const isSelected = selected === slug;
          return (
            <button
              key={slug}
              onClick={() => onSelect(slug)}
              className="text-left rounded-xl p-5 transition-all"
              style={{
                backgroundColor: C.white,
                border: `2px solid ${isSelected ? C.deepGreen : C.border}`,
                boxShadow: isSelected
                  ? "0 4px 12px rgba(21, 77, 49, 0.15)"
                  : "0 1px 3px rgba(0,0,0,0.04)",
              }}
            >
              <div
                className="inline-flex items-center justify-center w-10 h-10 rounded-lg mb-3"
                style={{
                  backgroundColor: p.delivery === "virtual" ? "#E8F2EC" : "#EAF3E0",
                }}
              >
                {p.delivery === "virtual" ? (
                  <Video className="w-5 h-5" style={{ color: C.deepGreen }} />
                ) : (
                  <MapPin className="w-5 h-5" style={{ color: C.deepGreen }} />
                )}
              </div>
              <h3
                className="text-lg font-semibold mb-1"
                style={{ color: C.forest }}
              >
                {p.name}
              </h3>
              <p
                className="text-xs uppercase tracking-wide mb-3"
                style={{ color: C.textMuted }}
              >
                {p.tagline}
              </p>
              <p className="text-sm mb-4" style={{ color: C.forest }}>
                {p.blurb}
              </p>
              <div
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-semibold"
                style={{
                  backgroundColor: "#F4EFDF",
                  color: C.forest,
                }}
              >
                ${p.price_cad.toLocaleString()} + GST
              </div>
            </button>
          );
        })}
      </div>

      <div
        className="mt-6 rounded-xl p-4 flex items-start gap-3"
        style={{
          backgroundColor: "#F4EFDF",
          border: `1px solid ${C.gold}`,
        }}
      >
        <Sparkles
          className="w-4 h-4 mt-0.5 shrink-0"
          style={{ color: C.deepGreen }}
        />
        <p className="text-sm" style={{ color: C.forest }}>
          <span className="font-semibold">Want to add blood work?</span>{" "}
          Bundling lab testing with a consult or OligoScan needs a
          custom schedule — lab specimens have their own day-of-week
          constraints. Email{" "}
          <a
            href="mailto:jenna@avovita.ca"
            style={{ color: C.deepGreen, fontWeight: 600 }}
          >
            jenna@avovita.ca
          </a>{" "}
          and she&rsquo;ll build a single appointment around both.
        </p>
      </div>

      <div className="mt-6 flex justify-end">
        <button
          onClick={onContinue}
          disabled={!selected}
          className="inline-flex items-center gap-2 px-6 py-3 rounded-lg font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          style={{
            backgroundColor: C.deepGreen,
            color: C.white,
          }}
        >
          Continue
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

// ─── Step 2 — slot picker ────────────────────────────────────────────

function SlotPicker({
  product,
  productName,
  productDuration,
  slots,
  loading,
  error,
  selected,
  onSelect,
  onBack,
  onContinue,
}: {
  product: ConsultProductSlug;
  productName: string;
  productDuration: number;
  slots: AvailableSlot[];
  loading: boolean;
  error: string | null;
  selected: AvailableSlot | null;
  onSelect: (s: AvailableSlot) => void;
  onBack: () => void;
  onContinue: () => void;
}) {
  // Bucket slots by date for a week-by-week feel.
  const byDate = useMemo(() => {
    const m = new Map<string, AvailableSlot[]>();
    for (const s of slots) {
      const list = m.get(s.date) ?? [];
      list.push(s);
      m.set(s.date, list);
    }
    return m;
  }, [slots]);

  const dates = Array.from(byDate.keys()).sort();

  return (
    <div>
      <div
        className="rounded-xl p-5 mb-5"
        style={{
          backgroundColor: C.white,
          border: `1px solid ${C.border}`,
        }}
      >
        <div className="flex items-start gap-3">
          <CalendarIcon className="w-5 h-5 mt-0.5" style={{ color: C.deepGreen }} />
          <div>
            <h3 className="font-semibold" style={{ color: C.forest }}>
              {productName}
            </h3>
            <p className="text-sm" style={{ color: C.textMuted }}>
              {productDuration}-minute appointment. Pick a time that works —
              Jenna runs consults on Tuesdays and Thursdays. All times shown
              in Alberta Time (ABT).
            </p>
          </div>
        </div>
      </div>

      {loading && (
        <div
          className="rounded-xl p-6 text-center"
          style={{ backgroundColor: C.white, border: `1px solid ${C.border}` }}
        >
          <Loader2 className="w-6 h-6 mx-auto animate-spin" style={{ color: C.deepGreen }} />
          <p className="mt-2 text-sm" style={{ color: C.textMuted }}>
            Loading available times…
          </p>
        </div>
      )}

      {error && (
        <div
          className="rounded-xl p-5 text-sm"
          style={{
            backgroundColor: "#FEF2F2",
            border: "1px solid #FCA5A5",
            color: "#7F1D1D",
          }}
        >
          {error}
        </div>
      )}

      {!loading && !error && dates.length === 0 && (
        <div
          className="rounded-xl p-6 text-sm text-center"
          style={{ backgroundColor: C.white, border: `1px solid ${C.border}`, color: C.textMuted }}
        >
          No slots available in the next four weeks. Reach out to Jenna
          directly using the card below.
        </div>
      )}

      {!loading && dates.length > 0 && (
        <div className="space-y-4">
          {dates.map((date) => (
            <div
              key={date}
              className="rounded-xl p-4"
              style={{ backgroundColor: C.white, border: `1px solid ${C.border}` }}
            >
              <div
                className="text-sm font-semibold mb-3"
                style={{ color: C.forest }}
              >
                {formatDateHeading(date)}
              </div>
              <div className="flex flex-wrap gap-2">
                {(byDate.get(date) ?? []).map((slot) => {
                  const isSelected =
                    !!selected && selected.appointment_at === slot.appointment_at;
                  return (
                    <button
                      key={slot.appointment_at}
                      onClick={() => onSelect(slot)}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium transition-colors"
                      style={{
                        backgroundColor: isSelected ? C.deepGreen : C.white,
                        color: isSelected ? C.white : C.forest,
                        border: `1.5px solid ${isSelected ? C.deepGreen : C.border}`,
                      }}
                    >
                      <Clock className="w-3.5 h-3.5" />
                      {formatTime(slot.time)}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="mt-6 flex justify-between">
        <button
          onClick={onBack}
          className="inline-flex items-center gap-2 px-5 py-3 rounded-lg font-medium"
          style={{ color: C.forest, border: `1px solid ${C.border}`, backgroundColor: C.white }}
        >
          <ArrowLeft className="w-4 h-4" />
          Back
        </button>
        <button
          onClick={onContinue}
          disabled={!selected}
          className="inline-flex items-center gap-2 px-6 py-3 rounded-lg font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
          style={{ backgroundColor: C.deepGreen, color: C.white }}
        >
          Continue
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      {/* Unused prop guard — product is kept for future per-product hints */}
      <input type="hidden" value={product} />
    </div>
  );
}

function formatDateHeading(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  return d.toLocaleDateString("en-CA", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "America/Edmonton",
  });
}

function formatTime(hhmm: string): string {
  const [h, m] = hhmm.split(":").map((n) => parseInt(n, 10));
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m.toString().padStart(2, "0")} ${period}`;
}

// ─── Step 3 — client details + submit ────────────────────────────────

function DetailsStep({
  productName,
  productPrice,
  slot,
  firstName,
  lastName,
  email,
  phone,
  smsOptIn,
  delivery,
  isExistingClient,
  onFirst,
  onLast,
  onEmail,
  onPhone,
  onSmsOptIn,
  onIsExistingClient,
  onBack,
  onSubmit,
  submitting,
  error,
  canSubmit,
}: {
  productName: string;
  productPrice: number;
  slot: AvailableSlot;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  smsOptIn: boolean;
  delivery: "in_person" | "virtual";
  isExistingClient: boolean | null;
  onFirst: (v: string) => void;
  onLast: (v: string) => void;
  onEmail: (v: string) => void;
  onPhone: (v: string) => void;
  onSmsOptIn: (v: boolean) => void;
  onIsExistingClient: (v: boolean) => void;
  onBack: () => void;
  onSubmit: () => void;
  submitting: boolean;
  error: string | null;
  canSubmit: boolean;
}) {
  return (
    <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
      <div
        className="rounded-xl p-5 space-y-4"
        style={{ backgroundColor: C.white, border: `1px solid ${C.border}` }}
      >
        <h3 className="font-semibold text-lg" style={{ color: C.forest }}>
          Your details
        </h3>

        <div>
          <div
            className="text-xs font-medium mb-1.5"
            style={{ color: C.textMuted }}
          >
            Have you booked with AvoVita before?
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => onIsExistingClient(false)}
              className="flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-colors"
              style={{
                backgroundColor:
                  isExistingClient === false ? C.deepGreen : C.white,
                color: isExistingClient === false ? C.white : C.forest,
                border: `1.5px solid ${isExistingClient === false ? C.deepGreen : C.border}`,
              }}
            >
              New to AvoVita
            </button>
            <button
              type="button"
              onClick={() => onIsExistingClient(true)}
              className="flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-colors"
              style={{
                backgroundColor:
                  isExistingClient === true ? C.deepGreen : C.white,
                color: isExistingClient === true ? C.white : C.forest,
                border: `1.5px solid ${isExistingClient === true ? C.deepGreen : C.border}`,
              }}
            >
              I already have an account
            </button>
          </div>
          {isExistingClient === true && (
            <p
              className="text-xs mt-2"
              style={{ color: C.textMuted }}
            >
              Use the email your existing AvoVita account is on — this
              booking will link to that account automatically. You can
              log in at{" "}
              <a
                href="/login"
                style={{ color: C.deepGreen, fontWeight: 500 }}
              >
                portal.avovita.ca/login
              </a>{" "}
              afterwards to see everything in one place.
            </p>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <LabeledField label="First name">
            <input
              type="text"
              value={firstName}
              onChange={(e) => onFirst(e.target.value)}
              className="w-full px-3 py-2 rounded-lg focus:outline-none focus:ring-2"
              style={{
                border: `1px solid ${C.border}`,
                color: C.forest,
              }}
            />
          </LabeledField>
          <LabeledField label="Last name">
            <input
              type="text"
              value={lastName}
              onChange={(e) => onLast(e.target.value)}
              className="w-full px-3 py-2 rounded-lg focus:outline-none focus:ring-2"
              style={{
                border: `1px solid ${C.border}`,
                color: C.forest,
              }}
            />
          </LabeledField>
        </div>

        <LabeledField label="Email — receipts and booking confirmation go here">
          <input
            type="email"
            value={email}
            onChange={(e) => onEmail(e.target.value)}
            className="w-full px-3 py-2 rounded-lg focus:outline-none focus:ring-2"
            style={{
              border: `1px solid ${C.border}`,
              color: C.forest,
            }}
          />
        </LabeledField>

        <LabeledField label="Mobile phone — for text reminders and day-of contact">
          <input
            type="tel"
            value={phone}
            onChange={(e) => onPhone(e.target.value)}
            placeholder="(403) 555-1234"
            className="w-full px-3 py-2 rounded-lg focus:outline-none focus:ring-2"
            style={{
              border: `1px solid ${C.border}`,
              color: C.forest,
            }}
          />
        </LabeledField>

        <label className="flex items-start gap-2.5 text-sm cursor-pointer select-none">
          <input
            type="checkbox"
            checked={smsOptIn}
            onChange={(e) => onSmsOptIn(e.target.checked)}
            className="mt-0.5"
          />
          <span style={{ color: C.forest }}>
            Text me a reminder 2 hours before my appointment (in addition to email).
          </span>
        </label>

        {error && (
          <div
            className="rounded-lg px-3 py-2 text-sm"
            style={{
              backgroundColor: "#FEF2F2",
              border: "1px solid #FCA5A5",
              color: "#7F1D1D",
            }}
          >
            {error}
          </div>
        )}

        <div className="flex justify-between pt-2">
          <button
            onClick={onBack}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-lg font-medium"
            style={{ color: C.forest, border: `1px solid ${C.border}`, backgroundColor: C.white }}
          >
            <ArrowLeft className="w-4 h-4" />
            Back
          </button>
          <button
            onClick={onSubmit}
            disabled={!canSubmit || submitting}
            className="inline-flex items-center gap-2 px-6 py-3 rounded-lg font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
            style={{ backgroundColor: C.deepGreen, color: C.white }}
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Opening Stripe…
              </>
            ) : (
              <>
                Proceed to payment
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </div>
      </div>

      <div
        className="rounded-xl p-5 h-fit space-y-3"
        style={{ backgroundColor: C.white, border: `1px solid ${C.border}` }}
      >
        <h3 className="font-semibold" style={{ color: C.forest }}>
          Booking summary
        </h3>
        <div className="text-sm space-y-2">
          <div className="flex justify-between">
            <span style={{ color: C.textMuted }}>Appointment</span>
            <span className="font-medium" style={{ color: C.forest }}>
              {productName}
            </span>
          </div>
          <div className="flex justify-between">
            <span style={{ color: C.textMuted }}>Date</span>
            <span className="font-medium" style={{ color: C.forest }}>
              {formatDateHeading(slot.date)}
            </span>
          </div>
          <div className="flex justify-between">
            <span style={{ color: C.textMuted }}>Time</span>
            <span className="font-medium" style={{ color: C.forest }}>
              {formatTime(slot.time)} ABT
            </span>
          </div>
          <div className="flex justify-between">
            <span style={{ color: C.textMuted }}>Delivery</span>
            <span className="font-medium" style={{ color: C.forest }}>
              {delivery === "virtual" ? "Over Zoom" : "In person"}
            </span>
          </div>
          <div
            className="flex justify-between pt-3 mt-3 border-t"
            style={{ borderColor: C.border }}
          >
            <span style={{ color: C.forest, fontWeight: 600 }}>
              Subtotal
            </span>
            <span style={{ color: C.forest, fontWeight: 600 }}>
              ${productPrice.toLocaleString()}.00
            </span>
          </div>
          <div className="flex justify-between text-xs" style={{ color: C.textMuted }}>
            <span>5% GST</span>
            <span>Added at checkout</span>
          </div>
        </div>

        {delivery === "in_person" ? (
          <p className="text-xs pt-3" style={{ color: C.textMuted }}>
            Address emailed after payment.
          </p>
        ) : (
          <p className="text-xs pt-3" style={{ color: C.textMuted }}>
            Zoom link emailed after payment — no account needed to join.
          </p>
        )}
      </div>
    </div>
  );
}

function LabeledField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span
        className="block text-xs font-medium mb-1"
        style={{ color: C.textMuted }}
      >
        {label}
      </span>
      {children}
    </label>
  );
}

// ─── Contact Jenna card — lives below the wizard on every step ───────

function ContactJennaCard() {
  return (
    <div
      className="mt-10 rounded-xl p-5"
      style={{ backgroundColor: C.white, border: `1px solid ${C.border}` }}
    >
      <div className="flex items-start gap-4">
        <div
          className="inline-flex items-center justify-center w-11 h-11 rounded-full shrink-0"
          style={{ backgroundColor: "#EAF3E0" }}
        >
          <Mail className="w-5 h-5" style={{ color: C.deepGreen }} />
        </div>
        <div className="flex-1">
          <h3 className="font-semibold" style={{ color: C.forest }}>
            Questions? Reach Jenna directly
          </h3>
          <p className="text-sm mt-1" style={{ color: C.textMuted }}>
            Jenna handles every consult and OligoScan personally. Email her
            with anything you want to discuss before booking, or call the
            AvoVita line.
          </p>
          <div className="flex flex-wrap gap-3 mt-3">
            <a
              href="mailto:jenna@avovita.ca"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold"
              style={{ backgroundColor: C.deepGreen, color: C.white }}
            >
              <Mail className="w-4 h-4" />
              jenna@avovita.ca
            </a>
            <a
              href="tel:+18552868482"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold"
              style={{
                color: C.forest,
                border: `1px solid ${C.border}`,
                backgroundColor: C.white,
              }}
            >
              <Phone className="w-4 h-4" />
              1 (855) 286-8482
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
