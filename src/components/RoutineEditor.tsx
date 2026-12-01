"use client";

import { useEffect, useState } from "react";
import { MAX_SCHEDULE_TIMES, formatSchedule, parseSchedule } from "@/lib/schedule";
import { describeSave, useStationRoutine, type RoutineKind } from "@/lib/station-routine";

const COPY: Record<RoutineKind, { title: string; toggle: string; hint: string; firstTime: string }> = {
  feeding: {
    title: "Feeding Times",
    toggle: "Automatic feeding",
    hint: "One portion at each time.",
    firstTime: "08:00",
  },
  water: {
    title: "Water Times",
    toggle: "Automatic water",
    hint: "Runs the fountain pump for about 3 seconds. Skipped when the water sensor reads low.",
    firstTime: "09:00",
  },
};

// Edits one of the feeder's two schedules
export default function RoutineEditor({ kind }: { kind: RoutineKind }) {
  const { schedules, stationSupportsWater, saveRoutine } = useStationRoutine();
  const saved = schedules[kind];
  const copy = COPY[kind];

  const [enabled, setEnabled] = useState(false);
  const [times, setTimes] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  // Follow the saved value until the owner starts editing
  useEffect(() => {
    if (dirty) return;
    const parsed = parseSchedule(saved ?? "0|");
    setEnabled(parsed.enabled);
    setTimes(parsed.times);
  }, [saved, dirty]);

  const edit = (next: () => void) => {
    setDirty(true);
    setMessage(null);
    next();
  };

  const hasTimes = times.some((t) => t.trim());
  const needsTime = enabled && !hasTimes;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      const result = await saveRoutine(kind, formatSchedule(enabled, times));
      setMessage(describeSave(result));
      if (result.savedToDatabase) setDirty(false);
    } catch {
      setMessage("Not saved. Check your connection.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSave}
      className="rounded-[22px] bg-white dark:bg-[#181E2B] border border-black/[0.06] dark:border-white/[0.08] p-4 space-y-3"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-[13px] font-bold">{copy.title}</h3>
          <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{copy.hint}</p>
        </div>
        {/* Same sliding switch as the dashboard card */}
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={copy.toggle}
          onClick={() => edit(() => setEnabled(!enabled))}
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900 dark:focus-visible:outline-white ${
            enabled ? "bg-neutral-900 dark:bg-white" : "bg-neutral-300 dark:bg-white/20"
          }`}
        >
          <span
            className={`pointer-events-none inline-block h-5 w-5 rounded-full shadow transition duration-200 ease-in-out ${
              enabled ? "translate-x-5 bg-white dark:bg-neutral-900" : "translate-x-0 bg-white"
            }`}
          />
        </button>
      </div>

      {kind === "water" && !stationSupportsWater && (
        <p role="alert" className="text-[11.5px] font-semibold text-amber-700 dark:text-amber-400">
          The feeder&apos;s firmware has no water schedule yet. Times are saved, but will not run until you flash the
          updated PawStationCode sketch.
        </p>
      )}

      <div className="grid grid-cols-2 gap-1.5">
        {times.map((time, index) => (
          <div
            key={index}
            className="flex items-center gap-1 rounded-full border border-black/10 dark:border-white/15 pl-3 pr-1.5 py-1"
          >
            <input
              type="time"
              required
              value={time}
              onChange={(e) => edit(() => setTimes(times.map((t, i) => (i === index ? e.target.value : t))))}
              aria-label={`${copy.title} ${index + 1}`}
              className="flex-1 min-w-0 bg-transparent text-[12.5px] font-bold font-mono focus:outline-none dark:[color-scheme:dark]"
            />
            <button
              type="button"
              onClick={() => edit(() => setTimes(times.filter((_, i) => i !== index)))}
              aria-label={`Remove ${copy.title} ${index + 1}`}
              className="w-6 h-6 rounded-full text-neutral-500 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              &times;
            </button>
          </div>
        ))}
        {times.length < MAX_SCHEDULE_TIMES && (
          <button
            type="button"
            onClick={() => edit(() => setTimes([...times, times.length ? "12:00" : copy.firstTime]))}
            className="rounded-full border border-dashed border-black/20 dark:border-white/25 py-1.5 text-[12px] font-bold cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
          >
            + Add Time
          </button>
        )}
      </div>

      {needsTime && <p className="text-[11px] text-rose-600 dark:text-rose-400">Add a time, or turn this off.</p>}

      <button
        type="submit"
        disabled={isSaving || needsTime || !dirty}
        className="w-full py-2 rounded-full bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 text-[12px] font-bold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
      >
        {isSaving ? "Saving..." : `Save ${copy.title}`}
      </button>

      {message && (
        <p role="status" className="text-center text-[11.5px] font-semibold">
          {message}
        </p>
      )}
    </form>
  );
}
