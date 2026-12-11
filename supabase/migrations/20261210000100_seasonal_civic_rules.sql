-- Seasonal civic_rules, approved 2026-12-09. Each row's claims are limited to
-- what its source states. Verified 2026-12-07 (Paris tourist-zone line 2026-12-09).
--
-- Not proposed:
--   * Rome August closures: Rome's official tourism site (turismoroma.it) says the
--     city does not shut down in August; no official source for closures.
--   * Cherry blossom "higher prices": no official source says so (JNTO says
--     accommodation fills up quickly; higher prices are stated for Golden Week only).

-- 1) Tokyo cherry blossom. Dates: JMA 1991-2020 normals for Tokyo, first bloom
--    Mar 24, full bloom Mar 31 (data.jma.go.jp/sakura/data/sakura003_07.html,
--    sakura004_07.html); window runs to a week after full bloom.
--    Crowds/hotels: JNTO "accommodations fill up quickly" (japan.travel/en/gc/tips/);
--    Ueno festival "one of the biggest and most crowded" (japan.travel/en/spot/1675/).
INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('JP', 'seasonal_crowds', 'annual_window', '03-24', '04-07', ARRAY['Tokyo'],
   'Cherry blossom season',
   'cherry blossom season (usually {window}): parks are packed and hotels fill fast',
   'Parks are packed and hotels fill up quickly.',
   'Tokyo''s cherry blossoms usually open around March 24 and peak around March 31. Parks like Ueno get very crowded, and hotels fill up quickly.',
   'Viewing the blossoms (hanami) draws big crowds every spring.',
   'Book your hotel early.',
   'JNTO: "During peak seasons, such as the cherry blossom season, accommodations fill up quickly."',
   'JMA sakura normals 1991-2020 (Tokyo first bloom 03-24, full bloom 03-31)',
   'Japan National Tourism Organization', 'https://www.japan.travel/en/gc/tips/', DATE '2026-12-07');

-- 2) Golden Week (whole country). JNTO: busiest travel time after New Year;
--    trains at full capacity; shinkansen bookings essential; accommodation must
--    be booked in advance; prices may be higher (japan.travel/en/sg/guide/golden-week-japan/).
INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('JP', 'seasonal_crowds', 'annual_window', '04-29', '05-05', NULL,
   'Golden Week',
   'Golden Week ({window}): trains and hotels are packed and pricier',
   'Trains run full and hotel prices may be higher.',
   'Golden Week, a run of public holidays from April 29 to May 5, is Japan''s busiest travel time after New Year. Trains run full and hotel prices may be higher.',
   'Several national holidays fall together, so much of Japan travels at once.',
   'Book bullet-train seats and hotels in advance.',
   'JNTO: "Apart from the New Year period, Golden Week is the busiest time of year in Japan when it comes to tourism."',
   NULL,
   'Japan National Tourism Organization', 'https://www.japan.travel/en/sg/guide/golden-week-japan/', DATE '2026-12-07');

-- 3) Nepal monsoon. US State Dept advisory: "During the monsoon season from June
--    to September, heavy rain can cause flash floods and landslides. These can block
--    roads, damage buildings, and make it hard to get help in an emergency."
INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('NP', 'seasonal_disruption', 'annual_window', '06-01', '09-30', NULL,
   'Monsoon season',
   'monsoon season: floods and landslides can block roads',
   'Floods and landslides can block roads.',
   'From June to September, heavy rain in Nepal can cause flash floods and landslides that block roads and make it hard to get help in an emergency.',
   'Monsoon rains hit Nepal every June to September.',
   'Allow extra time for road travel.',
   'US State Dept travel advisory for Nepal (natural disasters section).',
   NULL,
   'US State Department', 'https://travel.state.gov/content/tsg_aem/us/en/home/international-travel/travel-advisories/destination.npl.html', DATE '2026-12-07');

-- 4) Paris summer closures. Paris je t'aime (city tourism site): many smaller shops
--    close for their annual holidays from mid-July to end-August.
--    Marais / Champs-Élysées: Ville de Paris, Sunday opening allowed all year in
--    international tourist zones (paris.fr/pages/derogation-au-repos-dominical-3550).
INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('FR', 'seasonal_closures', 'annual_window', '07-15', '08-31', ARRAY['Paris'],
   'Summer closures',
   'many small Paris shops close for summer holidays ({window})',
   'Many smaller shops close for their annual holidays.',
   'From mid-July to the end of August, many smaller shops in Paris close for their annual holidays. In the Marais and along the Champs-Élysées, both international tourist zones, many shops stay open all year, Sundays included.',
   'Owners take their yearly holidays in summer.',
   'Check opening days for any small shop or restaurant you plan to visit, or shop in the Marais or on the Champs-Élysées.',
   'Paris je t''aime: smaller shops close for annual holidays mid-July to end-August; many shops open Sundays in Le Marais and on the Champs-Élysées.',
   'Ville de Paris: Sunday and evening opening allowed all year in the 12 Zones Touristiques Internationales, incl. Le Marais and Champs-Élysées-Montaigne (https://www.paris.fr/pages/derogation-au-repos-dominical-3550)',
   'Paris tourism office', 'https://parisjetaime.com/eng/article/opening-times-in-paris-a534', DATE '2026-12-07');

-- 5) UAE Ramadan (lunar: year-specific dates in civic_rule_windows).
--    Visit Dubai: some restaurants close during the day or change hours and open fully
--    at iftar; eating and drinking in public is allowed at all times.
--    Dates: enter each year once the UAE announces them (moon sighting), e.g.:
--    INSERT INTO public.civic_rule_windows (rule_id, start_date, end_date, source_url)
--    SELECT id, DATE '2027-02-08', DATE '2027-03-09', '<official announcement URL>'
--    FROM public.civic_rules WHERE country_code = 'AE' AND rule_type = 'ramadan_hours';
INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('AE', 'ramadan_hours', 'dated_window', NULL,
   'Ramadan hours',
   'Ramadan ({window}): some restaurants close by day and open at sunset',
   'Some restaurants close during the day or change hours.',
   'During Ramadan many people fast from dawn to sunset. Some restaurants close during the day or change hours, then open fully at iftar (sunset). Visitors may eat and drink in public.',
   'Ramadan is the Muslim holy month of fasting.',
   'Call ahead to check restaurant hours.',
   'Visit Dubai Ramadan guide.',
   NULL,
   'Dubai tourism office', 'https://www.visitdubai.com/en/articles/guide-to-ramadan', DATE '2026-12-07');
