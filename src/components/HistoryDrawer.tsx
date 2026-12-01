"use client";

import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { CloseIcon, ClockIcon, RefreshIcon } from "./Icons";
import { supabase } from "@/lib/supabase";
import { dbSync } from "@/lib/database-sync";
import { useAuth } from "@/lib/auth-context";
import CatTagSelect from "./CatTagSelect";

interface HistoryDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  userId: string;
  catName: string;
}

interface VisitRow {
  id: string;
  cat_id?: string | null;
  visit_start: string;
  peak_weight_g: number;
  duration_seconds: number | null;
}

interface FeedingRow {
  id: string;
  triggered_at: string;
  trigger_type: "manual" | "schedule" | "voice" | "auto";
  status: "success" | "failed" | "in_progress";
}

const RANGES = [
  { days: 1, label: "Today" },
  { days: 7, label: "7 Days" },
  { days: 30, label: "30 Days" },
] as const;

const TABS = [
  { id: "feedings", label: "Feedings" },
  { id: "visits", label: "Visits" },
] as const;

const ROW_LIMIT = 500;
const CAT_MIN_WEIGHT_G = 500;

const TRIGGER_LABELS: Record<FeedingRow["trigger_type"], string> = {
  manual: "Manual",
  schedule: "Scheduled",
  voice: "Voice",
  auto: "Automatic",
};

const STATUS_LABELS: Record<FeedingRow["status"], string> = {
  success: "Sent",
  failed: "Failed",
  in_progress: "In progress",
};

