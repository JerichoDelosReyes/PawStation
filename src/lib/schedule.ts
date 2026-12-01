// Feeder schedules are "<enabled>|HH:MM,HH:MM". The firmware default has no flag, which means enabled.

export const MAX_SCHEDULE_TIMES = 6;

export function parseSchedule(sched: string) {
  const [flag, list] = sched.includes("|") ? sched.split("|") : ["1", sched];
  const times = (list ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  return { enabled: flag !== "0", times };
}

// Always returns a form the database and firmware accept
export function formatSchedule(enabled: boolean, times: string[]) {
  const cleaned = Array.from(new Set(times.map((t) => t.trim()).filter(Boolean)))
    .sort()
    .slice(0, MAX_SCHEDULE_TIMES);
  return `${enabled && cleaned.length > 0 ? 1 : 0}|${cleaned.join(",")}`;
}

export function normalizeSchedule(sched: string) {
  const { enabled, times } = parseSchedule(sched);
  return formatSchedule(enabled, times);
}
