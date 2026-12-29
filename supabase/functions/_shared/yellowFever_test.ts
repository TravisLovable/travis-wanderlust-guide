import { assert, assertEquals } from "jsr:@std/assert@1";
import { dropAlreadyThere, healthCandidates, inProgress, yellowFeverInput } from "./briefInsights.ts";
import areas from "../../../src/data/yellowFeverAreas.json" with { type: "json" };

const place = (name: string, cc = "CO") => ({ name, formatted_address: `${name}, Colombia`, country_code: cc, lat: 0, lng: 0, is_country: false });
const input = (name: string, yellowFever: unknown, cc = "CO") =>
  ({ place: place(name, cc), start: "2027-02-01", end: "2027-02-05", yellowFever: yellowFeverInput(yellowFever) }) as never;

Deno.test("Colombia: no entry line for a US traveler (WHO: only from risk countries)", () => {
  assertEquals(healthCandidates(input("Barranquilla", { rule: "entry" })), []);
  // The old app sent `true`: dropped.
  assertEquals(yellowFeverInput(true), null);
  assertEquals(healthCandidates(input("Barranquilla", true)), []);
  // Nothing sent (Barranquilla isn't on the high-risk list): nothing said.
  assertEquals(healthCandidates(input("Barranquilla", null)), []);
});

Deno.test("Colombia: stated for a destination on the Ministry of Health's high-risk list", () => {
  const c = healthCandidates(input("Leticia", { rule: "area", place: "Leticia, Amazonas", level: "high", source: "Colombia Ministry of Health", url: "https://www.minsalud.gov.co/" }));
  assertEquals(c.map((x) => x.text), ["Leticia is a high-risk yellow fever area: get the vaccine at least 10 days before you go."]);
  assertEquals(c[0].source_name, "Colombia Ministry of Health");
  // An area rule for some other town doesn't attach to this destination.
  assertEquals(healthCandidates(input("Bogotá", { rule: "area", place: "Leticia, Amazonas", level: "high", source: "x", url: "" })), []);
});

Deno.test("Entry-wide requirements elsewhere still stated (e.g. Angola)", () => {
  assertEquals(healthCandidates(input("Luanda", { rule: "entry" }, "AO")).map((x) => x.text), ["Angola requires proof of a yellow fever vaccine to enter."]);
});

Deno.test("Ministry list (Mar 31, 2026): Barranquilla, Cartagena, Medellín, Bogotá low; Santa Marta, Leticia high", () => {
  const m = (areas as unknown as { CO: { municipalities: Record<string, Record<string, string>> } }).CO.municipalities;
  assertEquals(m["Atlántico"], undefined); // no high-risk municipality in Atlántico
  assertEquals(m["Bolívar"]?.["Cartagena"], undefined);
  assertEquals(m["Antioquia"]?.["Medellín"], undefined);
  assertEquals(m["Bogotá, D.C."], undefined);
  assertEquals(m["Magdalena"]["Santa Marta"], "high");
  assertEquals(m["Amazonas"]["Leticia"], "high");
  assertEquals(Object.values(m).reduce((n, t) => n + Object.keys(t).length, 0), 162 + 246);
});

Deno.test("Under way: entry requirements don't lead the brief", () => {
  assert(inProgress("2026-12-28", "2026-12-31", "2026-12-28"));
  assert(!inProgress("2026-12-29", "2026-12-31", "2026-12-28"));
  const mk = (source: string, tier: string, text: string) => ({ source, tier, text, eligible: true, total: 30 }) as never;
  const all = [mk("health", "entry", "Angola requires proof…"), mk("entry", "entry", "No visa needed…"), mk("ground", "disruption", "MIA: 80+ cancellations…")];
  dropAlreadyThere(all, { start: "2026-12-28", end: "2026-12-31" }, "2026-12-28");
  assertEquals((all as { eligible: boolean; text: string }[]).filter((c) => c.eligible).map((c) => c.text), ["MIA: 80+ cancellations…"]);
  // Before the trip: entry items stay.
  const before = [mk("entry", "entry", "No visa needed…")];
  dropAlreadyThere(before, { start: "2027-01-10", end: "2027-01-15" }, "2026-12-28");
  assert((before[0] as { eligible: boolean }).eligible);
});
