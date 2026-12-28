import { assert, assertEquals } from "jsr:@std/assert@1";
import { alertType, embassySection, embassyWording, eventSpans, errorChain, failureReason, feedUrl, matchEmbassyAlerts, parseEmbassyFeed } from "./embassyAlerts.ts";
import { diffStates, embassyAlertText, MAX_CHARS, type Trip } from "./tripAlerts.ts";

// Shaped like the real mx.usembassy.gov and jp.usembassy.gov feeds.
const item = (title: string, link: string, date: string, body = "") => `<item>
  <title>${title}</title>
  <link>${link}</link>
  <pubDate>${date}</pubDate>
  <category><![CDATA[Alerts]]></category>
  <description><![CDATA[<p>The post appeared first.</p>]]></description>
  <content:encoded><![CDATA[<section><div class="internal-title-header">${title}</div></section>
  <section><div class="row"><p>${body}</p></div></section>]]></content:encoded>
</item>`;
const feed = (...items: string[]) => `<?xml version="1.0"?><rss version="2.0"><channel><title>Alerts</title>${items.join("")}</channel></rss>`;

const MX = feed(
  item(
    "Demonstration Alert: Ongoing Demonstration in Mexico City Historic Center, December 27, 2026",
    "https://mx.usembassy.gov/demonstration-alert-ongoing-demonstration-in-mexico-city-historic-center-december-27-2026/",
    "Sun, 27 Dec 2026 22:46:40 +0000",
    `<p><strong>Location</strong>: Mexico City, from the Monument to the Revolution to the Zócalo</p>
     <p><strong>Event: </strong>Protests are taking place in Mexico City on the afternoon of Sunday, December 27. Reporting indicates participants are expressing anti-U.S. sentiment. Embassy personnel have been advised to avoid the area.</p>
     <p><strong>Actions to Take</strong>:</p><ul><li>Avoid the area of the demonstration.</li></ul>`,
  ),
  item("U.S. Mission Mexico &#8211; Holiday Hours", "https://mx.usembassy.gov/holiday-hours/", "Sat, 19 Dec 2026 01:01:13 +0000"),
  item("Demonstration Alert: Planned March in Mexico City", "https://mx.usembassy.gov/march/", "Sun, 20 Dec 2026 18:00:00 +0000",
    "<p><b>Location:</b> Near the Zócalo, Mexico City</p><p><b>Event:</b> A large march is planned for Wednesday, December 30, from 10 a.m.</p>"),
  item("Routine Message: Change in Law regarding Travel with Children", "https://mx.usembassy.gov/routine/", "Wed, 25 Nov 2026 17:34:26 +0000"),
  item("&#160;Security Alert: Travel on Monterrey-Saltillo Bus Route &#8211; December 11, 2026", "https://mx.usembassy.gov/bus/", "Fri, 11 Dec 2026 20:31:36 +0000",
    "<p><strong>Location:</strong> Monterrey-Saltillo highway, Nuevo León and Coahuila</p>"),
  item("Weather Alert: Flooding in Tijuana (December 1, 2026)", "https://mx.usembassy.gov/flood/", "Wed, 02 Dec 2026 01:19:47 +0000"),
  item("Security Alert: Nationwide Fuel Shortages", "https://mx.usembassy.gov/fuel/", "Sat, 26 Dec 2026 10:00:00 +0000",
    "<p><b>Location:</b> Nationwide</p><p><b>Event:</b> Fuel shortages are reported at gas stations across Mexico.</p>"),
  item("Health Alert: Dengue in Mexico City", "https://mx.usembassy.gov/dengue/", "Thu, 24 Dec 2026 15:00:00 +0000",
    "<p><b>Location:</b> Mexico City</p><p><b>Event:</b> Local health authorities report a rise in dengue cases.</p>"),
  item("Demonstration Alert:  U.S. Mission Mexico (December 28, 2026)", "https://mx.usembassy.gov/dec28/", "Mon, 28 Dec 2026 16:00:00 +0000",
    "<p><b>Location:</b> Mexico</p><p><b>Event:</b> Demonstrations are expected to take place today in the vicinities of the U.S. Embassy in Mexico City and the U.S. Consulates General in Guadalajara and Monterrey, as well as in downtown Guadalajara.</p>"),
  item("Security Alert: Fake link", "https://example.com/phish", "Sat, 26 Dec 2026 10:00:00 +0000"),
);

