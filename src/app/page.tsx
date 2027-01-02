import Link from "next/link";
import { FlaskConical, Shield, Clock, ArrowRight, Sparkles } from "lucide-react";

export default function HomePage() {
  return (
    <div style={{ backgroundColor: "#FFFFFF", color: "#154D31" }}>
      {/* ─── Navbar ─────────────────────────────────────────────────────── */}
      <header
        className="absolute top-0 left-0 right-0 z-20"
        style={{ backgroundColor: "transparent" }}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 flex items-center justify-between gap-3">
          <Link href="/" className="flex items-center">
            <img
              src="/logo-dark.png"
              alt="AvoVita — Private Blood Testing"
              style={{ height: 40, width: "auto", display: "block" }}
            />
          </Link>

          {/* Understated Existing Client Login — only login entry on homepage */}
          <Link
            href="/login"
            className="text-sm font-medium px-4 py-2 rounded-lg border transition-colors"
            style={{
              color: "#154D31",
              borderColor: "#E5E2D4",
              backgroundColor: "transparent",
            }}
            onMouseEnter={undefined}
          >
            Existing Client Login
          </Link>
        </div>
      </header>

      {/* ─── Hero ─────────────────────────────────────────────── */}
      <section
        className="relative flex items-center justify-center px-4 sm:px-6 pt-24 pb-4 md:pt-32 md:pb-6"
        style={{ backgroundColor: "#FFFFFF" }}
      >
        {/* Soft radial glow */}
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              "radial-gradient(ellipse at center, #F7F6F0 0%, #F7F6F0 70%)",
          }}
        />

        <div className="relative max-w-4xl mx-auto text-center">
          <h1
            className="font-heading text-5xl md:text-7xl font-semibold mb-8 leading-[1.05] tracking-tight"
            style={{
              color: "#092819",
              fontFamily: '"Cormorant Garamond", Georgia, serif',
            }}
          >
            Private Lab Testing,
            <br />
            <span style={{ color: "#C6A04B" }}>Delivered</span> to Your Door
          </h1>

          <p
            className="text-lg md:text-xl mb-12 max-w-2xl mx-auto leading-relaxed"
            style={{ color: "#154D31" }}
          >
            Skip the clinic. A phlebotomist visits your home for lab draws,
            or book a consult or OligoScan with Jenna — in person or over
            Zoom.
          </p>

          {/* Dual CTAs — the destination split */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-stretch justify-center gap-3 sm:gap-4 max-w-3xl mx-auto">
            <Link
              href="/tests"
              className="flex-1 inline-flex flex-col items-start gap-2.5 px-7 py-6 rounded-2xl transition-colors text-left"
              style={{
                backgroundColor: "#C6A04B",
                color: "#ffffff",
              }}
            >
              <div className="flex items-center gap-2">
                <FlaskConical className="w-5 h-5" />
                <span
                  className="text-[10px] uppercase tracking-widest font-bold"
                  style={{ letterSpacing: "0.12em" }}
                >
                  Lab testing
                </span>
              </div>
              <div className="text-lg md:text-xl font-semibold">
                Browse lab tests &amp; panels
              </div>
              <div className="text-xs opacity-90">
                495 tests · in-home draw · results to your portal
              </div>
              <div className="inline-flex items-center gap-1 text-sm font-semibold mt-1">
                Start here <ArrowRight className="w-4 h-4" />
              </div>
            </Link>
            <Link
              href="/consults"
              className="flex-1 inline-flex flex-col items-start gap-2.5 px-7 py-6 rounded-2xl border-2 transition-colors text-left"
              style={{
                backgroundColor: "#092819",
                borderColor: "#C6A04B",
                color: "#ffffff",
              }}
            >
              <div className="flex items-center gap-2" style={{ color: "#C6A04B" }}>
                <Sparkles className="w-5 h-5" />
                <span
                  className="text-[10px] uppercase tracking-widest font-bold"
                  style={{ letterSpacing: "0.12em" }}
                >
                  Consult &amp; OligoScan
                </span>
              </div>
              <div className="text-lg md:text-xl font-semibold">
                Book a consult or OligoScan
              </div>
              <div className="text-xs" style={{ color: "rgba(255,255,255,0.75)" }}>
                1-hour sessions with Jenna · in person or Zoom
              </div>
              <div
                className="inline-flex items-center gap-1 text-sm font-semibold mt-1"
                style={{ color: "#C6A04B" }}
              >
                Book now <ArrowRight className="w-4 h-4" />
              </div>
            </Link>
          </div>
        </div>
      </section>

      {/* ─── How It Works ───────────────────────────────────────────────── */}
      <section className="px-4 sm:px-6 pt-12 pb-24" style={{ backgroundColor: "#FFFFFF" }}>
        <div className="max-w-5xl mx-auto">
          <div className="text-center mb-16">
            <h2
              className="font-heading text-4xl md:text-5xl font-semibold mb-4"
              style={{
                color: "#092819",
                fontFamily: '"Cormorant Garamond", Georgia, serif',
              }}
            >
              How It Works
            </h2>
            <p className="text-base max-w-xl mx-auto" style={{ color: "#154D31" }}>
              A seamless experience from order to results — designed for discretion and convenience.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[
              {
                icon: FlaskConical,
                title: "Order Online",
                description:
                  "Browse our catalogue of private lab tests. Add tests to your cart and check out securely.",
              },
              {
                icon: Clock,
                title: "In-Home Collection",
                description:
                  "A phlebotomist visits your home at a time that suits you. No clinic waiting rooms.",
              },
              {
                icon: Shield,
                title: "Secure Results",
                description:
                  "Results delivered to your private client portal. Protected under Alberta PIPA.",
              },
            ].map(({ icon: Icon, title, description }, idx) => (
              <div
                key={title}
                className="p-8 rounded-2xl border text-center transition-colors"
                style={{
                  backgroundColor: "#FFFFFF",
                  borderColor: "#E5E2D4",
                }}
              >
                <p
                  className="mb-3 font-semibold uppercase"
                  style={{
                    color: "#C6A04B",
                    fontSize: "11px",
                    letterSpacing: "0.15em",
                  }}
                >
                  Step {idx + 1}
                </p>
                <div
                  className="w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-5 border"
                  style={{
                    backgroundColor: "#F7F6F0",
                    borderColor: "#E5E2D4",
                  }}
                >
                  <Icon className="w-7 h-7" style={{ color: "#88D45D" }} />
                </div>
                <h3
                  className="font-heading text-2xl font-semibold mb-3"
                  style={{
                    color: "#092819",
                    fontFamily: '"Cormorant Garamond", Georgia, serif',
                  }}
                >
                  {title}
                </h3>
                <p className="text-sm leading-relaxed" style={{ color: "#154D31" }}>
                  {description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ─── CTA band ──────────────────────────────────────────────────── */}
      <section className="px-4 sm:px-6 py-20" style={{ backgroundColor: "#F7F6F0" }}>
        <div className="max-w-3xl mx-auto text-center">
          <h2
            className="font-heading text-3xl md:text-4xl font-semibold mb-4"
            style={{
              color: "#092819",
              fontFamily: '"Cormorant Garamond", Georgia, serif',
            }}
          >
            Ready to take control of <span style={{ color: "#C6A04B" }}>your health?</span>
          </h2>
          <p className="mb-8 text-base" style={{ color: "#154D31" }}>
            Private, convenient, and PIPA-compliant lab testing in Calgary.
          </p>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3">
            <Link
              href="/tests"
              className="inline-flex items-center justify-center gap-2 px-8 py-3.5 font-semibold rounded-xl transition-colors"
              style={{ backgroundColor: "#C6A04B", color: "#ffffff" }}
            >
              View All Tests
              <ArrowRight className="w-5 h-5" />
            </Link>
            <Link
              href="/consults"
              className="inline-flex items-center justify-center gap-2 px-8 py-3.5 font-semibold rounded-xl border transition-colors"
              style={{
                backgroundColor: "transparent",
                borderColor: "#092819",
                color: "#092819",
              }}
            >
              Book a Consult
              <ArrowRight className="w-5 h-5" />
            </Link>
          </div>
        </div>
      </section>

      {/* ─── Footer ────────────────────────────────────────────────────── */}
      <footer
        className="px-4 sm:px-6 py-10 text-center text-xs border-t"
        style={{
          backgroundColor: "#FFFFFF",
          borderColor: "#FFFFFF",
          color: "#4a7a56",
        }}
      >
        <p>© {new Date().getFullYear()} AvoVita · Calgary, AB</p>
        <p className="mt-2">
          All health information protected under Alberta PIPA.{" "}
          <Link
            href="/login"
            className="underline"
            style={{ color: "#154D31" }}
          >
            Existing Client Login
          </Link>
        </p>
      </footer>
    </div>
  );
}
