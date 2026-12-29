import { assert, assertEquals } from "jsr:@std/assert@1";
import { healthActions, misses, missKind, rawSignals } from "./canary.ts";
import { evaluate } from "./airportStatus.ts";

const EVENTS = JSON.parse(Deno.readTextFileSync(new URL("./testdata/faa/airport-events.json", import.meta.url)));

Deno.test("canary: raw FAA programs and anomalies are read straight from the data", () => {
  const gs = [{ airportId: "JFK", groundStop: { impactingCondition: "WX" } }, { airportId: "ORD", groundDelay: { avgDelay: "40 minutes" } }];
  assertEquals(rawSignals("JFK", gs, null).map((r) => r.kind), ["faa_ground_stop"]);
  assertEquals(rawSignals("ORD", gs, null).map((r) => r.kind), ["faa_ground_delay"]);
  // A departure delay alone isn't a must-show disruption (Ground shows it from 30 min).
  assertEquals(rawSignals("MIA", EVENTS, null), []);
  const n = Array(24).fill(20), z = Array(24).fill(0);
  const a = evaluate("LHR", { c: n.map((_, i) => (i < 3 ? 15 : 0)), d: z, n }, [], 14, "Monday", "2026-12-28", true);
  assertEquals(rawSignals("LHR", null, a).map((r) => r.kind), ["traffic"]);
});

Deno.test("canary: a miss is a raw signal with no Ground item for that airport", () => {
  const raw = [{ iata: "JFK", kind: "faa_ground_stop" as const, what: "FAA ground stop" }];
  assertEquals(misses(raw, ["JFK: FAA ground stop"]), []);
  assertEquals(misses(raw, ["MIA: departures delayed 30–44 min"]).length, 1);
  assertEquals(misses(raw, ["Back home: JFKX strike"]).length, 1);
  assertEquals(missKind(raw[0], "2026-12-28"), "canary_miss:JFK:2026-12-28:faa_ground_stop");
});

Deno.test("canary: a source failing over an hour is texted once; recovery is texted", () => {
  const at = new Date("2026-12-28T12:00:00Z");
  const row = { source: "news_search", ok: false, failing_since: "2026-12-28T10:30:00Z", last_error: "credit balance is too low", alerted_at: null, last_ok_at: null };
  const [a] = healthActions([row], at);
  assertEquals(a.action, "alert");
  assert(a.text.includes('"news_search" has been failing since 10:30 UTC (90 min)'), a.text);
  // Under an hour: not yet. Already texted: not again.
  assertEquals(healthActions([{ ...row, failing_since: "2026-12-28T11:15:00Z" }], at), []);
  assertEquals(healthActions([{ ...row, alerted_at: "2026-12-28T11:31:00Z" }], at), []);
  assertEquals(healthActions([{ ...row, ok: true, failing_since: null, alerted_at: "2026-12-28T11:31:00Z" }], at)[0].action, "recovered");
});
