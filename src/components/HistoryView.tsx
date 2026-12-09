"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { CatIcon, ChevronDownIcon, CloseIcon, PencilIcon, RefreshIcon } from "./Icons";
import { supabase } from "@/lib/supabase";
import { dbSync } from "@/lib/database-sync";
import { useAuth } from "@/lib/auth-context";
import CatTagSelect from "./CatTagSelect";
import WeightTrend from "./WeightTrend";
import RoutineEditor from "./RoutineEditor";
import { useOpenCatEditor } from "./DashboardConsole";
import {
  formatKg,
  formatKgChange,
  formatTime,
  formatTimeAgo,
  groupByDay,
  startOfRange,
  summarizeVisits,
  type VisitRecord as VisitRow,
} from "@/lib/visit-stats";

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
  { id: "schedule", label: "Schedule" },
] as const;

const ROW_LIMIT = 500;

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

export default function HistoryView() {
  const [days, setDays] = useState<number>(7);
  const [tab, setTab] = useState<"feedings" | "visits" | "schedule">("visits");
  const [visits, setVisits] = useState<VisitRow[]>([]);
  const [feedings, setFeedings] = useState<FeedingRow[]>([]);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [reloadKey, setReloadKey] = useState(0);
  const { user, cats, catProfile, selectCat } = useAuth();
  const openCatEditor = useOpenCatEditor();
  const userId = user?.id;
  const catName = catProfile?.catName ?? "Your Cat";
  const [catFilter, setCatFilter] = useState<"selected" | "unassigned" | "all">("selected");
  const [tagError, setTagError] = useState(false);
  const router = useRouter();
  const dialogRef = useRef<HTMLDivElement>(null);
  const close = () => router.push("/dashboard", { scroll: false });

  // Focus the popup so Escape and keyboard scrolling work right away
  useEffect(() => {
    dialogRef.current?.focus();
  }, [userId]);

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
    if (!userId) return;
    const ownerId = userId;
    let cancelled = false;
    setLoadState("loading");

    const since = startOfRange(days);

    async function load() {
      try {
        const [visitResult, feedingResult] = await Promise.all([
          supabase
            .from("cat_visits")
            .select("*")
            .eq("user_id", ownerId)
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
  }, [days, userId, reloadKey]);

  const count = tab === "feedings" ? feedings.length : shownVisits.length;

  const pill = (active: boolean) =>
    `py-1.5 px-3.5 rounded-full text-[11.5px] font-bold transition-all cursor-pointer ${
      active
        ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 shadow-sm"
        : "border border-neutral-300 dark:border-white/20 text-neutral-700 dark:text-neutral-300 hover:bg-black/5 dark:hover:bg-white/5"
    }`;

  const roundButton =
    "w-8 h-8 rounded-full bg-white dark:bg-white/10 hover:bg-neutral-100 dark:hover:bg-white/15 text-neutral-800 dark:text-white flex items-center justify-center shadow-sm border border-black/[0.05] dark:border-white/10 transition-all active:scale-95 cursor-pointer";

  const rowClass =
    "flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-4 py-2.5 rounded-[16px] bg-white dark:bg-[#181E2B] border border-black/[0.06] dark:border-white/[0.08]";

  const dayHeading = "text-[10.5px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400";

  const showsOneCat = !multiCat || catFilter === "selected";
  // The 30-day change is limited to the chosen range
  const stats = summarizeVisits(shownVisits, days);
  const summary = [
    { label: "Visits", value: String(shownVisits.length) },
    { label: "Last Visit", value: stats.lastVisit ? formatTimeAgo(stats.lastVisit.visit_start) : "--" },
    ...(showsOneCat
      ? [
          { label: "Latest Weight", value: formatKg(stats.latestKg) },
          { label: "Weight Change", value: formatKgChange(stats.changeKg) },
        ]
      : []),
  ];

  // One picker covers each cat plus the two cross-cat views
  const viewValue = catFilter === "selected" ? catProfile?.id ?? "" : catFilter;
  const viewTitle = catFilter === "all" ? "All Cats" : catFilter === "unassigned" ? "Unassigned Visits" : catName;
  const viewSubtitle =
    catFilter === "all"
      ? `${cats.length} cats on this feeder`
      : catFilter === "unassigned"
        ? "Visits with no cat tagged"
        : catProfile?.catBreed;

  const handlePickView = (value: string) => {
    if (value === "all" || value === "unassigned") {
      setCatFilter(value);
      return;
    }
    selectCat(value);
    setCatFilter("selected");
  };

  // The layout redirects signed-out visitors
  if (!userId) return null;

  return (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center sm:p-5">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.2 }}
        onClick={close}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        aria-hidden="true"
      />

      <motion.div
        ref={dialogRef}
        initial={{ opacity: 0, y: 24, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: "spring", damping: 28, stiffness: 320 }}
        // Handled here so Escape in the cat editor above does not close this popup
        onKeyDown={(e) => {
          if (e.key === "Escape") close();
        }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="history-title"
        tabIndex={-1}
        className="relative w-full max-w-4xl h-[92dvh] sm:h-[min(88dvh,720px)] flex flex-col overflow-hidden rounded-t-[28px] sm:rounded-[28px] lg:rounded-[32px] bg-[#FAF7F0] dark:bg-[#161B26] border border-black/[0.08] dark:border-white/[0.1] text-neutral-900 dark:text-white shadow-2xl select-text focus:outline-none"
      >
        {/* Header mirrors the dashboard cards: small label above a large headline */}
        <header className="shrink-0 flex items-start justify-between gap-3 px-4 sm:px-6 pt-4 sm:pt-5 pb-3 border-b border-black/[0.06] dark:border-white/[0.06]">
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-widest text-neutral-500 dark:text-neutral-400">
              Records &amp; Trends
            </span>
            <h1 id="history-title" className="mt-1 text-[24px] sm:text-[30px] font-extrabold tracking-tight leading-[1.05]">
              History &amp; Details
            </h1>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button type="button" onClick={() => setReloadKey((k) => k + 1)} className={roundButton} aria-label="Refresh History" title="Refresh">
              <RefreshIcon className="w-3.5 h-3.5" />
            </button>
            <button type="button" onClick={close} className={roundButton} aria-label="Close History" title="Close">
              <CloseIcon className="w-3.5 h-3.5" />
            </button>
          </div>
        </header>

        {/* One scrolling column on phones, two independent columns on wide screens */}
        <div className="flex-1 min-h-0 overflow-y-auto lg:overflow-hidden lg:grid lg:grid-cols-2">
          <div className="px-4 sm:px-6 py-4 space-y-3 lg:min-h-0 lg:overflow-y-auto lg:border-r border-black/[0.06] dark:border-white/[0.06]">
            <section className="flex items-center gap-2 rounded-[22px] bg-[#E3DFD4] dark:bg-[#151A24] p-2">
              {/* With several cats, an invisible native select covers this area to give each device its own picker */}
              <div
                className={`relative flex-1 min-w-0 flex items-center gap-3 rounded-[16px] p-1.5 ${
                  multiCat
                    ? "hover:bg-white/40 dark:hover:bg-white/[0.06] focus-within:ring-2 focus-within:ring-neutral-900 dark:focus-within:ring-white transition-colors"
                    : ""
                }`}
              >
                <div className="w-12 h-12 rounded-full bg-white/70 dark:bg-white/10 flex items-center justify-center shrink-0">
                  <CatIcon className="w-7 h-7 fill-current" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[18px] font-extrabold tracking-tight truncate">{viewTitle}</p>
                  <p className="text-[12px] text-neutral-600 dark:text-neutral-400 truncate">{viewSubtitle}</p>
                  <p className="text-[11px] text-neutral-600 dark:text-neutral-400 truncate">{catProfile?.stationName}</p>
                </div>
                {multiCat && (
                  <>
                    <span className="flex items-center gap-1 pl-3 pr-2 py-1.5 rounded-full bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 text-[11px] font-bold shrink-0">
                      Switch
                      <ChevronDownIcon className="w-3.5 h-3.5" />
                    </span>
                    <select
                      aria-label="Choose whose visits to show"
                      value={viewValue}
                      onChange={(e) => handlePickView(e.target.value)}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer text-[16px] text-neutral-900 bg-white"
                    >
                      <optgroup label="Your Cats">
                        {cats.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.catName}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="Other Views">
                        <option value="all">All Cats</option>
                        <option value="unassigned">Unassigned Visits</option>
                      </optgroup>
                    </select>
                  </>
                )}
              </div>
              {showsOneCat && (
                <button type="button" onClick={openCatEditor} className={`${roundButton} shrink-0 mr-1`} aria-label="Edit Companion Profile" title="Edit Companion Profile">
                  <PencilIcon className="w-3.5 h-3.5" />
                </button>
              )}
            </section>

            <div
              role="group"
              aria-label="Time period"
              className="grid grid-cols-3 gap-1 p-1 rounded-full bg-black/[0.05] dark:bg-white/[0.06]"
            >
              {RANGES.map((r) => (
                <button
                  key={r.days}
                  type="button"
                  aria-pressed={days === r.days}
                  onClick={() => setDays(r.days)}
                  className={`py-2 rounded-full text-[12px] font-bold transition-all cursor-pointer ${
                    days === r.days
                      ? "bg-white text-neutral-900 dark:bg-white/20 dark:text-white shadow-sm"
                      : "text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>

              {loadState === "ready" && (
                <dl className="grid grid-cols-2 gap-1.5">
                  {summary.map((tile) => (
                    <div
                      key={tile.label}
                      className="px-3 py-2 rounded-[16px] bg-white dark:bg-white/[0.06] border border-black/[0.06] dark:border-white/[0.1]"
                    >
                      <dt className="text-[9.5px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                        {tile.label}
                      </dt>
                      <dd className="text-[15px] font-black font-mono">{tile.value}</dd>
                    </div>
                  ))}
                </dl>
              )}

              {/* A weight trend only makes sense for one cat */}
              {loadState === "ready" && showsOneCat && <WeightTrend visits={shownVisits} />}

          </div>

          <div className="flex flex-col lg:min-h-0">
            <div className="shrink-0 px-4 sm:px-6 pt-4 pb-2 space-y-2">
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
                    {loadState === "ready" &&
                      t.id !== "schedule" &&
                      ` (${t.id === "feedings" ? feedings.length : shownVisits.length})`}
                  </button>
                ))}
              </div>

            </div>

            <div className="px-4 sm:px-6 pb-4 space-y-3 lg:flex-1 lg:min-h-0 lg:overflow-y-auto">
              {/* Kept mounted so unsaved edits survive switching tabs */}
              <div className={tab === "schedule" ? "space-y-3" : "hidden"}>
                <RoutineEditor kind="feeding" />
                <RoutineEditor kind="water" />
                <p className="text-[10.5px] leading-relaxed text-neutral-500">
                  Schedules belong to the feeder and are shared by all cats. They are saved to your account and sent to
                  the feeder while the dashboard is connected.
                </p>
              </div>

              {tab !== "schedule" && loadState === "loading" && (
                <p role="status" className="py-8 text-center text-[12px] text-neutral-500">
                  Loading history...
                </p>
              )}

              {tab !== "schedule" && loadState === "error" && (
                <div role="alert" className="py-6 text-center space-y-2">
                  <p className="text-[12px] text-rose-600 dark:text-rose-400">Could not load history.</p>
                  <button type="button" onClick={() => setReloadKey((k) => k + 1)} className={pill(false)}>
                    Try again
                  </button>
                </div>
              )}

              {tab !== "schedule" && loadState === "ready" && count === 0 && (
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
                      <div
                        key={v.id}
                        className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-4 py-2.5 rounded-[18px] bg-[#D7E5C1] dark:bg-[#202E1B] text-[#243F14] dark:text-[#CBE5A8]"
                      >
                        <span className="text-[12.5px] font-bold font-mono">{formatTime(v.visit_start)}</span>
                        <span className="text-[11.5px] font-semibold">{formatKg(v.peak_weight_g / 1000)}</span>
                        <span className="text-[11px] opacity-80">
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

              {tab !== "schedule" && loadState === "ready" && (visits.length === ROW_LIMIT || feedings.length === ROW_LIMIT) && (
                <p className="text-[11px] text-neutral-500">Showing the latest {ROW_LIMIT} records only.</p>
              )}

              {tab === "feedings" && multiCat && (
                <p className="text-[10.5px] text-neutral-500">Feedings are shared by all cats on this feeder.</p>
              )}

              <p className="pt-2 border-t border-black/[0.06] dark:border-white/[0.08] text-[10.5px] leading-relaxed text-neutral-500">
                Visits and feedings are logged only while the dashboard is open and connected to the station.
              </p>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
