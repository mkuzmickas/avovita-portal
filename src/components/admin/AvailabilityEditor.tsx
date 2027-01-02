"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Calendar as CalendarIcon,
  Clock,
  Loader2,
  Plus,
  Trash2,
  MapPin,
  Video,
  Sparkles,
} from "lucide-react";
import type {
  ConsultAvailabilityOverride,
  ConsultAvailabilityRule,
  ConsultWeekdaySetting,
} from "@/types/consults";
import type { ConsultProductSlug } from "@/lib/consults/products";

const PRODUCT_LABELS: Record<ConsultProductSlug, string> = {
  consult: "In-person consult",
  consult_virtual: "Virtual consult",
  oligoscan: "OligoScan",
};
const ALL_PRODUCTS: ConsultProductSlug[] = [
  "consult",
  "consult_virtual",
  "oligoscan",
];
const WEEKDAY_LABELS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

type Data = {
  rules: ConsultAvailabilityRule[];
  settings: ConsultWeekdaySetting[];
  overrides: ConsultAvailabilityOverride[];
};

export function AvailabilityEditor() {
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await fetch("/api/admin/consults/availability");
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      setData(j as Data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const settingsByWeekday = useMemo(() => {
    const m = new Map<number, ConsultWeekdaySetting>();
    if (data) for (const s of data.settings) m.set(s.weekday, s);
    return m;
  }, [data]);

  const rulesByWeekday = useMemo(() => {
    const m = new Map<number, ConsultAvailabilityRule[]>();
    if (data)
      for (const r of data.rules) {
        const list = m.get(r.weekday) ?? [];
        list.push(r);
        m.set(r.weekday, list);
      }
    return m;
  }, [data]);

  return (
    <div className="p-4 sm:p-6 max-w-[1400px] mx-auto">
      <div className="mb-6 flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1
            className="font-heading text-3xl font-semibold"
            style={{
              color: "#ffffff",
              fontFamily:
                '"Playfair Display", "Cormorant Garamond", Georgia, serif',
            }}
          >
            Availability <span style={{ color: "#c4973a" }}>editor</span>
          </h1>
          <p className="mt-1 text-sm" style={{ color: "#8dc63f" }}>
            Recurring schedule + one-off blocks. Changes are live the
            moment you save — Jenna&rsquo;s bookings page picks them up.
          </p>
        </div>
        <Link
          href="/admin/clinic"
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border"
          style={{
            borderColor: "#2d6b35",
            color: "#e8d5a3",
            backgroundColor: "transparent",
          }}
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Jenna Consults
        </Link>
      </div>

      {loading && (
        <div className="py-10 text-center" style={{ color: "#8dc63f" }}>
          <Loader2 className="w-6 h-6 animate-spin mx-auto" />
        </div>
      )}
      {error && (
        <div
          className="rounded-xl px-4 py-3 text-sm"
          style={{
            backgroundColor: "#3b1010",
            border: "1px solid #e05252",
            color: "#fecaca",
          }}
        >
          {error}
        </div>
      )}

      {data && !loading && (
        <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
          <WeeklyScheduleCard
            rulesByWeekday={rulesByWeekday}
            settingsByWeekday={settingsByWeekday}
            onChanged={load}
          />
          <OverridesCard overrides={data.overrides} onChanged={load} />
        </div>
      )}
    </div>
  );
}

// ─── Weekly schedule card ────────────────────────────────────────────

function WeeklyScheduleCard({
  rulesByWeekday,
  settingsByWeekday,
  onChanged,
}: {
  rulesByWeekday: Map<number, ConsultAvailabilityRule[]>;
  settingsByWeekday: Map<number, ConsultWeekdaySetting>;
  onChanged: () => void;
}) {
  return (
    <section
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
        Weekly recurring schedule
      </div>
      <div className="divide-y" style={{ borderColor: "#1a3d22" }}>
        {WEEKDAY_LABELS.map((label, weekday) => (
          <WeekdayRow
            key={weekday}
            weekday={weekday}
            label={label}
            rules={rulesByWeekday.get(weekday) ?? []}
            setting={settingsByWeekday.get(weekday) ?? null}
            onChanged={onChanged}
          />
        ))}
      </div>
    </section>
  );
}

function WeekdayRow({
  weekday,
  label,
  rules,
  setting,
  onChanged,
}: {
  weekday: number;
  label: string;
  rules: ConsultAvailabilityRule[];
  setting: ConsultWeekdaySetting | null;
  onChanged: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [newTime, setNewTime] = useState("10:00");
  const [newProducts, setNewProducts] = useState<ConsultProductSlug[]>(ALL_PRODUCTS);
  const [savingSetting, setSavingSetting] = useState(false);
  const [wrapTime, setWrapTime] = useState(
    setting?.hard_end_time ? setting.hard_end_time.slice(0, 5) : "",
  );
  const [dayActive, setDayActive] = useState(setting?.active !== false);

  useEffect(() => {
    setWrapTime(setting?.hard_end_time ? setting.hard_end_time.slice(0, 5) : "");
    setDayActive(setting?.active !== false);
  }, [setting?.hard_end_time, setting?.active]);

  const saveSetting = async (patch: { hard_end_time?: string | null; active?: boolean }) => {
    setSavingSetting(true);
    try {
      const body = {
        hard_end_time: patch.hard_end_time !== undefined ? patch.hard_end_time : (wrapTime || null),
        active: patch.active !== undefined ? patch.active : dayActive,
      };
      await fetch(`/api/admin/consults/availability/settings/${weekday}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      onChanged();
    } finally {
      setSavingSetting(false);
    }
  };

  const addRule = async () => {
    if (!/^\d{2}:\d{2}$/.test(newTime)) return;
    if (newProducts.length === 0) return;
    await fetch(`/api/admin/consults/availability/rules`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        weekday,
        start_time: newTime,
        allowed_products: newProducts,
      }),
    });
    setAdding(false);
    setNewTime("10:00");
    setNewProducts(ALL_PRODUCTS);
    onChanged();
  };

  const deleteRule = async (id: string) => {
    if (!confirm("Remove this slot from the weekly schedule?")) return;
    await fetch(`/api/admin/consults/availability/rules/${id}`, {
      method: "DELETE",
    });
    onChanged();
  };

  return (
    <div className="px-4 py-3">
      <div className="flex items-center justify-between gap-3 flex-wrap mb-2">
        <div className="flex items-center gap-2">
          <span
            className="text-sm font-semibold"
            style={{ color: dayActive ? "#ffffff" : "#6ab04c" }}
          >
            {label}
          </span>
          <button
            type="button"
            onClick={() => {
              const next = !dayActive;
              setDayActive(next);
              saveSetting({ active: next });
            }}
            disabled={savingSetting}
            className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full"
            style={{
              backgroundColor: dayActive ? "rgba(141,198,63,0.15)" : "rgba(224,82,82,0.15)",
              border: `1px solid ${dayActive ? "#8dc63f" : "#e05252"}`,
              color: dayActive ? "#8dc63f" : "#e05252",
            }}
          >
            {dayActive ? "On" : "Off"}
          </button>
        </div>
        <div className="flex items-center gap-2">
          <label
            className="text-[11px] flex items-center gap-1.5"
            style={{ color: "#8dc63f" }}
          >
            <Clock className="w-3 h-3" />
            Wrap by
          </label>
          <input
            type="time"
            value={wrapTime}
            onChange={(e) => setWrapTime(e.target.value)}
            onBlur={() => saveSetting({ hard_end_time: wrapTime || null })}
            className="px-2 py-1 rounded text-xs font-mono"
            style={{
              backgroundColor: "#0a1a0d",
              border: "1px solid #2d6b35",
              color: "#e8d5a3",
              colorScheme: "dark",
            }}
          />
          {wrapTime && (
            <button
              type="button"
              onClick={() => {
                setWrapTime("");
                saveSetting({ hard_end_time: null });
              }}
              className="text-[10px]"
              style={{ color: "#6ab04c" }}
              title="Clear wrap time"
            >
              clear
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {rules.length === 0 && !adding && (
          <span className="text-xs italic" style={{ color: "#6ab04c" }}>
            No slots.
          </span>
        )}
        {rules.map((r) => (
          <RuleChip key={r.id} rule={r} onDelete={() => deleteRule(r.id)} />
        ))}
        {!adding && dayActive && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-semibold"
            style={{
              color: "#c4973a",
              border: "1px dashed #c4973a",
              backgroundColor: "transparent",
            }}
          >
            <Plus className="w-3 h-3" />
            Add slot
          </button>
        )}
      </div>

      {adding && (
        <div
          className="mt-3 rounded-lg p-3 flex flex-wrap items-center gap-3"
          style={{
            backgroundColor: "#1a3d22",
            border: "1px solid #2d6b35",
          }}
        >
          <input
            type="time"
            value={newTime}
            onChange={(e) => setNewTime(e.target.value)}
            className="px-2 py-1 rounded text-xs font-mono"
            style={{
              backgroundColor: "#0a1a0d",
              border: "1px solid #2d6b35",
              color: "#e8d5a3",
              colorScheme: "dark",
            }}
          />
          <div className="flex flex-wrap gap-2">
            {ALL_PRODUCTS.map((p) => {
              const on = newProducts.includes(p);
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() =>
                    setNewProducts((prev) =>
                      prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p],
                    )
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-semibold"
                  style={{
                    backgroundColor: on ? "rgba(141,198,63,0.15)" : "transparent",
                    border: `1px solid ${on ? "#8dc63f" : "#2d6b35"}`,
                    color: on ? "#8dc63f" : "#6ab04c",
                  }}
                >
                  {PRODUCT_LABELS[p]}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={addRule}
            className="ml-auto inline-flex items-center gap-1 px-3 py-1.5 rounded text-xs font-semibold"
            style={{ backgroundColor: "#c4973a", color: "#0a1a0d" }}
          >
            Save
          </button>
          <button
            type="button"
            onClick={() => setAdding(false)}
            className="text-xs"
            style={{ color: "#8dc63f" }}
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}

function RuleChip({
  rule,
  onDelete,
}: {
  rule: ConsultAvailabilityRule;
  onDelete: () => void;
}) {
  return (
    <span
      className="inline-flex items-center gap-2 pl-3 pr-1 py-1 rounded-full text-xs"
      style={{
        backgroundColor: "rgba(141,198,63,0.08)",
        border: "1px solid #2d6b35",
        color: "#ffffff",
      }}
    >
      <span className="font-mono font-semibold">{rule.start_time.slice(0, 5)}</span>
      <span className="flex items-center gap-1">
        {rule.allowed_products.map((p) => (
          <ProductDot key={p} product={p as ConsultProductSlug} />
        ))}
      </span>
      <button
        type="button"
        onClick={onDelete}
        className="inline-flex items-center justify-center w-5 h-5 rounded-full"
        style={{ color: "#e05252" }}
        title="Remove this slot"
      >
        <Trash2 className="w-3 h-3" />
      </button>
    </span>
  );
}

function ProductDot({ product }: { product: ConsultProductSlug }) {
  const cfg = (() => {
    if (product === "oligoscan")
      return { icon: Sparkles, color: "#c4973a", title: "OligoScan + Consult" };
    if (product === "consult_virtual")
      return { icon: Video, color: "#87c4ff", title: "Virtual consult" };
    return { icon: MapPin, color: "#8dc63f", title: "In-person consult" };
  })();
  const Icon = cfg.icon;
  return (
    <span title={cfg.title} style={{ color: cfg.color }}>
      <Icon className="w-3 h-3" />
    </span>
  );
}

// ─── Overrides card ──────────────────────────────────────────────────

function OverridesCard({
  overrides,
  onChanged,
}: {
  overrides: ConsultAvailabilityOverride[];
  onChanged: () => void;
}) {
  const [mode, setMode] = useState<"block_day" | "block_range" | "add">("block_day");
  const [date, setDate] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [reason, setReason] = useState("");
  const [products, setProducts] = useState<ConsultProductSlug[]>(ALL_PRODUCTS);
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const reset = () => {
    setDate("");
    setStartTime("");
    setEndTime("");
    setReason("");
    setProducts(ALL_PRODUCTS);
    setLocalError(null);
  };

  const submit = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setLocalError("Pick a date.");
      return;
    }
    const body: Record<string, unknown> = { date, reason: reason || null };
    if (mode === "block_day") {
      body.kind = "block";
    } else if (mode === "block_range") {
      if (!startTime || !endTime) {
        setLocalError("Pick a start and end time.");
        return;
      }
      body.kind = "block";
      body.start_time = startTime;
      body.end_time = endTime;
    } else {
      if (!startTime) {
        setLocalError("Pick a start time.");
        return;
      }
      if (products.length === 0) {
        setLocalError("Pick at least one product for this one-off slot.");
        return;
      }
      body.kind = "add";
      body.start_time = startTime;
      body.allowed_products = products;
    }

    setSaving(true);
    try {
      const r = await fetch(`/api/admin/consults/availability/overrides`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "Save failed");
      reset();
      onChanged();
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    if (!confirm("Remove this override?")) return;
    await fetch(`/api/admin/consults/availability/overrides/${id}`, {
      method: "DELETE",
    });
    onChanged();
  };

  return (
    <section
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
        Date-specific overrides
      </div>

      <div className="px-4 py-4 space-y-3">
        <div className="flex gap-2">
          {(["block_day", "block_range", "add"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className="flex-1 px-3 py-1.5 rounded-lg text-xs font-semibold"
              style={{
                backgroundColor: mode === m ? "rgba(196,151,58,0.15)" : "transparent",
                border: `1px solid ${mode === m ? "#c4973a" : "#2d6b35"}`,
                color: mode === m ? "#c4973a" : "#8dc63f",
              }}
            >
              {m === "block_day"
                ? "Block day"
                : m === "block_range"
                  ? "Block hours"
                  : "Add one-off slot"}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <LabeledInput
            label="Date"
            value={date}
            onChange={setDate}
            type="date"
          />
          {(mode === "block_range" || mode === "add") && (
            <LabeledInput
              label="Start"
              value={startTime}
              onChange={setStartTime}
              type="time"
            />
          )}
          {mode === "block_range" && (
            <LabeledInput
              label="End"
              value={endTime}
              onChange={setEndTime}
              type="time"
            />
          )}
        </div>

        {mode === "add" && (
          <div className="flex flex-wrap gap-2">
            {ALL_PRODUCTS.map((p) => {
              const on = products.includes(p);
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() =>
                    setProducts((prev) =>
                      prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p],
                    )
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-semibold"
                  style={{
                    backgroundColor: on ? "rgba(141,198,63,0.15)" : "transparent",
                    border: `1px solid ${on ? "#8dc63f" : "#2d6b35"}`,
                    color: on ? "#8dc63f" : "#6ab04c",
                  }}
                >
                  {PRODUCT_LABELS[p]}
                </button>
              );
            })}
          </div>
        )}

        <LabeledInput
          label="Reason (optional, internal)"
          value={reason}
          onChange={setReason}
          type="text"
        />

        {localError && (
          <div
            className="rounded-lg px-3 py-2 text-xs"
            style={{
              backgroundColor: "#3b1010",
              border: "1px solid #e05252",
              color: "#fecaca",
            }}
          >
            {localError}
          </div>
        )}

        <button
          type="button"
          onClick={submit}
          disabled={saving}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold"
          style={{ backgroundColor: "#c4973a", color: "#0a1a0d" }}
        >
          {saving ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Plus className="w-4 h-4" />
          )}
          Save override
        </button>
      </div>

      <div
        className="px-4 py-2 text-[10px] font-bold uppercase tracking-wider border-t"
        style={{
          color: "#c4973a",
          letterSpacing: "0.08em",
          borderColor: "#1a3d22",
          backgroundColor: "#1a3d22",
        }}
      >
        Upcoming ({overrides.length})
      </div>
      <div className="divide-y" style={{ borderColor: "#1a3d22" }}>
        {overrides.length === 0 && (
          <div
            className="px-4 py-4 text-xs italic"
            style={{ color: "#6ab04c" }}
          >
            No upcoming overrides. Jenna&rsquo;s weekly schedule runs as usual.
          </div>
        )}
        {overrides.map((o) => (
          <div
            key={o.id}
            className="px-4 py-3 flex items-start justify-between gap-2"
          >
            <div className="min-w-0">
              <div
                className="text-xs font-mono font-semibold"
                style={{ color: "#ffffff" }}
              >
                {formatOverrideHeader(o)}
              </div>
              {o.reason && (
                <div className="text-xs mt-0.5" style={{ color: "#8dc63f" }}>
                  {o.reason}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => remove(o.id)}
              className="inline-flex items-center justify-center w-6 h-6 rounded"
              style={{ color: "#e05252" }}
              title="Remove"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

function LabeledInput({
  label,
  value,
  onChange,
  type,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type: "date" | "time" | "text";
}) {
  return (
    <label className="block">
      <span
        className="block text-[10px] uppercase tracking-wider mb-1"
        style={{ color: "#6ab04c", letterSpacing: "0.08em" }}
      >
        {label}
      </span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-2 py-1.5 rounded text-sm font-mono"
        style={{
          backgroundColor: "#0a1a0d",
          border: "1px solid #2d6b35",
          color: "#e8d5a3",
          colorScheme: "dark",
        }}
      />
    </label>
  );
}

function formatOverrideHeader(o: ConsultAvailabilityOverride): string {
  const dateLabel = new Date(`${o.date}T12:00:00Z`).toLocaleDateString("en-CA", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "America/Edmonton",
  });
  if (o.kind === "block") {
    if (!o.start_time) return `${dateLabel} — BLOCKED (all day)`;
    return `${dateLabel} — BLOCKED ${o.start_time.slice(0, 5)}–${o.end_time ? o.end_time.slice(0, 5) : ""}`;
  }
  const slugs = (o.allowed_products ?? []).map(
    (p) => PRODUCT_LABELS[p as ConsultProductSlug] ?? p,
  );
  return `${dateLabel} — ADD ${o.start_time ? o.start_time.slice(0, 5) : ""} · ${slugs.join(", ")}`;
}