const JP = feed(
  item("Demonstration Alert/Heightened Awareness &#8211; U.S. Embassy Tokyo (October 7, 2026)", "https://jp.usembassy.gov/demo/", "Wed, 07 Oct 2026 05:03:02 +0000"),
  item("Demonstration Alert &#8211; Rallies", "https://jp.usembassy.gov/rallies/", "Mon, 21 Dec 2026 05:00:00 +0000", "<p><b>Location:</b> Various locations in Japan</p>"),
  item("Weather Alert &#8211; Typhoon &#8211; U.S. Consulate General Naha, Okinawa, Japan August 5, 2026", "https://jp.usembassy.gov/typhoon/", "Wed, 05 Aug 2026 17:10:15 +0000"),
  item("Travel Advisory: Japan November 2026", "https://jp.usembassy.gov/advisory/", "Wed, 02 Dec 2026 07:44:22 +0000"),
);

Deno.test("feed url: ISO code, with the UK exception", () => {
  assertEquals(feedUrl("MX"), "https://mx.usembassy.gov/category/alert/feed/");
  assertEquals(feedUrl("GB"), "https://uk.usembassy.gov/category/alert/feed/");
});

Deno.test("types: alerts kept, routine messages and advisories dropped", () => {
  assertEquals(alertType("Demonstration Alert: Protests outside the U.S. Embassy Today"), "demonstration");
  assertEquals(alertType("Weather Alert – Typhoon – U.S. Consulate General Naha"), "weather");
  assertEquals(alertType("Natural Disaster Alert – Kyushu Earthquake Aftermath"), "disaster");
  assertEquals(alertType("Tsunami Warning Alert – April 20, 2026"), "disaster");
  assertEquals(alertType("Security Alert: Road Blockades in Nayarit"), "security");
  assertEquals(alertType("Health Alert: Dengue in Mexico City"), "health");
  assertEquals(alertType("Routine Message: Mission Japan Holiday Hours"), null);
  assertEquals(alertType("Message for U.S. Citizens: Voting in U.S. Elections from Overseas"), null);
  assertEquals(alertType("Travel Advisory: Japan November 2026"), null);
  assertEquals(alertType("Worldwide Caution: Public Health Arrival Restrictions"), null);
});

Deno.test("cards: weather and disasters on Weather, health on Health, the rest on Ground", () => {
  assertEquals(embassySection("weather"), "weather");
  assertEquals(embassySection("disaster"), "weather");
  assertEquals(embassySection("health"), "health");
  assertEquals(embassySection("demonstration"), "ground");
  assertEquals(embassySection("security"), "ground");
});

Deno.test("parse: kept kinds only, embassy links only, Location and Event read", () => {
  const a = parseEmbassyFeed(MX);
  assertEquals(a.map((x) => x.url.split("/")[3]), ["dec28", "demonstration-alert-ongoing-demonstration-in-mexico-city-historic-center-december-27-2026", "fuel", "dengue", "march", "bus", "flood"]);
  assertEquals(a[1].location, "Mexico City, from the Monument to the Revolution to the Zócalo");
  assert(a[1].event?.startsWith("Protests are taking place in Mexico City"));
  assertEquals(a[5].title, "Security Alert: Travel on Monterrey-Saltillo Bus Route – December 11, 2026");
  assertEquals(a[2].location, "Nationwide");
});

