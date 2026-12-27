-- DRAFT for approval: hurricane / typhoon / cyclone seasons as seasonal civic_rules.
-- Not a migration: nothing here runs until approved. Shown on the Weather card
-- (rule_type seasonal_weather), counted in the chip and eligible for the brief.
-- Windows are the official season dates; {window} fills in as e.g. "Jun 1 – Nov 30".
-- Rows with places = NULL cover the whole country.

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('US', 'seasonal_weather', 'annual_window', '06-01', '11-30', ARRAY['Florida','FL','Miami','Orlando','Tampa','Key West','Fort Lauderdale'],
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest August to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('US', 'seasonal_weather', 'annual_window', '06-01', '11-30', ARRAY['Louisiana','LA','New Orleans'],
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest August to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('US', 'seasonal_weather', 'annual_window', '06-01', '11-30', ARRAY['Texas','TX','Houston','Galveston','Corpus Christi'],
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest August to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('US', 'seasonal_weather', 'annual_window', '06-01', '11-30', ARRAY['South Carolina','SC','Charleston','Myrtle Beach','Georgia','GA','Savannah','North Carolina','NC','Outer Banks'],
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest August to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('PR', 'seasonal_weather', 'annual_window', '06-01', '11-30', NULL,
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest August to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('VI', 'seasonal_weather', 'annual_window', '06-01', '11-30', NULL,
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest August to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('BS', 'seasonal_weather', 'annual_window', '06-01', '11-30', NULL,
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest August to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('CU', 'seasonal_weather', 'annual_window', '06-01', '11-30', NULL,
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest August to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('DO', 'seasonal_weather', 'annual_window', '06-01', '11-30', NULL,
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest August to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('JM', 'seasonal_weather', 'annual_window', '06-01', '11-30', NULL,
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest August to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('KY', 'seasonal_weather', 'annual_window', '06-01', '11-30', NULL,
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest August to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('TC', 'seasonal_weather', 'annual_window', '06-01', '11-30', NULL,
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest August to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('BM', 'seasonal_weather', 'annual_window', '06-01', '11-30', NULL,
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest August to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('AG', 'seasonal_weather', 'annual_window', '06-01', '11-30', NULL,
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest August to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('LC', 'seasonal_weather', 'annual_window', '06-01', '11-30', NULL,
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest August to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('KN', 'seasonal_weather', 'annual_window', '06-01', '11-30', NULL,
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest August to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('VG', 'seasonal_weather', 'annual_window', '06-01', '11-30', NULL,
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest August to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('BZ', 'seasonal_weather', 'annual_window', '06-01', '11-30', NULL,
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest August to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('HN', 'seasonal_weather', 'annual_window', '06-01', '11-30', ARRAY['Roatán','Roatan','Islas de la Bahía','Bay Islands','La Ceiba'],
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest September to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('MX', 'seasonal_weather', 'annual_window', '06-01', '11-30', ARRAY['Cancún','Cancun','Playa del Carmen','Tulum','Cozumel','Isla Mujeres','Quintana Roo','Q.R.','Mérida','Yucatán','Veracruz'],
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest August to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('MX', 'seasonal_weather', 'annual_window', '05-15', '11-30', ARRAY['Los Cabos','Cabo San Lucas','San José del Cabo','Baja California Sur','B.C.S.','Puerto Vallarta','Jalisco','Acapulco','Guerrero','Mazatlán','Sinaloa','Huatulco','Oaxaca'],
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest August to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('CO', 'seasonal_weather', 'annual_window', '06-01', '11-30', ARRAY['San Andrés','San Andres','Providencia'],
   'Hurricane season',
   'hurricane season ({window}): a storm can cancel flights',
   'A hurricane can cancel flights and close beaches and roads.',
   'Your dates fall in hurricane season ({window}), busiest September to November. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Hurricane season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'US National Hurricane Center (NOAA): official hurricane season dates.',
   NULL, 'US National Hurricane Center (NOAA)', 'https://www.nhc.noaa.gov/climo/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('PH', 'seasonal_weather', 'annual_window', '06-01', '11-30', NULL,
   'Typhoon season',
   'typhoon season ({window}): a storm can cancel flights',
   'A typhoon can cancel flights and close beaches and roads.',
   'Your dates fall in typhoon season ({window}), busiest July to October. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Typhoon season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'PAGASA (Philippine weather service): official typhoon season dates.',
   NULL, 'PAGASA (Philippine weather service)', 'https://www.pagasa.dost.gov.ph/climate/tropical-cyclone-information', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('JP', 'seasonal_weather', 'annual_window', '07-01', '10-31', ARRAY['Okinawa','Naha','Ishigaki','Miyako'],
   'Typhoon season',
   'typhoon season ({window}): a storm can cancel flights',
   'A typhoon can cancel flights and close beaches and roads.',
   'Your dates fall in typhoon season ({window}), busiest August to September. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Typhoon season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'Japan Meteorological Agency: official typhoon season dates.',
   NULL, 'Japan Meteorological Agency', 'https://www.data.jma.go.jp/yoho/typhoon/statistics/average/average.html', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('JP', 'seasonal_weather', 'annual_window', '08-01', '10-15', ARRAY['Tokyo','Osaka','Kyoto','Yokohama','Fukuoka','Hiroshima','Nagasaki','Kagoshima','Nagoya','Kobe'],
   'Typhoon season',
   'typhoon season ({window}): a storm can cancel flights',
   'A typhoon can cancel flights and close beaches and roads.',
   'Your dates fall in typhoon season ({window}), busiest August to September. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Typhoon season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'Japan Meteorological Agency: official typhoon season dates.',
   NULL, 'Japan Meteorological Agency', 'https://www.data.jma.go.jp/yoho/typhoon/statistics/average/average.html', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('TW', 'seasonal_weather', 'annual_window', '07-01', '10-31', NULL,
   'Typhoon season',
   'typhoon season ({window}): a storm can cancel flights',
   'A typhoon can cancel flights and close beaches and roads.',
   'Your dates fall in typhoon season ({window}), busiest August to September. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Typhoon season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'Taiwan Central Weather Administration: official typhoon season dates.',
   NULL, 'Taiwan Central Weather Administration', 'https://www.cwa.gov.tw/V8/E/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('HK', 'seasonal_weather', 'annual_window', '06-01', '10-31', NULL,
   'Typhoon season',
   'typhoon season ({window}): a storm can cancel flights',
   'A typhoon can cancel flights and close beaches and roads.',
   'Your dates fall in typhoon season ({window}), busiest July to September. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Typhoon season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'Hong Kong Observatory: official typhoon season dates.',
   NULL, 'Hong Kong Observatory', 'https://www.hko.gov.hk/en/informtc/tcinfo.htm', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('MO', 'seasonal_weather', 'annual_window', '06-01', '10-31', NULL,
   'Typhoon season',
   'typhoon season ({window}): a storm can cancel flights',
   'A typhoon can cancel flights and close beaches and roads.',
   'Your dates fall in typhoon season ({window}), busiest July to September. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Typhoon season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'Hong Kong Observatory: official typhoon season dates.',
   NULL, 'Hong Kong Observatory', 'https://www.hko.gov.hk/en/informtc/tcinfo.htm', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('CN', 'seasonal_weather', 'annual_window', '07-01', '09-30', ARRAY['Guangzhou','Shenzhen','Guangdong','Sanya','Haikou','Hainan','Xiamen','Fujian'],
   'Typhoon season',
   'typhoon season ({window}): a storm can cancel flights',
   'A typhoon can cancel flights and close beaches and roads.',
   'Your dates fall in typhoon season ({window}), busiest August. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Typhoon season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'China Meteorological Administration: official typhoon season dates.',
   NULL, 'China Meteorological Administration', 'https://www.cma.gov.cn/en/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('KR', 'seasonal_weather', 'annual_window', '07-15', '09-30', ARRAY['Jeju','Jeju-do','Busan'],
   'Typhoon season',
   'typhoon season ({window}): a storm can cancel flights',
   'A typhoon can cancel flights and close beaches and roads.',
   'Your dates fall in typhoon season ({window}), busiest August to September. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Typhoon season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'Korea Meteorological Administration: official typhoon season dates.',
   NULL, 'Korea Meteorological Administration', 'https://www.weather.go.kr/w/eng/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('VN', 'seasonal_weather', 'annual_window', '09-01', '12-15', ARRAY['Da Nang','Đà Nẵng','Hoi An','Hội An','Hue','Huế','Nha Trang','Quang Nam'],
   'Typhoon season',
   'typhoon season ({window}): a storm can cancel flights',
   'A typhoon can cancel flights and close beaches and roads.',
   'Your dates fall in typhoon season ({window}), busiest October to November. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Typhoon season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'Vietnam National Center for Hydro-Meteorological Forecasting: official typhoon season dates.',
   NULL, 'Vietnam National Center for Hydro-Meteorological Forecasting', 'https://nchmf.gov.vn/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('IN', 'seasonal_weather', 'annual_window', '10-01', '12-15', ARRAY['Chennai','Tamil Nadu','Puducherry','Odisha','Puri','Bhubaneswar','Visakhapatnam','Andhra Pradesh','Kolkata','West Bengal'],
   'Cyclone season',
   'cyclone season ({window}): a storm can cancel flights',
   'A cyclone can cancel flights and close beaches and roads.',
   'Your dates fall in cyclone season ({window}), busiest November. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Cyclone season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'India Meteorological Department: official cyclone season dates.',
   NULL, 'India Meteorological Department', 'https://rsmcnewdelhi.imd.gov.in/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('BD', 'seasonal_weather', 'annual_window', '10-01', '12-15', NULL,
   'Cyclone season',
   'cyclone season ({window}): a storm can cancel flights',
   'A cyclone can cancel flights and close beaches and roads.',
   'Your dates fall in cyclone season ({window}), busiest November. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Cyclone season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'India Meteorological Department: official cyclone season dates.',
   NULL, 'India Meteorological Department', 'https://rsmcnewdelhi.imd.gov.in/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('AU', 'seasonal_weather', 'annual_window', '11-01', '04-30', ARRAY['Cairns','Port Douglas','Queensland','QLD','Darwin','Northern Territory','NT','Broome','Western Australia','WA','Townsville','Whitsundays','Airlie Beach'],
   'Cyclone season',
   'cyclone season ({window}): a storm can cancel flights',
   'A cyclone can cancel flights and close beaches and roads.',
   'Your dates fall in cyclone season ({window}), busiest January to March. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Cyclone season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'Australian Bureau of Meteorology: official cyclone season dates.',
   NULL, 'Australian Bureau of Meteorology', 'https://www.bom.gov.au/cyclone/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('FJ', 'seasonal_weather', 'annual_window', '11-01', '04-30', NULL,
   'Cyclone season',
   'cyclone season ({window}): a storm can cancel flights',
   'A cyclone can cancel flights and close beaches and roads.',
   'Your dates fall in cyclone season ({window}), busiest January to March. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Cyclone season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'Fiji Meteorological Service: official cyclone season dates.',
   NULL, 'Fiji Meteorological Service', 'https://www.met.gov.fj/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('VU', 'seasonal_weather', 'annual_window', '11-01', '04-30', NULL,
   'Cyclone season',
   'cyclone season ({window}): a storm can cancel flights',
   'A cyclone can cancel flights and close beaches and roads.',
   'Your dates fall in cyclone season ({window}), busiest January to March. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Cyclone season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'Fiji Meteorological Service: official cyclone season dates.',
   NULL, 'Fiji Meteorological Service', 'https://www.met.gov.fj/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('NC', 'seasonal_weather', 'annual_window', '11-01', '04-30', NULL,
   'Cyclone season',
   'cyclone season ({window}): a storm can cancel flights',
   'A cyclone can cancel flights and close beaches and roads.',
   'Your dates fall in cyclone season ({window}), busiest January to March. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Cyclone season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'Météo-France: official cyclone season dates.',
   NULL, 'Météo-France', 'https://meteofrance.re/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('MU', 'seasonal_weather', 'annual_window', '11-01', '04-30', NULL,
   'Cyclone season',
   'cyclone season ({window}): a storm can cancel flights',
   'A cyclone can cancel flights and close beaches and roads.',
   'Your dates fall in cyclone season ({window}), busiest January to March. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Cyclone season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'Météo-France: official cyclone season dates.',
   NULL, 'Météo-France', 'https://meteofrance.re/', DATE '2026-12-27' /* re-checked at approval */);

INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, window_start_md, window_end_md, places,
   headline, short_clause, effect, body, why, what_to_do,
   official_reason, legal_reference, source_name, source_url, last_verified)
VALUES
  ('RE', 'seasonal_weather', 'annual_window', '11-01', '04-30', NULL,
   'Cyclone season',
   'cyclone season ({window}): a storm can cancel flights',
   'A cyclone can cancel flights and close beaches and roads.',
   'Your dates fall in cyclone season ({window}), busiest January to March. Most weeks pass without a storm, but when one comes, flights are cancelled and hotels may close for a few days.',
   'Cyclone season runs {window} every year.',
   'Check the forecast a week out, and book flights and hotels you can change.',
   'Météo-France: official cyclone season dates.',
   NULL, 'Météo-France', 'https://meteofrance.re/', DATE '2026-12-27' /* re-checked at approval */);
