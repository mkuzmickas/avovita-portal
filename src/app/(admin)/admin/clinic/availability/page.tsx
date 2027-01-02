import { AvailabilityEditor } from "@/components/admin/AvailabilityEditor";

export const dynamic = "force-dynamic";

/**
 * /admin/clinic/availability
 *
 * Jenna self-manages her consult availability from here. Weekly
 * recurring slots, per-weekday wrap time, and per-date overrides all
 * live in three tables (migration 062). All three are edited through
 * the client component below via /api/admin/consults/availability.
 *
 * Route path stays under /admin/clinic so it sits next to the day view
 * Jenna already uses.
 */
export default function AvailabilityPage() {
  return <AvailabilityEditor />;
}