const ev = (title: string, event: string | null, posted: string) => eventSpans({ title, event, posted_at: `${posted}T12:00:00.000Z` });

Deno.test("event dates: days, spans, next year, background dates ignored", () => {
  assertEquals(ev("Demonstration Alert", "A march is planned for Wednesday, December 30, from 10 a.m.", "2026-12-20"), [{ from: "2026-12-30", to: "2026-12-30" }]);
  assertEquals(ev("Security Alert", "Road closures from December 30 through January 2.", "2026-12-28"), [{ from: "2026-12-30", to: "2027-01-02" }]);
  assertEquals(ev("Demonstration Alert", "Rallies on December 30–31.", "2026-12-28"), [{ from: "2026-12-30", to: "2026-12-31" }]);
  assertEquals(ev("Security Alert – 2 January 2027", null, "2026-12-28"), [{ from: "2027-01-02", to: "2027-01-02" }]);
  assertEquals(ev("Demonstration Alert: Protests outside the U.S. Embassy Today, December 3rd", null, "2026-12-03"), [{ from: "2026-12-03", to: "2026-12-03" }]);
  assertEquals(ev("Natural Disaster Alert – Kyushu Earthquake Aftermath", "Following the July 27 earthquake, some roads remain closed.", "2026-07-29"), []);
  assertEquals(ev("Security Alert: Nationwide Fuel Shortages", "Fuel shortages are reported.", "2026-12-26"), []);
});

const mexico = (o: Partial<{ places: string[]; start: string; end: string; today: string }> = {}) =>
  matchEmbassyAlerts(parseEmbassyFeed(MX), { places: ["Mexico City", "Ciudad de México"], country: "Mexico", start: "2026-12-30", end: "2027-01-03", today: "2026-12-28", ...o });
const kinds = (h: ReturnType<typeof mexico>) => h.map((x) => `${x.type}:${x.place}${x.event_span ? `@${x.event_span.from}` : ""}`);

Deno.test("match: an event in the trip, this week's undated alerts, nationwide ones", () => {
  // The Dec 27 demonstration was over before the trip; the Dec 30 march is in it, though posted 8 days ago.
  assertEquals(kinds(mexico()), ["security:Mexico", "health:Mexico City", "demonstration:Mexico City@2026-12-30"]);
});

Deno.test("match: trips in progress", () => {
  // On the trip now: today's demonstration and this week's alerts count; the Dec 30 march is after the trip.
  assertEquals(kinds(mexico({ start: "2026-12-26", end: "2026-12-29", today: "2026-12-27" })), ["demonstration:Mexico City@2026-12-27", "security:Mexico", "health:Mexico City"]);
  // Dec 28: yesterday's demonstration is over; today's countrywide alert names Mexico City in its text.
  const now = mexico({ start: "2026-12-26", end: "2026-12-29", today: "2026-12-28" });
  assertEquals(kinds(now), ["demonstration:Mexico City@2026-12-28", "security:Mexico", "health:Mexico City"]);
  const w = embassyWording(now[0]);
  assertEquals(embassyAlertText("Mexico City trip (Dec 26–29)", w.fact, w.fact_short, now[0].url),
    "Heads up for your Mexico City trip (Dec 26–29): the US Embassy reports a demonstration in Mexico City on Dec 28. Embassy alert: https://mx.usembassy.gov/dec28/");
  // A long trip that started weeks before the alerts.
  assertEquals(kinds(mexico({ start: "2026-11-01", end: "2027-01-31" })), ["demonstration:Mexico City@2026-12-28", "security:Mexico", "health:Mexico City", "demonstration:Mexico City@2026-12-30"]);
});

Deno.test("match: event-dated alerts stay until the date passes", () => {
  assertEquals(kinds(mexico({ today: "2026-12-30" })), ["security:Mexico", "health:Mexico City", "demonstration:Mexico City@2026-12-30"]);
  // Dec 31: the march is over, and the Dec 24 dengue alert is past 7 days.
  assertEquals(kinds(mexico({ today: "2026-12-31" })), ["security:Mexico"]);
});

