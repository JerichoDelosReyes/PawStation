"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { dbSync } from "@/lib/database-sync";
import { useAuth } from "@/lib/auth-context";
import {
  formatKg,
  formatKgChange,
  formatTimeAgo,
  newestFirst,
  startOfRange,
  summarizeVisits,
  type VisitRecord,
} from "@/lib/visit-stats";
import WeightTrend from "./WeightTrend";

const STATS_DAYS = 30;

// Stats for the cat being viewed. `recentVisits` are the dashboard's live rows for all cats.
export default function CompanionStats({ recentVisits }: { recentVisits: VisitRecord[] }) {
  const { user, cats, catProfile } = useAuth();
  const [monthVisits, setMonthVisits] = useState<VisitRecord[]>([]);
  const userId = user?.id;
  // With one cat every visit is theirs, including untagged ones
  const onlyCatId = cats.length > 1 ? catProfile?.id ?? null : null;

  // Fetched per cat, so one busy cat cannot push another's visits out of the shared list
  useEffect(() => {
    setMonthVisits([]);
    if (!userId) return;
    let cancelled = false;

    let query = supabase
      .from("cat_visits")
      .select("*")
      .eq("user_id", userId)
      .gte("visit_start", startOfRange(STATS_DAYS).toISOString())
      .order("visit_start", { ascending: false })
      .limit(1000);
    if (onlyCatId) query = query.eq("cat_id", onlyCatId);

    query.then(({ data, error }) => {
      if (!error && data && !cancelled) {
        setMonthVisits(data.map((row) => ({ ...row, peak_weight_g: Number(row.peak_weight_g) })) as VisitRecord[]);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [userId, onlyCatId]);

  useEffect(
    () =>
      dbSync.onVisitTagged((visitId, catId) =>
        setMonthVisits((prev) => prev.map((v) => (v.id === visitId ? { ...v, cat_id: catId } : v)))
      ),
    []
  );

  // Live rows win over fetched ones, so new visits and tag changes show at once
  const merged = new Map(monthVisits.map((v) => [v.id, v]));
  for (const v of recentVisits) merged.set(v.id, v);
  const visits = newestFirst(Array.from(merged.values()).filter((v) => !onlyCatId || v.cat_id === onlyCatId));
  const stats = summarizeVisits(visits, STATS_DAYS);
  const monthStart = startOfRange(STATS_DAYS).getTime();

  const tiles = [
    { label: "Visits Today", value: String(stats.today) },
    { label: "Last 7 Days", value: String(stats.week) },
    { label: "Last Visit", value: stats.lastVisit ? formatTimeAgo(stats.lastVisit.visit_start) : "--" },
    { label: "Latest Weight", value: formatKg(stats.latestKg) },
  ];

  return (
    <div className="shrink-0 space-y-1.5">
      <dl className="grid grid-cols-2 gap-1.5">
        {tiles.map((tile) => (
          <div
            key={tile.label}
            className="px-3 py-1.5 rounded-[16px] bg-white dark:bg-white/[0.06] border border-black/[0.06] dark:border-white/[0.1]"
          >
            <dt className="text-[9.5px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
              {tile.label}
            </dt>
            <dd className="text-[15px] font-black font-mono text-neutral-900 dark:text-white">{tile.value}</dd>
          </div>
        ))}
      </dl>

      <div className="flex items-center justify-between gap-2 px-1 text-[10.5px] text-neutral-500 dark:text-neutral-400">
        <span className="font-bold uppercase tracking-wider">30-Day Weight Change</span>
        <span className="text-[12px] font-bold font-mono text-neutral-900 dark:text-white">
          {formatKgChange(stats.changeKg)}
        </span>
      </div>

      {/* The chart is dropped on short screens so the card still fits */}
      <div className="[@media(max-height:900px)]:hidden">
        <WeightTrend visits={visits.filter((v) => new Date(v.visit_start).getTime() >= monthStart)} compact />
      </div>

      <Link
        href="/dashboard/history"
        className="block w-full py-2 rounded-full text-center text-[12px] font-bold border border-neutral-400/40 dark:border-white/20 text-neutral-900 dark:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
      >
        View History &amp; Details
      </Link>
    </div>
  );
}
