"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import { dbSync } from "./database-sync";
import { useAuth } from "./auth-context";
import { useScheduleTelemetry, useStationStatus } from "./station";
import { normalizeSchedule } from "./schedule";

export type RoutineKind = "feeding" | "water";

export interface SaveRoutineResult {
  savedToDatabase: boolean;
  sentToStation: boolean;
}

interface StationRoutineValue {
  // Database value first, otherwise what the station reports. Null when neither is known.
  schedules: Record<RoutineKind, string | null>;
  isOnline: boolean;
  // False only when the connected station's firmware has no water schedule
  stationSupportsWater: boolean;
  saveRoutine: (kind: RoutineKind, value: string) => Promise<SaveRoutineResult>;
}

const COLUMNS: Record<RoutineKind, "feeding_schedule" | "water_schedule"> = {
  feeding: "feeding_schedule",
  water: "water_schedule",
};

// Gives the station time to report a new value before it is sent again
const RESEND_AFTER_MS = 10000;

type Stored = Record<RoutineKind, string | null>;
const EMPTY: Stored = { feeding: null, water: null };

const StationRoutineContext = createContext<StationRoutineValue | null>(null);

export function StationRoutineProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id;
  const { isStationOnline, publishSchedule, publishWaterSchedule } = useStationStatus();
  const telemetry = useScheduleTelemetry();

  const [stationId, setStationId] = useState<string | null>(null);
  const [stored, setStored] = useState<Stored>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const lastSync = useRef<Record<RoutineKind, number>>({ feeding: 0, water: 0 });

  const readStored = useCallback(async (id: string): Promise<Stored | null> => {
    const { data, error } = await supabase
      .from("stations")
      .select("feeding_schedule, water_schedule")
      .eq("id", id)
      .single();
    return error || !data ? null : { feeding: data.feeding_schedule, water: data.water_schedule };
  }, []);

  useEffect(() => {
    setStationId(null);
    setStored(EMPTY);
    setLoaded(false);
    if (!userId) return;
    let cancelled = false;

    (async () => {
      const id = await dbSync.ensureUserStation(userId);
      if (!id || cancelled) return;
      const values = await readStored(id);
      if (cancelled) return;
      setStationId(id);
      if (values) {
        setStored(values);
        setLoaded(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [userId, readStored]);

  const send = useCallback(
    (kind: RoutineKind, value: string) => (kind === "feeding" ? publishSchedule : publishWaterSchedule)(value),
    [publishSchedule, publishWaterSchedule]
  );

  const reported: Stored = {
    feeding: isStationOnline && telemetry?.sched ? normalizeSchedule(telemetry.sched) : null,
    water: isStationOnline && telemetry?.waterSched ? normalizeSchedule(telemetry.waterSched) : null,
  };

  // Keep the station matching the database
  useEffect(() => {
    if (!stationId || !loaded) return;

    (["feeding", "water"] as const).forEach(async (kind) => {
      const onStation = reported[kind];
      if (!onStation || onStation === stored[kind]) return;
      if (Date.now() - lastSync.current[kind] < RESEND_AFTER_MS) return;
      lastSync.current[kind] = Date.now();

      // Re-read first, so an open tab with old data never undoes a change made elsewhere
      const fresh = await readStored(stationId);
      if (!fresh) return;

      if (fresh[kind] === null) {
        // Nothing saved yet: keep what the station already runs
        const { data } = await supabase
          .from("stations")
          .update({ [COLUMNS[kind]]: onStation })
          .eq("id", stationId)
          .is(COLUMNS[kind], null)
          .select("id");
        if (data?.length) setStored((prev) => ({ ...prev, [kind]: onStation }));
        return;
      }

      setStored((prev) => ({ ...prev, [kind]: fresh[kind] }));
      if (fresh[kind] !== onStation) send(kind, fresh[kind] as string);
    });
    // Station frames arrive every second, so a failed attempt is retried automatically
  }, [stationId, loaded, reported.feeding, reported.water, telemetry?.clock, stored, readStored, send]);

  const saveRoutine = useCallback(
    async (kind: RoutineKind, value: string): Promise<SaveRoutineResult> => {
      let savedToDatabase = false;
      if (stationId) {
        const { data, error } = await supabase
          .from("stations")
          .update({ [COLUMNS[kind]]: value })
          .eq("id", stationId)
          .select("id");
        savedToDatabase = !error && Boolean(data?.length);
      }

      if (savedToDatabase) {
        setStored((prev) => ({ ...prev, [kind]: value }));
        setLoaded(true);
      }
      // If the database save failed, still update the station so the feeder follows the owner
      lastSync.current[kind] = Date.now();
      if (isStationOnline) send(kind, value);

      return { savedToDatabase, sentToStation: isStationOnline };
    },
    [stationId, isStationOnline, send]
  );

  const value: StationRoutineValue = {
    schedules: {
      feeding: stored.feeding ?? reported.feeding,
      water: stored.water ?? reported.water,
    },
    isOnline: isStationOnline,
    stationSupportsWater: !isStationOnline || !telemetry || telemetry.waterSched !== undefined,
    saveRoutine,
  };

  return <StationRoutineContext.Provider value={value}>{children}</StationRoutineContext.Provider>;
}

export function useStationRoutine() {
  const ctx = useContext(StationRoutineContext);
  if (!ctx) throw new Error("useStationRoutine must be used within a StationRoutineProvider");
  return ctx;
}

export function describeSave({ savedToDatabase, sentToStation }: SaveRoutineResult) {
  if (savedToDatabase) {
    return sentToStation ? "Saved and sent to feeder." : "Saved. Feeder updates when the dashboard reconnects.";
  }
  return sentToStation ? "Sent to feeder, but the database save failed." : "Not saved. Check your connection.";
}
