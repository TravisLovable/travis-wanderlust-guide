-- Flight legs attached to a watched trip (boarding-pass intake, step 1 of
-- "What this changes"). Added by flight number + date, or from a boarding
-- pass barcode. Every leg is checked against AeroDataBox before it's saved.
--
-- Never stored: passenger name, seat, booking reference. booking_group is a
-- salted hash of the booking reference, only used to tell whether two legs
-- are on the same ticket (separate-ticket self-transfers are at risk).

CREATE TABLE IF NOT EXISTS public.trip_flights (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id         uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  flight_number   text NOT NULL CHECK (flight_number ~ '^[A-Z0-9]{2,3}[0-9]{1,4}[A-Z]?$'),
  airline_iata    text,
  airline_name    text,
  dep_date        date NOT NULL,              -- local departure date
  dep_iata        text NOT NULL,
  arr_iata        text NOT NULL,
  dep_city        text,
  arr_city        text,
  sched_dep_utc   timestamptz,
  sched_dep_local text,                       -- "2026-12-15 18:10-05:00" as the airline publishes it
  sched_arr_utc   timestamptz,
  sched_arr_local text,
  dep_terminal    text,
  arr_terminal    text,
  booking_group   text,                       -- hash; null when unknown (typed in)
  source          text NOT NULL CHECK (source IN ('flight_number', 'boarding_pass', 'text')),
  last_status     jsonb,                      -- latest AeroDataBox snapshot (for watching, step 2)
  last_checked_at timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (trip_id, flight_number, dep_date)
);

CREATE INDEX IF NOT EXISTS trip_flights_trip_idx ON public.trip_flights (trip_id, sched_dep_utc);
CREATE INDEX IF NOT EXISTS trip_flights_upcoming_idx ON public.trip_flights (sched_dep_utc);

ALTER TABLE public.trip_flights ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS trip_flights_select_own ON public.trip_flights;
CREATE POLICY trip_flights_select_own ON public.trip_flights
  FOR SELECT USING (user_id IN (SELECT id FROM public.users WHERE auth_id = auth.uid()));
-- Writes go through the trip-flights Edge Function (validated against AeroDataBox).
