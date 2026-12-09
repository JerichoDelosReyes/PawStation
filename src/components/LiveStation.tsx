"use client";

import { useState, useEffect, useRef, memo } from "react";
import Image from "next/image";
import { motion, AnimatePresence } from "framer-motion";
import {
  ScaleIcon,
  WaterDropIcon,
  KibbleIcon,
  FeederIcon,
  PumpIcon,
  CatIcon,
  SignalIcon,
  TareIcon,
  PawIcon,
  CheckIcon,
  ClockIcon,
  ChipIcon,
  ArrowRightIcon,
  CloseIcon,
  RefreshIcon,
  PencilIcon,
  ChevronDownIcon,
} from "./Icons";
import CatSwitcher from "./CatSwitcher";
import { usePawStation, useScheduleTelemetry, type StationStatus } from "@/lib/station";
import { supabase } from "@/lib/supabase";
import { dbSync } from "@/lib/database-sync";
import { useAuth } from "@/lib/auth-context";
import CatTagSelect from "./CatTagSelect";
import CompanionStats from "./CompanionStats";
import { formatSchedule, parseSchedule } from "@/lib/schedule";
import { describeSave, useStationRoutine } from "@/lib/station-routine";
import { formatKg } from "@/lib/visit-stats";

const MOBILE_NAV_TABS = [
  { id: 0 as const, label: "Companion", icon: CatIcon },
  { id: 1 as const, label: "Feeder Status", icon: FeederIcon },
  { id: 2 as const, label: "Routine Log", icon: ClockIcon },
];

interface CatVisit {
  id: string;
  cat_id: string | null;
  visit_start: string;
  peak_weight_g: number;
  duration_seconds: number | null;
}

const VISIT_FETCH_LIMIT = 100;
const RECENT_VISITS_SHOWN = 8;

function formatClockTime(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function createVisitId() {
  return typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
}

interface LiveStationProps {
  catName?: string;
  catBreed?: string;
  onStatusChange?: (status: StationStatus) => void;
  onOpenDiagnostics?: () => void;
  onOpenEditProfile?: () => void;
  onOpenHistory?: () => void;
  onOpenAddCat?: () => void;
}

const isSupabaseConfigured = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY &&
    !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY.includes("dummy") &&
    !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY.includes("your-")
);