function formatDay(date: Date) {
  return date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

// Rows arrive newest first, so groups stay in that order
function groupByDay<T>(rows: T[], getIso: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const day = formatDay(new Date(getIso(row)));
    const group = groups.get(day);
    if (group) group.push(row);
    else groups.set(day, [row]);
  }
  return Array.from(groups);
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function WeightTrend({ visits }: { visits: VisitRow[] }) {
  const catVisits = visits.filter((v) => v.peak_weight_g >= CAT_MIN_WEIGHT_G);
  const points = groupByDay(catVisits, (v) => v.visit_start)
    .map(([day, rows]) => ({ day, kg: median(rows.map((r) => r.peak_weight_g)) / 1000 }))
    .reverse();

  if (points.length === 0) return null;

  const latest = points[points.length - 1];
  const min = Math.min(...points.map((p) => p.kg));
  const max = Math.max(...points.map((p) => p.kg));
  const x = (i: number) => 6 + (i / Math.max(1, points.length - 1)) * 288;
  const y = (kg: number) => (max === min ? 32 : 58 - ((kg - min) / (max - min)) * 52);

  return (
    <section className="rounded-[22px] bg-white dark:bg-[#181E2B] border border-black/[0.06] dark:border-white/[0.08] p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[11px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
          Weight Trend (daily median)
        </h3>
        <span className="text-[14px] font-black font-mono">{latest.kg.toFixed(2)} kg</span>
      </div>

      {points.length > 1 ? (
        <>
          <svg
            viewBox="0 0 300 64"
            className="w-full h-auto mt-3 text-emerald-600 dark:text-emerald-400"
            role="img"
            aria-label={`Daily median weight from ${points[0].kg.toFixed(2)} to ${latest.kg.toFixed(2)} kilograms`}
          >
            <polyline
              points={points.map((p, i) => `${x(i)},${y(p.kg)}`).join(" ")}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {points.map((p, i) => (
              <circle key={p.day} cx={x(i)} cy={y(p.kg)} r="3" fill="currentColor">
                <title>{`${p.day}: ${p.kg.toFixed(2)} kg`}</title>
              </circle>
            ))}
          </svg>
          <div className="flex justify-between mt-1.5 text-[10px] font-mono text-neutral-500">
            <span>{points[0].day}</span>
            <span>
              Range {min.toFixed(2)} to {max.toFixed(2)} kg
            </span>
            <span>{latest.day}</span>
          </div>
        </>
      ) : (
        <p className="mt-1 text-[11px] text-neutral-500">A trend line needs visits on at least two days.</p>
      )}
    </section>
  );
}

export default function HistoryDrawer({ isOpen, onClose, userId, catName }: HistoryDrawerProps) {
  const [days, setDays] = useState<number>(7);
  const [tab, setTab] = useState<"feedings" | "visits">("visits");
  const [visits, setVisits] = useState<VisitRow[]>([]);
  const [feedings, setFeedings] = useState<FeedingRow[]>([]);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [reloadKey, setReloadKey] = useState(0);
  const { cats, catProfile } = useAuth();
  const [catFilter, setCatFilter] = useState<"selected" | "unassigned" | "all">("selected");
  const [tagError, setTagError] = useState(false);

  const multiCat = cats.length > 1;
  const shownVisits = !multiCat
    ? visits
    : visits.filter((v) => {
        const owner = cats.find((c) => c.id === v.cat_id);
        if (catFilter === "all") return true;
        return catFilter === "unassigned" ? !owner : owner?.id === catProfile?.id;
      });

  const handleTagVisit = async (visit: VisitRow, catId: string | null) => {
    const setTag = (value: string | null | undefined) =>
      setVisits((prev) => prev.map((v) => (v.id === visit.id ? { ...v, cat_id: value } : v)));
    setTagError(false);
    setTag(catId);
    if (!(await dbSync.assignVisitCat(visit.id, catId))) {
      setTag(visit.cat_id);
      setTagError(true);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setLoadState("loading");

    const since = new Date();
    since.setHours(0, 0, 0, 0);
    since.setDate(since.getDate() - (days - 1));

    async function load() {
      try {
        const [visitResult, feedingResult] = await Promise.all([
          supabase
            .from("cat_visits")
            .select("*")
            .eq("user_id", userId)
            .gte("visit_start", since.toISOString())
            .order("visit_start", { ascending: false })
            .limit(ROW_LIMIT),
          // Row Level Security limits feedings to stations this user owns
          supabase
            .from("feeding_events")
            .select("id, triggered_at, trigger_type, status")
            .gte("triggered_at", since.toISOString())
            .order("triggered_at", { ascending: false })
            .limit(ROW_LIMIT),
        ]);
        if (cancelled) return;
        if (visitResult.error || feedingResult.error) {
          setLoadState("error");
          return;
        }
        setVisits(
          (visitResult.data ?? []).map((row) => ({ ...row, peak_weight_g: Number(row.peak_weight_g) })) as VisitRow[]
        );
        setFeedings((feedingResult.data ?? []) as FeedingRow[]);
        setLoadState("ready");
      } catch {
        if (!cancelled) setLoadState("error");
      }
    }
    load();

    return () => {
      cancelled = true;
    };
  }, [isOpen, days, userId, reloadKey]);

  const count = tab === "feedings" ? feedings.length : shownVisits.length;

  const pill = (active: boolean) =>
    `py-1.5 px-3.5 rounded-full text-[11.5px] font-bold transition-all cursor-pointer ${
      active
        ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 shadow-sm"
        : "border border-neutral-300 dark:border-white/20 text-neutral-700 dark:text-neutral-300 hover:bg-black/5 dark:hover:bg-white/5"
    }`;

  const rowClass =
    "flex items-center justify-between gap-3 px-4 py-2.5 rounded-[16px] bg-white dark:bg-[#181E2B] border border-black/[0.06] dark:border-white/[0.08]";

  const dayHeading = "text-[10.5px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400";

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 select-none"
            aria-hidden="true"
          />

          <motion.aside
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", damping: 28, stiffness: 280 }}
            className="fixed top-0 right-0 bottom-0 w-full max-w-lg bg-[#FAF7F0] dark:bg-[#131720] border-l border-black/10 dark:border-white/10 shadow-2xl z-50 flex flex-col overflow-hidden text-neutral-900 dark:text-white"
            role="dialog"
            aria-label="History"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-black/[0.08] dark:border-white/[0.08] bg-white/70 dark:bg-[#181D2A]/70 backdrop-blur-md">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 flex items-center justify-center">
                  <ClockIcon className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-[15px] font-bold tracking-tight">{multiCat && catFilter !== "selected" ? "Cat" : `${catName}'s`} History</h2>
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400">Feedings, visits and weight</p>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setReloadKey((k) => k + 1)}
                  className="w-8 h-8 rounded-full bg-black/[0.05] dark:bg-white/[0.08] hover:bg-black/10 dark:hover:bg-white/15 flex items-center justify-center cursor-pointer"
                  aria-label="Refresh History"
                >
                  <RefreshIcon className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-8 h-8 rounded-full bg-black/[0.05] dark:bg-white/[0.08] hover:bg-black/10 dark:hover:bg-white/15 flex items-center justify-center cursor-pointer"
                  aria-label="Close History"
                >
                  <CloseIcon className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
              <div className="flex gap-1.5">
                {RANGES.map((r) => (
                  <button
                    key={r.days}
                    type="button"
                    aria-pressed={days === r.days}
                    onClick={() => setDays(r.days)}
                    className={pill(days === r.days)}
                  >
                    {r.label}
                  </button>
                ))}
              </div>

              {multiCat && (
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter visits by cat">
                  {(
                    [
                      { id: "selected", label: catName },
                      { id: "unassigned", label: "Unassigned" },
                      { id: "all", label: "All Cats" },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      aria-pressed={catFilter === f.id}
                      onClick={() => setCatFilter(f.id)}
                      className={pill(catFilter === f.id)}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              )}

              {/* A weight trend only makes sense for one cat */}
              {loadState === "ready" && (!multiCat || catFilter === "selected") && <WeightTrend visits={shownVisits} />}

              {tagError && (
                <p role="alert" className="text-[12px] text-rose-600 dark:text-rose-400">
                  Could not save the cat tag. Try again.
                </p>
              )}

              <div className="flex gap-1.5">
                {TABS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={tab === t.id}
                    onClick={() => setTab(t.id)}
                    className={pill(tab === t.id)}
                  >
                    {t.label}
                    {loadState === "ready" && ` (${t.id === "feedings" ? feedings.length : shownVisits.length})`}
                  </button>
                ))}
              </div>

              {loadState === "loading" && (
                <p role="status" className="py-8 text-center text-[12px] text-neutral-500">
                  Loading history...
                </p>
              )}

              {loadState === "error" && (
                <div role="alert" className="py-6 text-center space-y-2">
                  <p className="text-[12px] text-rose-600 dark:text-rose-400">Could not load history.</p>
                  <button type="button" onClick={() => setReloadKey((k) => k + 1)} className={pill(false)}>
                    Try again
                  </button>
                </div>
              )}

              {loadState === "ready" && count === 0 && (
                <p className="py-8 text-center text-[12px] text-neutral-500">
                  No {tab} recorded in this period.
                </p>
              )}

              {loadState === "ready" &&
                tab === "feedings" &&
                groupByDay(feedings, (f) => f.triggered_at).map(([day, rows]) => (
                  <section key={day} className="space-y-1.5">
                    <h3 className={dayHeading}>{day}</h3>
                    {rows.map((f) => (
                      <div key={f.id} className={rowClass}>
                        <span className="text-[12.5px] font-bold font-mono">{formatTime(f.triggered_at)}</span>
                        <span className="text-[11.5px] font-semibold">{TRIGGER_LABELS[f.trigger_type]}</span>
                        <span
                          className={`text-[11px] ${
                            f.status === "failed" ? "text-rose-600 dark:text-rose-400 font-bold" : "text-neutral-500"
                          }`}
                        >
                          {STATUS_LABELS[f.status]}
                        </span>
                      </div>
                    ))}
                  </section>
                ))}

              {loadState === "ready" &&
                tab === "visits" &&
                groupByDay(shownVisits, (v) => v.visit_start).map(([day, rows]) => (
                  <section key={day} className="space-y-1.5">
                    <h3 className={dayHeading}>
                      {day} · {rows.length} {rows.length === 1 ? "visit" : "visits"}
                    </h3>
                    {rows.map((v) => (
                      <div key={v.id} className={rowClass}>
                        <span className="text-[12.5px] font-bold font-mono">{formatTime(v.visit_start)}</span>
                        <span className="text-[11.5px] font-semibold">{v.peak_weight_g.toFixed(0)} g</span>
                        <span className="text-[11px] text-neutral-500">
                          {v.duration_seconds == null ? "Duration unknown" : `${v.duration_seconds} s`}
                        </span>
                        {multiCat && (
                          <CatTagSelect
                            cats={cats}
                            value={v.cat_id ?? null}
                            onChange={(catId) => handleTagVisit(v, catId)}
                            label={`Cat for visit at ${formatTime(v.visit_start)}`}
                          />
                        )}
                      </div>
                    ))}
                  </section>
                ))}

              {loadState === "ready" && (visits.length === ROW_LIMIT || feedings.length === ROW_LIMIT) && (
                <p className="text-[11px] text-neutral-500">Showing the latest {ROW_LIMIT} records only.</p>
              )}

              {multiCat && (
                <p className="text-[10.5px] text-neutral-500">Feedings are shared by all cats on this feeder.</p>
              )}

              <p className="pt-2 border-t border-black/[0.06] dark:border-white/[0.08] text-[10.5px] leading-relaxed text-neutral-500">
                Visits and feedings are logged only while the dashboard is open and connected to the station.
              </p>
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
