import type { Metadata } from "next";
import Link from "next/link";
import { stripe } from "@/lib/stripe";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { CONSULT_PRODUCTS, type ConsultProductSlug } from "@/lib/consults/products";
import { CheckCircle2, Calendar as CalendarIcon, Clock, Mail } from "lucide-react";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Booking confirmed — AvoVita",
  robots: { index: false, follow: false },
};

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

export default async function ConsultSuccessPage({
  searchParams,
}: {
  searchParams: Promise<{ session_id?: string }>;
}) {
  const params = await searchParams;
  const sessionId = params.session_id;

  let productName: string | null = null;
  let whenLabel: string | null = null;
  let deliveryLabel: string | null = null;

  if (sessionId) {
    try {
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      const md = session.metadata ?? {};
      const productSlug = md.product_slug as ConsultProductSlug | undefined;
      const appointmentAt = md.appointment_at;
      if (productSlug && productSlug in CONSULT_PRODUCTS) {
        const p = CONSULT_PRODUCTS[productSlug];
        productName = p.name;
        deliveryLabel = p.delivery === "virtual" ? "Over Zoom" : "In person at 204 Cougartown Close SW";
      }
      if (appointmentAt) {
        const d = new Date(appointmentAt);
        whenLabel = `${d.toLocaleString("en-CA", {
          weekday: "long",
          month: "long",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
          timeZone: "America/Edmonton",
        })} ABT`;
      }

      // The webhook normally fires within seconds of the Stripe redirect,
      // but fall back to a direct DB read to avoid showing a blank page
      // if the customer beat the webhook back here.
      if (!whenLabel) {
        const service = createServiceRoleClient();
        const { data: row } = await service
          .from("orders")
          .select("appointment_at, collection_mode")
          .eq("stripe_session_id", sessionId)
          .maybeSingle();
        if (row) {
          const r = row as { appointment_at: string; collection_mode: string };
          const d = new Date(r.appointment_at);
          whenLabel = `${d.toLocaleString("en-CA", {
            weekday: "long",
            month: "long",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
            timeZone: "America/Edmonton",
          })} ABT`;
          const slug = r.collection_mode as ConsultProductSlug;
          if (slug in CONSULT_PRODUCTS) {
            const p = CONSULT_PRODUCTS[slug];
            productName ??= p.name;
            deliveryLabel ??= p.delivery === "virtual" ? "Over Zoom" : "In person at 204 Cougartown Close SW";
          }
        }
      }
    } catch (e) {
      console.error("[consults/success] stripe retrieve failed", e);
    }
  }

  return (
    <div className="min-h-screen" style={{ backgroundColor: C.ivory }}>
      <div className="max-w-xl mx-auto px-4 py-16">
        <div
          className="rounded-2xl p-8 text-center"
          style={{ backgroundColor: C.white, border: `1px solid ${C.border}` }}
        >
          <div
            className="inline-flex items-center justify-center w-16 h-16 rounded-full mb-5"
            style={{ backgroundColor: "#EAF3E0" }}
          >
            <CheckCircle2 className="w-9 h-9" style={{ color: C.deepGreen }} />
          </div>
          <h1 className="text-2xl font-semibold" style={{ color: C.forest }}>
            Booking confirmed
          </h1>
          <p className="text-sm mt-2" style={{ color: C.textMuted }}>
            Payment received. Jenna is notified and a confirmation is on its way.
          </p>

          {(productName || whenLabel) && (
            <div
              className="mt-6 text-left rounded-xl p-4 space-y-3"
              style={{ backgroundColor: C.ivory, border: `1px solid ${C.border}` }}
            >
              {productName && (
                <div className="flex items-start gap-3">
                  <CalendarIcon className="w-4 h-4 mt-0.5" style={{ color: C.deepGreen }} />
                  <div>
                    <div className="text-xs uppercase tracking-wide" style={{ color: C.textMuted }}>
                      Appointment
                    </div>
                    <div className="text-sm font-medium" style={{ color: C.forest }}>
                      {productName}
                    </div>
                  </div>
                </div>
              )}
              {whenLabel && (
                <div className="flex items-start gap-3">
                  <Clock className="w-4 h-4 mt-0.5" style={{ color: C.deepGreen }} />
                  <div>
                    <div className="text-xs uppercase tracking-wide" style={{ color: C.textMuted }}>
                      When
                    </div>
                    <div className="text-sm font-medium" style={{ color: C.forest }}>
                      {whenLabel}
                    </div>
                  </div>
                </div>
              )}
              {deliveryLabel && (
                <div className="flex items-start gap-3">
                  <Mail className="w-4 h-4 mt-0.5" style={{ color: C.deepGreen }} />
                  <div>
                    <div className="text-xs uppercase tracking-wide" style={{ color: C.textMuted }}>
                      Delivery
                    </div>
                    <div className="text-sm font-medium" style={{ color: C.forest }}>
                      {deliveryLabel}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          <p className="text-xs mt-6" style={{ color: C.textMuted }}>
            Need to reschedule or have questions? Email{" "}
            <a
              href="mailto:jenna@avovita.ca"
              style={{ color: C.deepGreen, fontWeight: 500 }}
            >
              jenna@avovita.ca
            </a>
            .
          </p>

          <Link
            href="/consults"
            className="inline-block mt-6 text-sm font-medium"
            style={{ color: C.deepGreen }}
          >
            Back to bookings
          </Link>
        </div>
      </div>
    </div>
  );
}