function LiveStation({
  catName = "Whiskers",
  catBreed = "Domestic Longhair",
  onStatusChange,
  onOpenDiagnostics,
  onOpenEditProfile,
  onOpenHistory,
  onOpenAddCat,
}: LiveStationProps) {
  const {
    telemetry,
    stationStatus,
    isStationOnline,
    statusMessage,
    stationError,
    sendCommand,
  } = usePawStation();

  const { user, cats } = useAuth();
  // With one cat, visits are tagged automatically. With more, the owner chooses.
  const soleCatId = cats.length === 1 ? cats[0].id : null;
  const soleCatIdRef = useRef<string | null>(null);
  soleCatIdRef.current = soleCatId;
  const scheduleData = useScheduleTelemetry();

  const [isCatMenuOpen, setIsCatMenuOpen] = useState(false);
  const catMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isCatMenuOpen) return;
    const handlePointer = (e: PointerEvent) => {
      if (!catMenuRef.current?.contains(e.target as Node)) setIsCatMenuOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsCatMenuOpen(false);
    };
    document.addEventListener("pointerdown", handlePointer);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("pointerdown", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  }, [isCatMenuOpen]);

  // Local visits state (starts empty for new accounts; populated from database or realtime telemetry)
  const [catVisits, setCatVisits] = useState<CatVisit[]>([]);

  const [lastAction, setLastAction] = useState<string | null>(null);
  const [commandCooldown, setCommandCooldown] = useState(false);
  const [selectedTab, setSelectedTab] = useState<"all" | "routine" | "visits">("all");
  const [mobileActiveCard, setMobileActiveCard] = useState<0 | 1 | 2>(1);
  const [visitLogged, setVisitLogged] = useState(false);

  // Routine schedule form state
  const [enabledRoutine, setEnabledRoutine] = useState(true);
  const [routineTimes, setRoutineTimes] = useState<string[]>(["08:00", "18:00"]);
  const { schedules, saveRoutine } = useStationRoutine();
  const savedFeeding = schedules.feeding;
  const hasUserEditedRoutine = useRef(false);
  const activeVisitRef = useRef<{ startedAt: number; peakWeight: number } | null>(null);
  const prevFeedRef = useRef<{ lastAuto: string; dispensing: boolean } | null>(null);
  const loggedFeedRef = useRef<string | null>(null);

  // Telemetry is only trustworthy while the station is reachable
  const live = isStationOnline && telemetry ? telemetry : null;

  useEffect(() => {
    onStatusChange?.(stationStatus);
  }, [stationStatus, onStatusChange]);

  // Follow the saved feeding schedule until the owner starts editing
  useEffect(() => {
    if (!savedFeeding || hasUserEditedRoutine.current) return;
    const { enabled, times } = parseSchedule(savedFeeding);
    setEnabledRoutine(enabled);
    setRoutineTimes(times.length > 0 ? times : ["08:00"]);
  }, [savedFeeding]);

  // Auto-record a visit when the cat leaves the platform, with its real peak weight and duration
  useEffect(() => {
    const active = activeVisitRef.current;

    if (live?.cat) {
      if (active) {
        active.peakWeight = Math.max(active.peakWeight, live.weight);
      } else {
        activeVisitRef.current = { startedAt: Date.now(), peakWeight: live.weight };
        // Snapshot telemetry log on arrival
        dbSync.logTelemetrySnapshot(live);
      }
      return;
    }

    if (!active) return;
    activeVisitRef.current = null;

    const newVisit: CatVisit = {
      id: createVisitId(),
      cat_id: soleCatIdRef.current,
      visit_start: new Date(active.startedAt).toISOString(),
      peak_weight_g: Math.max(0, active.peakWeight),
      // If the station dropped mid-visit, the departure time is unknown
      duration_seconds: live ? Math.min(3600, Math.round((Date.now() - active.startedAt) / 1000)) : null,
    };

    setCatVisits((prev) => [newVisit, ...prev].slice(0, VISIT_FETCH_LIMIT));

    // Record to Supabase with in-memory offline fallback
    dbSync.recordVisit({
      id: newVisit.id,
      userId: user?.id,
      catId: newVisit.cat_id,
      visitStart: newVisit.visit_start,
      peakWeightG: newVisit.peak_weight_g,
      durationSeconds: newVisit.duration_seconds,
    });
  }, [live, user?.id]);

  // Log feedings the station runs from its own schedule
  useEffect(() => {
    if (!live) {
      prevFeedRef.current = null;
      return;
    }
    const prev = prevFeedRef.current;
    prevFeedRef.current = { lastAuto: live.lastAuto, dispensing: live.dispensing };
    // The first frame only sets the baseline, so a reload does not log an old feeding again
    if (!prev || live.lastAuto === "--") return;

    // With a single daily time, lastAuto never changes, so also watch the dispenser start
    const repeatedSlot = !prev.dispensing && live.dispensing && live.clock.startsWith(live.lastAuto);
    if (prev.lastAuto === live.lastAuto && !repeatedSlot) return;

    const feedKey = `${new Date().toDateString()} ${live.lastAuto}`;
    if (loggedFeedRef.current === feedKey) return;
    loggedFeedRef.current = feedKey;
    dbSync.recordScheduledFeed();
  }, [live]);

  // Periodic scale telemetry logging directly into Supabase (every 30s)
  useEffect(() => {
    if (!telemetry || !isStationOnline) return;

    const interval = setInterval(() => {
      if (telemetry) {
        dbSync.logTelemetrySnapshot(telemetry);
      }
    }, 30000);

    return () => clearInterval(interval);
  }, [telemetry, isStationOnline]);

  // Initial fetch from Supabase
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let mounted = true;

    let query = supabase
      .from("cat_visits")
      .select("*")
      .order("visit_start", { ascending: false })
      .limit(VISIT_FETCH_LIMIT);

    if (user?.id) {
      query = query.eq("user_id", user.id);
    }

    query.then(({ data, error }) => {
      if (!error && mounted) {
        if (data && data.length > 0) {
          setCatVisits(
            data.map((row: any) => ({
              id: row.id,
              cat_id: row.cat_id ?? null,
              visit_start: row.visit_start,
              peak_weight_g: Number(row.peak_weight_g),
              duration_seconds: row.duration_seconds ?? null,
            }))
          );
        } else {
          setCatVisits([]);
        }
      }
    });

    const channel = supabase
      .channel("public:cat_visits_realtime")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "cat_visits" },
        (payload) => {
          if (!mounted) return;
          const newRow = payload.new as any;
          if (user?.id && newRow.user_id && newRow.user_id !== user.id) return;
          setCatVisits((prev) => [
            {
              id: newRow.id,
              cat_id: newRow.cat_id ?? null,
              visit_start: newRow.visit_start,
              peak_weight_g: Number(newRow.peak_weight_g),
              duration_seconds: newRow.duration_seconds ?? null,
            },
            ...prev.filter((v) => v.id !== newRow.id),
          ].slice(0, VISIT_FETCH_LIMIT));
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "cat_visits" },
        (payload) => {
          if (!mounted) return;
          const row = payload.new as any;
          setCatVisits((prev) => prev.map((v) => (v.id === row.id ? { ...v, cat_id: row.cat_id ?? null } : v)));
        }
      )
      .subscribe();

    return () => {
      mounted = false;
      supabase.removeChannel(channel);
    };
  }, [user?.id]);

  // Tags saved on the history page apply here too
  useEffect(
    () =>
      dbSync.onVisitTagged((visitId, catId) =>
        setCatVisits((prev) => prev.map((v) => (v.id === visitId ? { ...v, cat_id: catId } : v)))
      ),
    []
  );

  const handleTagVisit = async (visit: CatVisit, catId: string | null) => {
    const setTag = (value: string | null) =>
      setCatVisits((prev) => prev.map((v) => (v.id === visit.id ? { ...v, cat_id: value } : v)));
    setTag(catId);
    if (!(await dbSync.assignVisitCat(visit.id, catId))) {
      setTag(visit.cat_id);
      setLastAction("Could Not Save Cat Tag");
      setTimeout(() => setLastAction(null), 3000);
    }
  };

  const handleCommand = (cmd: "dispense" | "pump" | "tare", label: string) => {
    if (commandCooldown || !isStationOnline) return;
    setCommandCooldown(true);
    setLastAction(label);
    sendCommand(cmd);

    // Audit command and log feeding events to Supabase
    if (user) {
      dbSync.logCommandAudit(cmd, user.id);
    }

    setTimeout(() => {
      setCommandCooldown(false);
    }, 1200);
    setTimeout(() => {
      setLastAction(null);
    }, 3500);
  };

  const canRecordVisit = Boolean(live?.scaleOk);

  const handleLogVisit = () => {
    if (!live?.scaleOk) return;
    setVisitLogged(true);
    setLastAction("Visit Entry Recorded");
    const manualVisit: CatVisit = {
      id: createVisitId(),
      cat_id: soleCatId,
      visit_start: new Date().toISOString(),
      peak_weight_g: Math.max(0, live.weight),
      duration_seconds: null,
    };
    setCatVisits((prev) => [manualVisit, ...prev].slice(0, VISIT_FETCH_LIMIT));

    // Persist directly to Supabase with offline queue fallback
    dbSync.recordVisit({
      id: manualVisit.id,
      userId: user?.id,
      catId: manualVisit.cat_id,
      visitStart: manualVisit.visit_start,
      peakWeightG: manualVisit.peak_weight_g,
      durationSeconds: manualVisit.duration_seconds,
    });

    setTimeout(() => setVisitLogged(false), 2000);
    setTimeout(() => setLastAction(null), 3000);
  };

  const handleSaveRoutine = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = formatSchedule(enabledRoutine, routineTimes);
    const result = await saveRoutine("feeding", payload);
    // Once saved, the form follows later changes made elsewhere
    if (result.savedToDatabase) hasUserEditedRoutine.current = false;
    setLastAction(describeSave(result));
    setTimeout(() => setLastAction(null), 3500);
  };

  const formatTimeAgo = (isoString: string) => {
    try {
      const diff = Math.floor((Date.now() - new Date(isoString).getTime()) / 1000);
      if (diff < 60) return "Just now";
      if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
      if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
      return `${Math.floor(diff / 86400)}d ago`;
    } catch {
      return "Recent";
    }
  };

  const isWaterLow = live?.waterLow ?? false;
  const isCatPresent = live?.cat ?? false;
  const isDispensing = live?.dispensing ?? false;
  const isPumpRunning = live ? live.pump !== "OFF" : false;

  const todayKey = new Date().toDateString();
  const todayCount = catVisits.filter((v) => new Date(v.visit_start).toDateString() === todayKey).length;
  const todayLabel = todayCount >= VISIT_FETCH_LIMIT ? `${VISIT_FETCH_LIMIT}+` : String(todayCount);

  // Next feeding according to the schedule saved on the station, not unsaved form edits
  const nextFeed = (() => {
    if (!live?.timeOk || !scheduleData?.sched) return null;
    const { enabled, times } = parseSchedule(scheduleData.sched);
    if (!enabled || times.length === 0) return null;
    const sorted = [...times].sort();
    const now = scheduleData.clock.slice(0, 5);
    return sorted.find((t) => t > now) ?? sorted[0];
  })();

  return (
    <div className="w-full h-full flex-1 min-h-0 flex flex-col justify-between select-none overflow-hidden relative">
      {/* ── Action Feedback Toast ── */}
      <AnimatePresence>
        {lastAction && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="w-full max-w-md mx-auto px-5 py-2 rounded-full bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 text-[12px] font-semibold flex items-center justify-center gap-2 shadow-xl shrink-0 z-30 mb-2"
          >
            <CheckIcon className="w-3.5 h-3.5 text-emerald-400 dark:text-emerald-600" />
            <span>{lastAction}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ─────────────────────────────────────────────────────────────
          RESPONSIVE CARD DECK: EXACT 1-PAGE ZERO-SCROLL WORKSTATION
      ───────────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 lg:gap-5 xl:gap-6 items-stretch max-w-[1540px] mx-auto w-full h-full flex-1 min-h-0 overflow-hidden">
        {/* ═══════════════════════════════════════════════════════════
            CARD 1: COMPANION STATUS & PLATFORM SCALE
        ═══════════════════════════════════════════════════════════ */}
        <div
          className={`${
            mobileActiveCard === 0 ? "flex" : "hidden lg:flex"
          } flex-col justify-between rounded-[28px] lg:rounded-[32px] bg-[#FAF7F0] dark:bg-[#161B26] border border-black/[0.06] dark:border-white/[0.08] shadow-[0_4px_24px_rgb(0,0,0,0.03)] p-4 sm:p-5 xl:p-6 h-full min-h-0 overflow-y-auto relative transition-all`}
        >
          {/* Top Pill Header & Edit Shortcut */}
          <div className="flex items-center justify-between gap-2 relative z-10 shrink-0">
            <span className="text-[10px] font-bold uppercase tracking-widest text-neutral-500 dark:text-neutral-400">
              Platform Scale
            </span>

            {onOpenEditProfile && (
              <button
                type="button"
                onClick={onOpenEditProfile}
                className="w-8 h-8 rounded-full bg-white dark:bg-white/10 hover:bg-neutral-100 dark:hover:bg-white/15 text-neutral-800 dark:text-white flex items-center justify-center shadow-sm border border-black/[0.05] dark:border-white/10 transition-all active:scale-95 cursor-pointer"
                title="Edit Companion Profile"
                aria-label="Edit Companion Profile"
              >
                <PencilIcon className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Big Headline */}
          <div className="mt-2 mb-1 relative z-10 shrink-0">
            <h2 className="text-[26px] sm:text-[30px] xl:text-[36px] font-extrabold tracking-tight text-neutral-900 dark:text-white leading-[1.05]">
              Companion
              <br />
              Status
            </h2>
          </div>

          {/* ── Feline Avatar & Real-Time Scale Biometrics ── */}
          <div className="relative my-auto py-1 flex flex-col items-center justify-center min-h-0">
            {/* Ambient Presence Ring */}
            <div
              className={`absolute w-44 h-44 rounded-full blur-2xl transition-colors duration-500 pointer-events-none ${
                isCatPresent
                  ? "bg-emerald-400/25 dark:bg-emerald-500/20"
                  : "bg-amber-400/15 dark:bg-amber-500/10"
              }`}
            />

            {/* Cat Avatar Container */}
            <div className="relative z-10 w-24 h-24 xl:w-32 xl:h-32 [@media(max-height:900px)]:hidden rounded-full bg-gradient-to-tr from-[#D1C7BD] to-[#F5EFE6] dark:from-[#242C3C] dark:to-[#171D27] p-2 shadow-xl flex flex-col items-center justify-center border-4 border-white/60 dark:border-white/10">
              <div className="w-full h-full rounded-full bg-[#DFD7CE] dark:bg-[#1E2533] flex flex-col items-center justify-center relative overflow-hidden">
                <CatIcon className="w-12 h-12 xl:w-16 xl:h-16 text-neutral-800 dark:text-neutral-200 fill-current" />
              </div>
            </div>

            {/* Cat Identity Pill: also switches between cats */}
            <div ref={catMenuRef} className="relative z-30 mt-3 max-w-full shrink-0">
              <button
                type="button"
                onClick={() => setIsCatMenuOpen((open) => !open)}
                aria-expanded={isCatMenuOpen}
                aria-label={`${catName}, ${catBreed}. Switch cat`}
                title="Switch Cat"
                className="max-w-full pl-4 sm:pl-5 pr-3 py-1.5 sm:py-2 rounded-full bg-white/80 dark:bg-white/10 hover:bg-white dark:hover:bg-white/15 backdrop-blur-md border border-black/[0.05] dark:border-white/10 flex items-center gap-1.5 shadow-sm active:scale-95 transition-all cursor-pointer"
              >
                <span className="text-[13.5px] sm:text-[15px] font-bold text-neutral-900 dark:text-white truncate">
                  {catName}
                </span>
                <span className="text-[12px] sm:text-[13px] text-neutral-500 dark:text-neutral-400 truncate">
                  · {catBreed}
                </span>
                <ChevronDownIcon
                  className={`w-3.5 h-3.5 shrink-0 text-neutral-500 dark:text-neutral-400 transition-transform ${
                    isCatMenuOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              {isCatMenuOpen && (
                <div
                  onClick={(e) => {
                    // Picking a cat or "Add Cat" closes the menu
                    if ((e.target as HTMLElement).closest("button")) setIsCatMenuOpen(false);
                  }}
                  className="absolute left-1/2 -translate-x-1/2 top-full mt-2 w-60 rounded-2xl bg-white dark:bg-[#161B26] text-neutral-900 dark:text-white border border-black/10 dark:border-white/10 shadow-2xl p-3 [&>div]:mb-0"
                >
                  <CatSwitcher onAddCat={() => onOpenAddCat?.()} />
                </div>
              )}
            </div>

            {/* Live Presence Pill */}
            <div className="mt-2.5 shrink-0">
              {isCatPresent ? (
                <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30 text-[11.5px] sm:text-[12px] font-bold">
                  <span className="relative flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                  </span>
                  <span>On Scale Platform</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-3.5 py-1 rounded-full bg-black/[0.05] dark:bg-white/[0.06] text-neutral-600 dark:text-neutral-400 text-[11.5px] sm:text-[12px] font-medium">
                  <span>{live ? "Platform Clear" : "No Data"}</span>
                </span>
              )}
            </div>

            {/* Big Scale Weight (Cat on Platform) */}
            <div className="mt-2.5 text-center shrink-0">
              <span className="text-[40px] xl:text-[48px] font-black tracking-tight leading-none text-neutral-900 dark:text-white font-mono tabular-nums">
                {live ? (live.weight / 1000).toFixed(2) : "--"}
                <span className="text-[20px] sm:text-[24px] ml-1.5 font-bold">kg</span>
              </span>
            </div>
          </div>

          {/* ── Stats for the selected cat ── */}
          <CompanionStats recentVisits={catVisits} />

          {/* ── Action Controls (Tare & Record Visit) ── */}
          <div className="flex items-center justify-center gap-3 mt-2 pt-2 border-t border-black/[0.06] dark:border-white/[0.06] shrink-0">
            {/* Record Visit Entry (Paw Icon) */}
            <button
              type="button"
              onClick={handleLogVisit}
              disabled={!canRecordVisit}
              className={`disabled:opacity-40 disabled:cursor-not-allowed h-11 sm:h-12 px-4 rounded-full bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 flex items-center justify-center gap-1.5 shadow-md active:scale-95 transition-all cursor-pointer ${
                visitLogged ? "ring-4 ring-neutral-400/40" : ""
              }`}
              title={canRecordVisit ? "Record Scale Visit Log" : "Needs a connected scale"}
              aria-label="Record Scale Visit Log"
            >
              <PawIcon className="w-4 h-4 fill-current" />
              <span className="text-[12px] font-bold">Record Visit</span>
            </button>

            {/* Zero Tare Dark Circle */}
            <button
              type="button"
              onClick={() => handleCommand("tare", "Scale Zeroed (Tare)")}
              disabled={!isStationOnline || commandCooldown}
              className="w-11 h-11 sm:w-12 sm:h-12 rounded-full border border-neutral-400/30 dark:border-white/20 bg-white/70 dark:bg-white/10 hover:bg-white dark:hover:bg-white/20 text-neutral-900 dark:text-white flex items-center justify-center shadow-sm active:scale-95 transition-all disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              title="Zero Scale (Tare)"
              aria-label="Zero Scale (Tare)"
            >
              <TareIcon className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* ═══════════════════════════════════════════════════════════
            CARD 2: FEEDER STATUS (Hardware Sculpture & Pods)
        ═══════════════════════════════════════════════════════════ */}
        <div
          className={`${
            mobileActiveCard === 1 ? "flex" : "hidden lg:flex"
          } flex-col justify-between rounded-[28px] lg:rounded-[32px] bg-[#FAF7F0] dark:bg-[#161B26] border border-black/[0.06] dark:border-white/[0.08] shadow-[0_4px_24px_rgb(0,0,0,0.03)] p-4 sm:p-5 xl:p-6 h-full min-h-0 overflow-hidden transition-all`}
        >
          {/* Top Pill Header */}
          <div className="flex items-center justify-between gap-2 shrink-0">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 shadow-sm">
              <div className="w-4 h-4 rounded-full bg-amber-400/20 text-amber-300 flex items-center justify-center">
                <PawIcon className="w-2.5 h-2.5 fill-current" />
              </div>
              <span className="text-[11px] font-bold tracking-tight">
                {stationStatus === "online"
                  ? "PawStation Online"
                  : stationStatus === "connecting"
                  ? "Connecting..."
                  : "Station Offline"}
              </span>
            </div>

            {onOpenDiagnostics && (
              <button
                type="button"
                onClick={onOpenDiagnostics}
                className="w-8 h-8 rounded-full bg-white dark:bg-white/10 hover:bg-neutral-100 dark:hover:bg-white/15 text-neutral-800 dark:text-white flex items-center justify-center shadow-sm border border-black/[0.05] dark:border-white/10 transition-all active:scale-95 cursor-pointer"
                title="Hardware Diagnostics & Pinout"
                aria-label="Hardware Diagnostics & Pinout"
              >
                <ChipIcon className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Big Display Title */}
          <div className="mt-2 mb-1 shrink-0">
            <h2 className="text-[26px] sm:text-[30px] xl:text-[36px] font-extrabold tracking-tight text-neutral-900 dark:text-white leading-[1.05]">
              Feeder
              <br />
              Status
            </h2>
          </div>

          {/* ── Central PawStation 3D Hardware Sculpture ── */}
          <div className="relative flex-1 flex flex-col items-center justify-center min-h-0 pt-2 pb-5 sm:pb-6 xl:pb-7">
            {/* Real PawStation Hardware 3D Sculpture */}
            <div className="relative z-10 w-full max-w-[360px] sm:max-w-[430px] xl:max-w-[490px] 2xl:max-w-[530px] h-[190px] sm:h-[230px] xl:h-[270px] 2xl:h-[295px] flex items-center justify-center transform-gpu scale-105 sm:scale-110 xl:scale-115 -translate-y-1 sm:-translate-y-2">
              <div className="relative w-full h-full flex items-center justify-center">
                <Image
                  src="/hero-figure-light-transparent.webp"
                  alt="PawStation Physical Hardware Sculpture"
                  width={600}
                  height={350}
                  priority
                  className="w-full h-full object-contain pointer-events-none select-none dark:hidden drop-shadow-sm"
                />
                <Image
                  src="/hero-figure-dark-transparent.webp"
                  alt="PawStation Physical Hardware Sculpture"
                  width={600}
                  height={350}
                  priority
                  className="w-full h-full object-contain pointer-events-none select-none hidden dark:block drop-shadow-sm"
                />
              </div>
            </div>
          </div>

          {/* ── Bottom Section: Hardware Pods + Manual Controls ── */}
          <div className="shrink-0 space-y-2 sm:space-y-2.5">
            {/* Hardware Pods: Left = Water Moisture Probe, Right = Food Chute Servo */}
            <div className="w-full grid grid-cols-2 gap-2.5 sm:gap-3">
              {/* Left Pod: Moisture Sensor Reservoir Status */}
              <div className="rounded-[20px] sm:rounded-[24px] bg-[#B9CEC8] dark:bg-[#1E302C] p-3 text-[#163831] dark:text-[#A7D4CB] flex flex-col justify-between transition-colors shadow-sm">
                <div className="flex items-center justify-between">
                  <div className="w-6 h-6 rounded-full bg-white/40 dark:bg-white/10 flex items-center justify-center">
                    <WaterDropIcon className="w-3.5 h-3.5 fill-current" />
                  </div>
                  <span className="text-[9.5px] font-bold uppercase tracking-wider opacity-75">
                    Reservoir
                  </span>
                </div>
                <div className="mt-2">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        !live ? "bg-neutral-400" : isWaterLow ? "bg-rose-500 animate-pulse" : "bg-emerald-600"
                      }`}
                    />
                    <span className="text-[14px] sm:text-[16px] font-black leading-tight tracking-tight">
                      {!live ? "No Data" : isWaterLow ? "Water Low" : "Water OK"}
                    </span>
                  </div>
                  <span className="text-[10px] font-semibold opacity-85 block mt-0.5 leading-snug">
                    LM393 Probe
                  </span>
                </div>
              </div>

              {/* Right Pod: Dry Food Dispenser Chute */}
              <div className="rounded-[20px] sm:rounded-[24px] bg-[#F8E39D] dark:bg-[#382F16] p-3 text-[#473409] dark:text-[#F8E09D] flex flex-col justify-between transition-colors shadow-sm">
                <div className="flex items-center justify-between">
                  <div className="w-6 h-6 rounded-full bg-white/40 dark:bg-white/10 flex items-center justify-center">
                    <KibbleIcon className="w-3.5 h-3.5 fill-current" />
                  </div>
                  <span className="text-[9.5px] font-bold uppercase tracking-wider opacity-75">
                    Dispenser
                  </span>
                </div>
                <div className="mt-2">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        !live ? "bg-neutral-400" : isDispensing ? "bg-amber-600 animate-pulse" : "bg-emerald-600"
                      }`}
                    />
                    <span className="text-[14px] sm:text-[16px] font-black leading-tight tracking-tight">
                      {!live ? "No Data" : isDispensing ? "Dispensing" : "Ready"}
                    </span>
                  </div>
                  <span className="text-[10px] font-semibold opacity-85 block mt-0.5 leading-snug">
                    SG90 Servo
                  </span>
                </div>
              </div>
            </div>

            {/* ── Manual Actuation Black Pill Controls ── */}
            <div className="space-y-1.5">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleCommand("dispense", "Dispensing Food")}
                  disabled={!isStationOnline || isDispensing || commandCooldown}
                  className="py-2.5 sm:py-3 px-3 rounded-full bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 hover:opacity-95 text-[11.5px] sm:text-[12px] font-bold tracking-tight shadow-md flex items-center justify-center gap-1.5 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                >
                  <KibbleIcon className="w-3.5 h-3.5 fill-current" />
                  <span>{isDispensing ? "Dispensing..." : "Dispense Food"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleCommand("pump", isWaterLow ? "Fountain Test (3s - Low Level)" : "Running Fountain (3s)")}
                  disabled={!live || isPumpRunning || commandCooldown}
                  className="py-2.5 sm:py-3 px-3 rounded-full bg-[#A8C4BD] text-[#163831] dark:bg-[#2A3E39] dark:text-[#B2E0D6] hover:opacity-95 text-[11.5px] sm:text-[12px] font-bold tracking-tight shadow-md flex items-center justify-center gap-1.5 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                >
                  <PumpIcon className="w-3.5 h-3.5" />
                  <span>{isPumpRunning ? "Pump Running" : "Run Fountain"}</span>
                </button>
              </div>

              {/* Bottom Shelf: Next & Last Scheduled Feeding */}
              <div className="pt-2 border-t border-black/[0.06] dark:border-white/[0.06] flex items-center justify-between gap-2 text-[10.5px] text-neutral-600 dark:text-neutral-400">
                <span className="font-semibold uppercase tracking-wider text-[9.5px]">
                  Next Feed
                </span>
                <span className="font-mono">
                  {nextFeed ? formatClockTime(nextFeed) : "--"}
                  {live && live.lastAuto !== "--" ? ` · Last ${formatClockTime(live.lastAuto)}` : ""}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* ═══════════════════════════════════════════════════════════
            CARD 3: ROUTINE AUTOMATION & VISIT COLLECTION
        ═══════════════════════════════════════════════════════════ */}
        <div
          className={`${
            mobileActiveCard === 2 ? "flex" : "hidden lg:flex"
          } flex-col justify-between rounded-[28px] lg:rounded-[32px] bg-[#FAF7F0] dark:bg-[#161B26] border border-black/[0.06] dark:border-white/[0.08] shadow-[0_4px_24px_rgb(0,0,0,0.03)] p-4 sm:p-5 xl:p-6 h-full min-h-0 overflow-hidden transition-all`}
        >
          {/* Top Header & Diagnostics Action */}
          <div className="shrink-0">
            <div className="flex items-center justify-between gap-2 min-h-8">
              <span className="text-[10px] font-bold uppercase tracking-widest text-neutral-500 dark:text-neutral-400">
                Automation &amp; Records
              </span>

            </div>

            {/* Big Headline */}
            <div className="mt-2 mb-2">
              <h2 className="text-[26px] sm:text-[30px] xl:text-[36px] font-extrabold tracking-tight text-neutral-900 dark:text-white leading-[1.05]">
                Routine &amp;
                <br />
                History
              </h2>
            </div>

            {/* Filter Pill Tabs (All / Routine / Visits) */}
            <div className="flex items-center gap-1.5 mb-2">
              <button
                type="button"
                onClick={() => setSelectedTab("all")}
                className={`py-1 px-3 rounded-full text-[11px] font-bold transition-all ${
                  selectedTab === "all"
                    ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 shadow-sm"
                    : "border border-neutral-300 dark:border-white/20 text-neutral-700 dark:text-neutral-300 hover:bg-black/5 dark:hover:bg-white/5"
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setSelectedTab("routine")}
                className={`py-1 px-3 rounded-full text-[11px] font-bold transition-all ${
                  selectedTab === "routine"
                    ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 shadow-sm"
                    : "border border-neutral-300 dark:border-white/20 text-neutral-700 dark:text-neutral-300 hover:bg-black/5 dark:hover:bg-white/5"
                }`}
              >
                Auto Routine
              </button>
              <button
                type="button"
                onClick={() => setSelectedTab("visits")}
                className={`py-1 px-3 rounded-full text-[11px] font-bold transition-all ${
                  selectedTab === "visits"
                    ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 shadow-sm"
                    : "border border-neutral-300 dark:border-white/20 text-neutral-700 dark:text-neutral-300 hover:bg-black/5 dark:hover:bg-white/5"
                }`}
              >
                Visits
              </button>
            </div>
          </div>

          {/* ── Tab Content: Routine Automation or Recent Visits ── */}
          <div
            className={`flex-1 flex flex-col ${
              selectedTab === "all" ? "justify-between" : "justify-start"
            } overflow-hidden min-h-0`}
          >
            {selectedTab === "routine" || selectedTab === "all" ? (
              <form onSubmit={handleSaveRoutine} className="space-y-2.5">
                {/* Station Clock HUD */}
                <div className="flex items-center justify-between p-2.5 rounded-[18px] bg-[#E3DFD4] dark:bg-[#151A24] border border-black/[0.04] dark:border-white/[0.06]">
                  <div className="flex items-center gap-1.5">
                    <ClockIcon className="w-3.5 h-3.5 text-neutral-600 dark:text-neutral-300" />
                    <span className="text-[11.5px] font-semibold text-neutral-700 dark:text-neutral-300">
                      Station Clock
                    </span>
                  </div>
                  <span className="text-[12px] font-bold font-mono text-neutral-900 dark:text-white">
                    {scheduleData?.clock || "--:--"}
                  </span>
                </div>

                {/* Automatic Dispense Switch */}
                <div className="flex items-center justify-between p-2.5 rounded-[18px] bg-[#E3DFD4] dark:bg-[#151A24] border border-black/[0.04] dark:border-white/[0.06]">
                  <div>
                    <span className="text-[12px] font-bold text-neutral-900 dark:text-white block">
                      Automatic Feeder
                    </span>
                    <span className="text-[10px] text-neutral-500 dark:text-neutral-400">
                      {!live ? "Unknown, station offline" : enabledRoutine ? "Active on station" : "Disabled"}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      if (!isStationOnline) return;
                      hasUserEditedRoutine.current = true;
                      setEnabledRoutine(!enabledRoutine);
                    }}
                    disabled={!isStationOnline}
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out disabled:opacity-40 ${
                      live && enabledRoutine ? "bg-neutral-900 dark:bg-white" : "bg-neutral-300 dark:bg-white/20"
                    }`}
                    role="switch"
                    aria-checked={enabledRoutine}
                  >
                    <span
                      className={`pointer-events-none inline-block h-4 w-4 transform rounded-full ${
                        enabledRoutine ? "bg-white dark:bg-neutral-900 translate-x-4" : "bg-white translate-x-0"
                      } shadow ring-0 transition duration-200 ease-in-out`}
                    />
                  </button>
                </div>

                {/* Dispense Times Pill List */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                      Feeding Times
                    </span>
                    <span className="text-[9.5px] font-mono text-neutral-500">
                      {routineTimes.length} of 6
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    {routineTimes.map((t, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between px-2.5 py-1 rounded-xl bg-white dark:bg-[#151A24] border border-black/[0.05] dark:border-white/10"
                      >
                        <input
                          type="time"
                          value={t}
                          disabled={!isStationOnline}
                          onChange={(e) => {
                            hasUserEditedRoutine.current = true;
                            const next = [...routineTimes];
                            next[idx] = e.target.value;
                            setRoutineTimes(next);
                          }}
                          className="font-mono font-bold text-[12px] bg-transparent text-neutral-900 dark:text-white focus:outline-none w-18"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (routineTimes.length <= 1) return;
                            hasUserEditedRoutine.current = true;
                            setRoutineTimes(routineTimes.filter((_, i) => i !== idx));
                          }}
                          disabled={!isStationOnline || routineTimes.length <= 1}
                          className="text-neutral-400 hover:text-rose-500 transition-colors p-0.5"
                        >
                          <CloseIcon className="w-3 h-3" />
                        </button>
                      </div>
                    ))}

                    {routineTimes.length < 6 && (
                      <button
                        type="button"
                        onClick={() => {
                          if (!isStationOnline) return;
                          hasUserEditedRoutine.current = true;
                          setRoutineTimes([...routineTimes, "12:00"]);
                        }}
                        disabled={!isStationOnline}
                        className="py-1 px-2 rounded-xl border border-dashed border-neutral-400/60 dark:border-white/20 text-neutral-700 dark:text-neutral-300 text-[11px] font-bold hover:bg-black/5 dark:hover:bg-white/5 transition-all text-center"
                      >
                        + Add Time
                      </button>
                    )}
                  </div>
                </div>

                {/* Save Schedule Black Pill */}
                <button
                  type="submit"
                  disabled={!isStationOnline}
                  className="w-full py-2.5 px-4 rounded-full bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 text-[12px] font-bold shadow-md hover:opacity-90 active:scale-95 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Save Routine
                </button>
              </form>
            ) : null}

            {/* Visit Collection Feed (Scale Platform Visits) */}
            {(selectedTab === "visits" || selectedTab === "all") && (
              <div
                className={`space-y-1.5 flex-1 min-h-0 flex flex-col ${
                  selectedTab === "all" ? "mt-2 justify-end" : "justify-start"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                    Platform Visits (Scale Log)
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="text-[9.5px] font-mono text-neutral-400">{todayLabel} today</span>
                    {onOpenHistory && (
                      <button
                        type="button"
                        onClick={onOpenHistory}
                        className="text-[10.5px] font-bold text-neutral-900 dark:text-white underline underline-offset-2 cursor-pointer"
                      >
                        View all
                      </button>
                    )}
                  </span>
                </div>

                <div
                  className={`space-y-1.5 overflow-y-auto pr-1 ${
                    selectedTab === "visits"
                      ? "flex-1 min-h-0"
                      : "max-h-[140px] sm:max-h-[160px] xl:max-h-[190px]"
                  }`}
                >
                  {catVisits.length === 0 ? (
                    <div className="py-5 px-3 rounded-[18px] bg-black/[0.02] dark:bg-white/[0.02] border border-dashed border-black/10 dark:border-white/10 flex flex-col items-center justify-center text-center gap-1 my-auto">
                      <ScaleIcon className="w-4 h-4 text-neutral-400 dark:text-neutral-500" />
                      <span className="text-[11.5px] font-semibold text-neutral-700 dark:text-neutral-300">
                        No Platform Visits Yet
                      </span>
                      <span className="text-[10px] text-neutral-400 dark:text-neutral-500 max-w-[220px]">
                        Visits will log automatically when {cats.length > 1 ? "a cat" : catName} steps on the scale.
                      </span>
                    </div>
                  ) : (
                    catVisits.slice(0, RECENT_VISITS_SHOWN).map((v, idx) => {
                      const visitCat = cats.find((c) => c.id === v.cat_id);
                      const visitName = visitCat?.catName ?? (cats.length > 0 ? "Unassigned" : catName);
                      return (
                        <div
                          key={v.id || idx}
                          className="w-full p-2.5 rounded-[18px] bg-[#D7E5C1] dark:bg-[#202E1B] text-[#243F14] dark:text-[#CBE5A8] flex items-center justify-between gap-2 shadow-sm"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <div className="w-7 h-7 rounded-full bg-white/40 dark:bg-white/10 flex items-center justify-center font-bold shrink-0">
                              <CatIcon className="w-3.5 h-3.5 fill-current" />
                            </div>
                            <div className="min-w-0">
                              <span className="text-[12px] font-bold block truncate">{visitName} on Scale</span>
                              <span className="text-[10px] opacity-80 block font-mono">
                                {formatTimeAgo(v.visit_start)} · {formatKg(v.peak_weight_g / 1000)}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {cats.length > 1 && (
                              <CatTagSelect
                                cats={cats}
                                value={v.cat_id}
                                onChange={(catId) => handleTagVisit(v, catId)}
                                label={`Cat for visit ${formatTimeAgo(v.visit_start)}`}
                              />
                            )}
                            <button
                              type="button"
                              onClick={onOpenHistory}
                              aria-label={`Open history, visit ${formatTimeAgo(v.visit_start)}`}
                              className="w-7 h-7 rounded-full bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 flex items-center justify-center shadow-sm cursor-pointer"
                            >
                              <ArrowRightIcon className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────
          MOBILE IPHONE LIQUID GLASS NAVIGATION BAR (< lg ONLY)
      ───────────────────────────────────────────────────────────── */}
      <nav
        role="tablist"
        aria-label="Workstation view navigation"
        className="lg:hidden shrink-0 pt-2.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] w-full max-w-sm sm:max-w-md mx-auto z-30 select-none"
      >
        <div className="relative p-2 sm:p-2.5 rounded-full bg-white/70 dark:bg-[#151924]/70 backdrop-blur-2xl backdrop-saturate-[180%] border border-white/60 dark:border-white/[0.12] shadow-[0_10px_35px_rgba(0,0,0,0.08),0_2px_8px_rgba(0,0,0,0.04),inset_0_1px_1px_rgba(255,255,255,0.9),inset_0_-1px_1px_rgba(0,0,0,0.04)] dark:shadow-[0_12px_40px_rgba(0,0,0,0.55),0_2px_8px_rgba(0,0,0,0.3),inset_0_1px_1px_rgba(255,255,255,0.18),inset_0_-1px_1px_rgba(0,0,0,0.4)] flex items-center justify-between gap-1 sm:gap-1.5 overflow-hidden">
          {/* Authentic iOS Liquid Glass Specular Top Highlight */}
          <div className="pointer-events-none absolute inset-x-6 top-0 h-[1px] bg-gradient-to-r from-transparent via-white/80 dark:via-white/30 to-transparent" />

          {MOBILE_NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = mobileActiveCard === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setMobileActiveCard(tab.id)}
                className={`relative flex-1 flex items-center justify-center gap-1.5 sm:gap-2 min-h-[46px] sm:min-h-[50px] py-2.5 sm:py-3 px-2 sm:px-3 rounded-full text-[12px] sm:text-[13px] font-bold tracking-tight transition-transform active:scale-[0.96] cursor-pointer focus:outline-none ${
                  isActive
                    ? "text-white dark:text-neutral-900"
                    : "text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
                }`}
              >
                {isActive && (
                  <motion.div
                    layoutId="mobileLiquidGlassActiveTab"
                    transition={{
                      type: "spring",
                      stiffness: 450,
                      damping: 35,
                    }}
                    className="absolute inset-0 rounded-full bg-neutral-900 dark:bg-white shadow-[0_4px_14px_rgba(0,0,0,0.2),inset_0_1px_0.5px_rgba(255,255,255,0.2)] dark:shadow-[0_4px_16px_rgba(255,255,255,0.22),inset_0_1px_0.5px_rgba(255,255,255,0.8)]"
                  />
                )}
                <Icon className="w-4 h-4 shrink-0 relative z-10 transition-colors" />
                <span className="relative z-10 whitespace-nowrap leading-none">
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

export default memo(LiveStation);
