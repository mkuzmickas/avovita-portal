import type { Metadata } from "next";
import { ConsultsClient } from "@/components/consults/ConsultsClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Book a Consult or OligoScan — AvoVita",
  description:
    "Book a one-hour consult with Jenna, in person or over Zoom, or combine it with an OligoScan intracellular mineral and heavy-metal scan.",
  robots: { index: false, follow: false },
};

export default function ConsultsPage() {
  return <ConsultsClient />;
}