Deno.test("match: undated alerts keep the 7-day rule; trips too far off or over", () => {
  assertEquals(kinds(mexico({ today: "2027-01-02" })), []); // fuel and dengue alerts over 7 days old, march over
  assertEquals(kinds(mexico({ start: "2027-01-27", end: "2027-01-30" })), []); // starts over 14 days after posting
  assertEquals(kinds(mexico({ start: "2026-12-20", end: "2026-12-26" })), []); // trip over
});

Deno.test("match: another city's alerts aren't shown", () => {
  assertEquals(kinds(mexico({ places: ["Tijuana", "Baja California"] })), ["security:Mexico"]);
  // The Dec 1 flooding alert names its day: gone once Dec 1 has passed.
  assertEquals(kinds(mexico({ places: ["Tijuana", "Baja California"], today: "2026-12-02", start: "2026-12-01", end: "2026-12-04" })), []);
  assertEquals(kinds(mexico({ places: ["Cancún", "Quintana Roo"] })), ["security:Mexico"]);
  // The Dec 28 countrywide alert names Guadalajara too; Cancún isn't named, and it's countrywide.
  assertEquals(kinds(mexico({ places: ["Guadalajara", "Jalisco"], start: "2026-12-28", end: "2026-12-31" })), ["demonstration:Guadalajara@2026-12-28", "security:Mexico"]);
  assertEquals(kinds(mexico({ places: ["Cancún", "Quintana Roo"], start: "2026-12-28", end: "2026-12-31" })), ["demonstration:Mexico@2026-12-28", "security:Mexico"]);
});

Deno.test("match: no Location line, so the title decides", () => {
  const a = parseEmbassyFeed(JP);
  const tokyo = matchEmbassyAlerts(a, { places: ["Tokyo"], country: "Japan", start: "2026-10-06", end: "2026-10-12", today: "2026-10-07" });
  assertEquals(tokyo.map((x) => x.type), ["demonstration"]);
  const naha = matchEmbassyAlerts(a, { places: ["Tokyo"], country: "Japan", start: "2026-08-05", end: "2026-08-09", today: "2026-08-06" });
  assertEquals(naha.length, 0); // the typhoon alert is for Okinawa
  const anywhere = matchEmbassyAlerts(a, { places: ["Osaka"], country: "Japan", start: "2026-12-26", end: "2026-12-30", today: "2026-12-22" });
  assertEquals(anywhere.map((x) => x.place), ["Japan"]); // "Various locations in Japan"
});

const T = "Mexico City trip (Dec 30–Jan 3)";

Deno.test("wording: card lines, and the text's key fact then the link", () => {
  const [fuel, dengue, march] = mexico();
  const w = embassyWording(march);
  assertEquals(w.headline, "US Embassy demonstration alert for Mexico City");
  assertEquals(w.short, "US Embassy demonstration alert for Mexico City (Dec 30)");
  assertEquals(w.when, "Dec 30");
  assertEquals(w.body, 'The US Embassy posted a demonstration alert for Mexico City (Near the Zócalo, Mexico City) on Dec 20. It says: "A large march is planned for Wednesday, December 30, from 10 a.m."');
  assertEquals(
    embassyAlertText(T, w.fact, w.fact_short, march.url),
    "Heads up for your Mexico City trip (Dec 30–Jan 3): the US Embassy reports a demonstration planned near the Zócalo, Mexico City on Dec 30. Embassy alert: https://mx.usembassy.gov/march/",
  );
  const f = embassyWording(fuel);
  assertEquals(embassyAlertText(T, f.fact, f.fact_short, fuel.url), "Heads up for your Mexico City trip (Dec 30–Jan 3): the US Embassy reports a security alert nationwide (posted Dec 26). Embassy alert: https://mx.usembassy.gov/fuel/");
  const d = embassyWording(dengue);
  assertEquals(embassyAlertText(T, d.fact, d.fact_short, dengue.url), "Heads up for your Mexico City trip (Dec 30–Jan 3): the US Embassy reports a health alert in Mexico City (posted Dec 24). Embassy alert: https://mx.usembassy.gov/dengue/");
  assert(!/read the/i.test(embassyAlertText(T, w.fact, w.fact_short, march.url)));
});

