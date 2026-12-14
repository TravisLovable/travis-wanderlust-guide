import { assertEquals } from "jsr:@std/assert@1";
import type { AdbFlight } from "./aerodatabox.ts";
import { verifyLegs } from "./flightIntake.ts";

const f = (from: string, to: string, dep: string, arr: string): AdbFlight => ({
  number: "AA X", status: "Expected",
  departure: { airport: { iata: from }, scheduledTime: { utc: dep, local: dep } },
  arrival: { airport: { iata: to }, scheduledTime: { utc: arr, local: arr } },
} as unknown as AdbFlight);

const lookup = (n: string): Promise<AdbFlight[]> => Promise.resolve(
  n === "AA1134" ? [f("BAQ", "MIA", "2026-12-14 19:36Z", "2026-12-14 22:34Z")]
  : n === "AA3452" ? [f("XNA", "MIA", "2026-12-14 15:00Z", "2026-12-14 19:30Z"), f("MIA", "TPA", "2026-12-14 23:22Z", "2026-12-15 00:30Z")]
  : [],
);

Deno.test("multi-leg flight: the leg that departs where the previous flight lands", async () => {
  const r = await verifyLegs([{ flight_number: "AA1134", date: "2026-12-14" }, { flight_number: "AA3452", date: "2026-12-14" }] as never, null, lookup);
  assertEquals(r.problems, []);
  assertEquals(r.ok.map((l) => `${l.flight_number} ${l.dep_iata}-${l.arr_iata}`), ["AA1134 BAQ-MIA", "AA3452 MIA-TPA"]);
});

Deno.test("multi-leg flight alone is still ambiguous", async () => {
  const r = await verifyLegs([{ flight_number: "AA3452", date: "2026-12-14" }] as never, null, lookup);
  assertEquals(r.problems.map((p) => p.reason), ["ambiguous"]);
});
