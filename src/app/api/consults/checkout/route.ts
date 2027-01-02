import { NextRequest, NextResponse } from "next/server";
import { stripe } from "@/lib/stripe";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { getGstTaxRate } from "@/lib/stripe/getGstTaxRate";
import {
  buildAvailableSlots,
  type ExistingBooking,
} from "@/lib/consults/availability";
import {
  CONSULT_PRODUCTS,
  type ConsultProductSlug,
} from "@/lib/consults/products";
import type {
  ConsultAvailabilityOverride,
  ConsultAvailabilityRule,
  ConsultSlotHold,
  ConsultWeekdaySetting,
} from "@/types/consults";

/**
 * POST /api/consults/checkout
 *
 * Validates the chosen slot is still available, places a hold, then
 * opens a Stripe Checkout Session. The hold lives for the Stripe
 * session's lifetime (30 min default) so two clients can't grab the
 * same slot in parallel. The webhook consumes the hold on
 * checkout.session.completed.
 *
 * Body:
 *   {
 *     product: "consult" | "consult_virtual" | "oligoscan",
 *     slot: { appointment_at: ISO, appointment_end_at: ISO },
 *     client: { first_name, last_name, email, phone },
 *     sms_reminders_opted_in: boolean
 *   }
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const productSlug = String(body?.product ?? "");
    if (!(productSlug in CONSULT_PRODUCTS)) {
      return NextResponse.json({ error: "Unknown product" }, { status: 400 });
    }
    const product = CONSULT_PRODUCTS[productSlug as ConsultProductSlug];

    const slot = body?.slot;
    if (!slot?.appointment_at || !slot?.appointment_end_at) {
      return NextResponse.json({ error: "Missing slot" }, { status: 400 });
    }
    const slotStart = new Date(slot.appointment_at);
    const slotEnd = new Date(slot.appointment_end_at);
    if (Number.isNaN(slotStart.getTime()) || Number.isNaN(slotEnd.getTime())) {
      return NextResponse.json({ error: "Invalid slot times" }, { status: 400 });
    }
    // Slot duration must match the product's — stops tampering.
    const minutes = (slotEnd.getTime() - slotStart.getTime()) / 60_000;
    if (Math.abs(minutes - product.duration_minutes) > 0.5) {
      return NextResponse.json(
        { error: "Slot duration does not match product" },
        { status: 400 },
      );
    }

    const client = body?.client ?? {};
    const firstName = String(client.first_name ?? "").trim();
    const lastName = String(client.last_name ?? "").trim();
    const email = String(client.email ?? "").trim().toLowerCase();
    const phone = String(client.phone ?? "").trim();

    if (!firstName || !lastName) {
      return NextResponse.json(
        { error: "First and last name are required" },
        { status: 400 },
      );
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: "Valid email required" }, { status: 400 });
    }
    if (!phone || phone.replace(/\D/g, "").length < 10) {
      return NextResponse.json(
        { error: "A phone number is required so Jenna can reach you if needed" },
        { status: 400 },
      );
    }

    const smsOptIn = body?.sms_reminders_opted_in !== false;

    const service = createServiceRoleClient();

    // Re-run availability for this product across a small window that
    // brackets the requested slot — guarantees we're not booking into
    // a newly blocked day or an overlapping fresh booking.
    const day = new Date(slotStart).toLocaleDateString("en-CA", {
      timeZone: "America/Edmonton",
    });

    const [rulesRes, settingsRes, overridesRes, bookingsRes, holdsRes] =
      await Promise.all([
        service
          .from("consult_availability_rules")
          .select("*")
          .eq("active", true),
        service.from("consult_weekday_settings").select("*"),
        service
          .from("consult_availability_overrides")
          .select("*")
          .eq("active", true)
          .eq("date", day),
        service
          .from("orders")
          .select("appointment_at, appointment_end_at, status")
          .in("collection_mode", ["consult", "consult_virtual", "oligoscan"])
          .not("appointment_at", "is", null)
          .gte("appointment_at", new Date(slotStart.getTime() - 4 * 3600_000).toISOString())
          .lte("appointment_at", new Date(slotEnd.getTime() + 4 * 3600_000).toISOString()),
        service
          .from("consult_slot_holds")
          .select("*")
          .is("consumed_at", null)
          .gte("expires_at", new Date().toISOString())
          .gte("appointment_at", new Date(slotStart.getTime() - 4 * 3600_000).toISOString())
          .lte("appointment_at", new Date(slotEnd.getTime() + 4 * 3600_000).toISOString()),
      ]);

    for (const res of [rulesRes, settingsRes, overridesRes, bookingsRes, holdsRes]) {
      if (res.error) {
        console.error("[consults/checkout] supabase read error", res.error);
        return NextResponse.json({ error: "Availability check failed" }, { status: 500 });
      }
    }

    const offerable = buildAvailableSlots({
      productSlug: product.slug,
      fromDate: day,
      toDate: day,
      rules: (rulesRes.data ?? []) as unknown as ConsultAvailabilityRule[],
      weekdaySettings: (settingsRes.data ?? []) as unknown as ConsultWeekdaySetting[],
      overrides: (overridesRes.data ?? []) as unknown as ConsultAvailabilityOverride[],
      existingBookings: (bookingsRes.data ?? []) as unknown as ExistingBooking[],
      activeHolds: (holdsRes.data ?? []) as unknown as ConsultSlotHold[],
    });

    const matching = offerable.find(
      (s) =>
        new Date(s.appointment_at).getTime() === slotStart.getTime() &&
        new Date(s.appointment_end_at).getTime() === slotEnd.getTime(),
    );
    if (!matching) {
      return NextResponse.json(
        {
          error:
            "That slot just went — someone else booked it while you were choosing. Please pick another time.",
        },
        { status: 409 },
      );
    }

    // Place the hold BEFORE we call Stripe, so even if Stripe is slow
    // the next client to submit sees the slot as taken. Expires at
    // now + 35 min (Stripe session default is 30 min, 5-min buffer).
    const expiresAt = new Date(Date.now() + 35 * 60_000).toISOString();
    const { data: holdRow, error: holdErr } = await service
      .from("consult_slot_holds")
      .insert({
        appointment_at: slotStart.toISOString(),
        appointment_end_at: slotEnd.toISOString(),
        product_slug: product.slug,
        client_email: email,
        expires_at: expiresAt,
      })
      .select("id")
      .single();
    if (holdErr || !holdRow) {
      console.error("[consults/checkout] hold insert failed", holdErr);
      return NextResponse.json({ error: "Could not reserve slot" }, { status: 500 });
    }

    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://portal.avovita.ca";
    const gstRateId = await getGstTaxRate();

    const lineItems = [
      {
        price_data: {
          currency: "cad" as const,
          product_data: {
            name: product.name,
            description: product.tagline,
          },
          unit_amount: Math.round(product.price_cad * 100),
        },
        quantity: 1,
        tax_rates: [gstRateId],
      },
    ];

    const metadata: Record<string, string> = {
      avovita_kind: "consult",
      version: "1",
      product_slug: product.slug,
      hold_id: holdRow.id,
      appointment_at: slotStart.toISOString(),
      appointment_end_at: slotEnd.toISOString(),
      first_name: firstName,
      last_name: lastName,
      phone,
      sms_reminders_opted_in: smsOptIn ? "true" : "false",
    };

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      currency: "cad",
      line_items: lineItems,
      success_url: `${appUrl}/consults/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${appUrl}/consults?canceled=1`,
      customer_email: email,
      metadata,
      payment_intent_data: {
        metadata: {
          avovita_kind: "consult",
          product_slug: product.slug,
        },
      },
    });

    // Tag the hold with the Stripe session so the webhook can consume
    // it cleanly even if the client's success redirect never lands.
    await service
      .from("consult_slot_holds")
      .update({ stripe_session_id: session.id })
      .eq("id", holdRow.id);

    return NextResponse.json({ url: session.url, session_id: session.id });
  } catch (error) {
    console.error("[consults/checkout] error", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to create checkout session",
      },
      { status: 500 },
    );
  }
}
