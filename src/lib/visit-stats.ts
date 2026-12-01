// Shared visit calculations for the dashboard stats and the history page

export interface VisitRecord {
  id: string;
  cat_id?: string | null;
  visit_start: string;
  peak_weight_g: number;
  duration_seconds: number | null;
}

// Readings below this are not treated as a cat's body weight
export const CAT_MIN_WEIGHT_G = 500;

export function formatDay(date: Date) {
  return date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

export function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function formatTimeAgo(iso: string) {
  const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (!Number.isFinite(diff)) return "Recent";
  if (diff < 60) return "Just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

// Midnight at the start of a range that includes today
export function startOfRange(days: number) {
  const since = new Date();
  since.setHours(0, 0, 0, 0);
  since.setDate(since.getDate() - (days - 1));
  return since;
}

// Rows must be newest first, so groups stay in that order
export function groupByDay<T>(rows: T[], getIso: (row: T) => string) {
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

// Daily median weight in kilograms, oldest day first
export function dailyWeights(visits: VisitRecord[]) {
  const weighed = visits.filter((v) => v.peak_weight_g >= CAT_MIN_WEIGHT_G);
  return groupByDay(weighed, (v) => v.visit_start)
    .map(([day, rows]) => ({ day, kg: median(rows.map((r) => r.peak_weight_g)) / 1000 }))
    .reverse();
}

export function newestFirst(visits: VisitRecord[]) {
  return [...visits].sort((a, b) => new Date(b.visit_start).getTime() - new Date(a.visit_start).getTime());
}

// Expects newest first. The weight change covers the last `changeDays` days.
export function summarizeVisits(visits: VisitRecord[], changeDays = 30) {
  const countSince = (days: number) => {
    const since = startOfRange(days).getTime();
    return visits.filter((v) => new Date(v.visit_start).getTime() >= since).length;
  };
  const since = startOfRange(changeDays).getTime();
  const trend = dailyWeights(visits.filter((v) => new Date(v.visit_start).getTime() >= since));
  const latestWeighed = visits.find((v) => v.peak_weight_g >= CAT_MIN_WEIGHT_G);

  return {
    today: countSince(1),
    week: countSince(7),
    lastVisit: visits[0] ?? null,
    latestKg: latestWeighed ? latestWeighed.peak_weight_g / 1000 : null,
    changeKg: trend.length > 1 ? trend[trend.length - 1].kg - trend[0].kg : null,
  };
}

export function formatKg(kg: number | null) {
  return kg == null ? "--" : `${kg.toFixed(2)} kg`;
}

export function formatKgChange(kg: number | null) {
  if (kg == null) return "--";
  const rounded = Number(kg.toFixed(2));
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(2)} kg`;
}