Deno.test("text: a long one drops the location detail, and the link is never cut", () => {
  const url = "https://mx.usembassy.gov/" + "x".repeat(150) + "/";
  const t = embassyAlertText(T, "the US Embassy reports a security alert on " + "Federal Toll Highway 15D ".repeat(5) + "on Dec 30", "the US Embassy reports a security alert for Tepic on Dec 30", url);
  assert(t.length <= MAX_CHARS);
  assert(t.endsWith(`Embassy alert: ${url}`));
  assert(t.includes("for Tepic on Dec 30"));
});

Deno.test("texts: new embassy alert is news, not urgent; its ageing out sends nothing", () => {
  const trip = { id: "t", user_id: "u", destination_name: "Mexico City", formatted_address: "Mexico City, CDMX, Mexico", country_code: "MX", latitude: 0, longitude: 0, start_date: "2026-12-30", end_date: "2027-01-03" } as unknown as Trip;
  const march = mexico()[2];
  const w = embassyWording(march);
  const item = { headline: w.headline, short: w.short, what_to_do: null, source_name: "US Embassy", urgent: false, ages_out: true, fact: w.fact, fact_short: w.fact_short, url: march.url };
  const k = `${w.headline}:2026-12-30`;
  const added = diffStates(trip, { v: 1, ground: {} }, { v: 1, ground: { [k]: item } }).changes;
  assertEquals(added.map((c) => [c.kind, c.urgent, c.body]), [[
    "ground_new", false,
    "Heads up for your Mexico City trip (Dec 30–Jan 3): the US Embassy reports a demonstration planned near the Zócalo, Mexico City on Dec 30. Embassy alert: https://mx.usembassy.gov/march/",
  ]]);
  assertEquals(diffStates(trip, { v: 1, ground: { [k]: item } }, { v: 1, ground: {} }).changes, []);
});

Deno.test("failure reason: status, content type, page title, or the error", () => {
  const page = "<html><head><title>Technical Difficulties</title></head><body>Exception: forbidden</body></html>";
  assertEquals(failureReason(403, "text/html", page), "HTTP 403 text/html: Technical Difficulties");
  assertEquals(failureReason(200, "text/html; charset=UTF-8", "<html><title>Just a moment...</title></html>"), "not a feed text/html; charset=UTF-8: Just a moment...");
  assertEquals(failureReason(404, null, ""), "HTTP 404 no content type");
  const e = new DOMException("Signal timed out.", "TimeoutError");
  assertEquals(failureReason(null, null, null, e), "TimeoutError: Signal timed out.");
});

Deno.test("full error: long messages and their causes are kept", () => {
  const msg = "error sending request from [2600:1f18:5427:6508:bae9:b60c:baf7:64d6]:46750 for https://jp.usembassy.gov/category/alert/feed/ ([2600:9000:2508:8000:3:228f:7440:93a1]:443): client error (SendRequest): connection error: connection reset by peer (os error 104)";
  const inner = Object.assign(new Error("connection reset by peer"), { code: "ECONNRESET" });
  const e = new TypeError(msg, { cause: inner });
  assertEquals(errorChain(e), `TypeError: ${msg} ← Error [ECONNRESET]: connection reset by peer`);
  assertEquals(failureReason(null, null, null, e), errorChain(e));
  assertEquals(errorChain(new Error("x".repeat(2000))).length, 1000);
  assertEquals(errorChain("plain string"), "Error: plain string");
});
