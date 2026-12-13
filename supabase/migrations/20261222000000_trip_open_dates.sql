-- Trips started by a texted flight can have one date unknown:
--   open_start: only the flight home is known (end_date = that day; start_date = end_date as a placeholder)
--   open_end:   only the outbound flight is known (start_date = arrival day; end_date = start_date as a placeholder)
-- A later flight fills the missing date and clears the flag. Never both.
ALTER TABLE public.trips
  ADD COLUMN IF NOT EXISTS open_start boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS open_end   boolean NOT NULL DEFAULT false;

ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS trips_open_dates_check;
ALTER TABLE public.trips ADD CONSTRAINT trips_open_dates_check CHECK (NOT (open_start AND open_end));
