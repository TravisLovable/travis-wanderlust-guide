import { assertEquals } from "jsr:@std/assert@1";
import { type FormRule, formWindow, reminderText, shiftLocal } from "./entryForms.ts";

const checkMigExit: FormRule = {
  country_code: "CO", name: "Check-Mig", short_label: "Colombia exit form", direction: "exit", anchor: "departure",
  opens_hours_before: 72, closes_hours_before: 1, requirement: "recommended",
  official_url: "https://apps.migracioncolombia.gov.co/pre-registro/", fee: "Free", scam_warning: true,
  exempt_nationalities: [], air_only: true, notes: null, last_verified: "2026-12-14", source: "curated",
};
const aa1134 = { flight_number: "AA1134", dep_utc: "2026-12-14T19:36:00Z", dep_local: "2026-12-14 14:36-05:00", arr_utc: null, arr_local: null };

Deno.test("window: 72 h to 1 h before departure, local deadline", () => {
  const w = formWindow(checkMigExit, aa1134)!;
  assertEquals(w, { opens_utc: "2026-12-11T19:36:00.000Z", opens_local: "2026-12-11 14:36-05:00", closes_utc: "2026-12-14T18:36:00.000Z", closes_local: "2026-12-14 13:36-05:00" });
});

Deno.test("reminder: deadline first, official link", () => {
  const w = formWindow(checkMigExit, aa1134)!;
  assertEquals(reminderText(checkMigExit, aa1134, w, new Date("2026-12-12T15:00:00Z")),
    "Colombia exit form (Check-Mig) for AA1134 is open now and closes Mon 1:36 PM. It's recommended, not required. Free on the official site: https://apps.migracioncolombia.gov.co/pre-registro/");
});

Deno.test("reminder: not before the window opens, never after it closes", () => {
  const w = formWindow(checkMigExit, aa1134)!;
  assertEquals(reminderText(checkMigExit, aa1134, w, new Date("2026-12-10T15:00:00Z")), null);
  assertEquals(reminderText(checkMigExit, aa1134, w, new Date("2026-12-14T19:00:00Z")), null);
});

Deno.test("shiftLocal keeps the offset across midnight", () => {
  assertEquals(shiftLocal("2026-12-15 00:30+07:00", -60), "2026-12-14 23:30+07:00");
});
