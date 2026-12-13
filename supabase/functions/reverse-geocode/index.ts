// reverse-geocode — device coordinates → city for the app's "current
// location" chip. Coordinates are rounded to ~1 km before they leave this
// function, and nothing is stored.
//
// POST { lat, lng } → { city, region, region_code, country, country_code }

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

type Comp = { long_name: string; short_name: string; types: string[] };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const body = await req.json().catch(() => ({}));
  const lat = Number(body?.lat), lng = Number(body?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return json({ error: "lat and lng required" }, 400);
  const key = Deno.env.get("GOOGLE_PLACES_KEY");
  if (!key) return json({ error: "not configured" }, 500);
  const ll = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  const r = await fetch(
    `https://maps.googleapis.com/maps/api/geocode/json?latlng=${ll}&result_type=locality|administrative_area_level_2|administrative_area_level_1|country&language=en&key=${key}`,
    { signal: AbortSignal.timeout(8000) },
  ).catch(() => null);
  const j = r ? await r.json().catch(() => null) : null;
  if (!j || j.status !== "OK" || !j.results?.length) return json({ error: `geocoding: ${j?.status ?? "unavailable"}` }, 502);
  const comps = (j.results as { address_components: Comp[] }[]).flatMap((x) => x.address_components);
  const find = (t: string) => comps.find((c) => c.types.includes(t));
  const country = find("country");
  const region = find("administrative_area_level_1");
  const city = find("locality") ?? find("postal_town") ?? find("administrative_area_level_2") ?? region;
  return json({
    city: city?.long_name ?? null,
    region: region?.long_name ?? null,
    region_code: region?.short_name ?? null,
    country: country?.long_name ?? null,
    country_code: country?.short_name ?? null,
  });
});
