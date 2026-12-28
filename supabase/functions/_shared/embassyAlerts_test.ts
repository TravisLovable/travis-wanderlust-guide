import { assert, assertEquals } from "jsr:@std/assert@1";
import { alertType, embassyWording, feedUrl, matchEmbassyAlerts, parseEmbassyFeed } from "./embassyAlerts.ts";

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
  item("Routine Message: Change in Law regarding Travel with Children", "https://mx.usembassy.gov/routine/", "Wed, 25 Nov 2026 17:34:26 +0000"),
  item("&#160;Security Alert: Travel on Monterrey-Saltillo Bus Route &#8211; December 11, 2026", "https://mx.usembassy.gov/bus/", "Fri, 11 Dec 2026 20:31:36 +0000",
    "<p><strong>Location:</strong> Monterrey-Saltillo highway, Nuevo León and Coahuila</p>"),
  item("Weather Alert: Flooding in Tijuana (December 1, 2026)", "https://mx.usembassy.gov/flood/", "Wed, 02 Dec 2026 01:19:47 +0000"),
  item("Security Alert: Nationwide Fuel Shortages", "https://mx.usembassy.gov/fuel/", "Sat, 26 Dec 2026 10:00:00 +0000",
    "<p><b>Location:</b> Nationwide</p><p><b>Event:</b> Fuel shortages are reported at gas stations across Mexico.</p>"),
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
  assertEquals(alertType("Routine Message: Mission Japan Holiday Hours"), null);
  assertEquals(alertType("Message for U.S. Citizens: Voting in U.S. Elections from Overseas"), null);
  assertEquals(alertType("Travel Advisory: Japan November 2026"), null);
  assertEquals(alertType("Worldwide Caution: Public Health Arrival Restrictions"), null);
});

Deno.test("parse: kept kinds only, embassy links only, Location and Event read", () => {
  const a = parseEmbassyFeed(MX);
  assertEquals(a.map((x) => x.url.split("/")[3]), ["demonstration-alert-ongoing-demonstration-in-mexico-city-historic-center-december-27-2026", "fuel", "bus", "flood"]);
  assertEquals(a[0].location, "Mexico City, from the Monument to the Revolution to the Zócalo");
  assert(a[0].event?.startsWith("Protests are taking place in Mexico City"));
  assertEquals(a[2].title, "Security Alert: Travel on Monterrey-Saltillo Bus Route – December 11, 2026");
  assertEquals(a[1].location, "Nationwide");
});

const mexico = (o: Partial<{ places: string[]; start: string; end: string; today: string }> = {}) =>
  matchEmbassyAlerts(parseEmbassyFeed(MX), { places: ["Mexico City", "Ciudad de México"], country: "Mexico", start: "2026-12-30", end: "2027-01-03", today: "2026-12-28", ...o });

Deno.test("match: this week's alerts that name the city, plus nationwide ones", () => {
  const h = mexico();
  assertEquals(h.map((x) => [x.type, x.place]), [["demonstration", "Mexico City"], ["security", "Mexico"]]);
});

Deno.test("match: another city's alerts aren't shown", () => {
  assertEquals(mexico({ places: ["Tijuana", "Baja California"], today: "2026-12-03", start: "2026-12-05", end: "2026-12-08" }).map((x) => x.type), ["weather"]);
  assertEquals(mexico({ places: ["Cancún", "Quintana Roo"] }).map((x) => x.place), ["Mexico"]);
});

Deno.test("match: too old, trip too far off, or trip over", () => {
  assertEquals(mexico({ today: "2027-01-05" }).length, 0); // posted more than 7 days ago
  assertEquals(mexico({ start: "2027-01-27", end: "2027-01-30" }).length, 0); // trip starts over 14 days after posting
  assertEquals(mexico({ start: "2026-12-20", end: "2026-12-26" }).length, 0); // trip over
});

Deno.test("match: no Location line, so the title decides", () => {
  const a = parseEmbassyFeed(JP);
  const tokyo = matchEmbassyAlerts(a, { places: ["Tokyo"], country: "Japan", start: "2026-10-08", end: "2026-10-12", today: "2026-10-07" });
  assertEquals(tokyo.map((x) => x.type), ["demonstration"]);
  const naha = matchEmbassyAlerts(a, { places: ["Tokyo"], country: "Japan", start: "2026-08-06", end: "2026-08-09", today: "2026-08-06" });
  assertEquals(naha.length, 0); // the typhoon alert is for Okinawa
  const anywhere = matchEmbassyAlerts(a, { places: ["Osaka"], country: "Japan", start: "2026-12-26", end: "2026-12-30", today: "2026-12-22" });
  assertEquals(anywhere.map((x) => x.place), ["Japan"]); // "Various locations in Japan"
});

Deno.test("wording: what, where, when, source, in the embassy's words", () => {
  const w = embassyWording(mexico()[0]);
  assertEquals(w.headline, "US Embassy demonstration alert for Mexico City");
  assertEquals(w.short, "US Embassy demonstration alert for Mexico City (Dec 27)");
  assertEquals(w.when, "Posted Dec 27");
  assertEquals(
    w.body,
    'The US Embassy posted a demonstration alert for Mexico City, from the Monument to the Revolution to the Zócalo, on Dec 27. It says: "Protests are taking place in Mexico City on the afternoon of Sunday, December 27. Reporting indicates participants are expressing anti-U.S. sentiment. Embassy personnel have been advised to avoid the area."',
  );
});
