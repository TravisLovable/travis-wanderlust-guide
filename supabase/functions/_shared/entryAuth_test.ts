import { assertEquals } from "jsr:@std/assert@1";
import { entryDocLabel, isTravelAuth, travelAuthHeadline, travelAuthName } from "./entryAuth.ts";
import { entryCandidates } from "./briefInsights.ts";

Deno.test("one name per country: US ESTA, Canada eTA, UK ETA, NZ NZeTA, Korea K-ETA", () => {
  assertEquals(entryDocLabel("eTA required", "US"), "ESTA required");
  assertEquals(entryDocLabel("ESTA", "CA"), "eTA required");
  assertEquals(entryDocLabel("eTA", "GB"), "ETA required"); // the feed's label for the UK
  assertEquals(travelAuthName("nz"), "NZeTA");
  assertEquals(travelAuthName("KR"), "K-ETA");
  assertEquals(travelAuthName("XX"), "ETA");
});

Deno.test("visas and visa-free labels are left alone", () => {
  for (const l of ["Visa required", "eVisa", "Visa on arrival", "Visa not required", "Beta test"]) {
    assertEquals(isTravelAuth(l), false, l);
    assertEquals(entryDocLabel(l, "US"), l);
  }
});

Deno.test("the brief's entry line uses the same name as the card", () => {
  const app = Deno.readTextFileSync(new URL("../../../src/lib/entryAuth.ts", import.meta.url));
  assertEquals(app, Deno.readTextFileSync(new URL("./entryAuth.ts", import.meta.url)));
  const brief = (cc: string, label: string) =>
    entryCandidates({
      place: { name: "X", formatted_address: "X", country_code: cc, lat: 0, lng: 0, is_country: false, place_id: null },
      start: "2027-02-01", end: "2027-02-05", firstName: "", timeOfDay: "morning",
      entry: { status: "blue", statusLabel: label },
    } as never)[0].text;
  assertEquals(brief("US", "eTA"), "Entry to United States on your passport: ESTA required. Apply before you fly.");
  assertEquals(brief("GB", "eTA"), "Entry to United Kingdom on your passport: ETA required. Apply before you fly.");
});

Deno.test("the label is stable when applied twice (source, then brief)", () => {
  assertEquals(entryDocLabel(entryDocLabel("eTA", "US"), "US"), "ESTA required");
  assertEquals(entryDocLabel(entryDocLabel("eTA", "GB"), "GB"), "ETA required");
});

Deno.test("Entry card headline matches the brief", () => {
  assertEquals(travelAuthHeadline("ESTA required", null), "ESTA required"); // from visa-requirements
  assertEquals(travelAuthHeadline("eTA", "US"), "ESTA required");
  assertEquals(travelAuthHeadline("eTA", "GB"), "ETA required");
  assertEquals(travelAuthHeadline("eTA", null), "ETA required");
});
