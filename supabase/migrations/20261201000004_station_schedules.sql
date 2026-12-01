-- Migration: Store the feeder's feeding and water schedules
-- Format: "<enabled>|HH:MM,HH:MM" (up to 6 times), or "0|" when off with no times.
-- NULL means nothing has been saved yet. Existing owner-only RLS on stations applies.

ALTER TABLE public.stations
    ADD COLUMN IF NOT EXISTS feeding_schedule TEXT,
    ADD COLUMN IF NOT EXISTS water_schedule TEXT;

ALTER TABLE public.stations DROP CONSTRAINT IF EXISTS stations_feeding_schedule_format;
ALTER TABLE public.stations ADD CONSTRAINT stations_feeding_schedule_format CHECK (
    feeding_schedule IS NULL OR
    feeding_schedule ~ '^(0\||[01]\|([01][0-9]|2[0-3]):[0-5][0-9](,([01][0-9]|2[0-3]):[0-5][0-9]){0,5})$'
);

ALTER TABLE public.stations DROP CONSTRAINT IF EXISTS stations_water_schedule_format;
ALTER TABLE public.stations ADD CONSTRAINT stations_water_schedule_format CHECK (
    water_schedule IS NULL OR
    water_schedule ~ '^(0\||[01]\|([01][0-9]|2[0-3]):[0-5][0-9](,([01][0-9]|2[0-3]):[0-5][0-9]){0,5})$'
);
