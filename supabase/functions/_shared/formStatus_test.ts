import { assertEquals } from "jsr:@std/assert@1";
import type { FormRule } from "./entryForms.ts";
import { formItems } from "./entryPlan.ts";
import { mustKeep, pairPhrase, statusPhrase } from "./formStatus.ts";

const rule = (over: Partial<FormRule>): FormRule => ({
  country_code: "CA", name: "Advance Declaration (ArriveCAN)", short_label: "Canada Advance Declaration", direction: "entry",
  anchor: "arrival", opens_hours_before: 72, closes_hours_before: 0, requirement: "recommended",
  official_url: "https://www.canada.ca/en/border-services-agency/services/arrivecan/declaration", fee: null, scam_warning: true,
  exempt_nationalities: [], air_only: true, notes: null, last_verified: "2026-12-30", source: "curated", ...over,
});

Deno.test("status words come from the table", () => {
  assertEquals(statusPhrase("required"), "required");
  assertEquals(statusPhrase("recommended"), "recommended, not required");
  assertEquals(mustKeep("recommended"), ["recommended", "not required"]);
  assertEquals(pairPhrase("required", "recommended"), "required for entry and recommended for exit");
});

Deno.test("brief: a recommended form says recommended, the same word as the Entry card", async () => {
  const { formLines } = await import("./briefInsights.ts");
  const [c] = formLines("Canada", formItems([rule({})], [], "CA", "entry"), [], "2099-01-08");
  assertEquals(c.text, "Canada's Advance Declaration (ArriveCAN) arrival form is recommended, not required (by air only), filed online in the 3 days before you land.");
  assertEquals(c.keep, ["recommended", "not required"]);
});

Deno.test("brief: a required form says required", async () => {
  const { formLines } = await import("./briefInsights.ts");
  const kh = rule({ country_code: "KH", name: "Cambodia e-Arrival Card", short_label: "Cambodia e-Arrival Card", requirement: "required", fee: "Free", opens_hours_before: 168 });
  const [c] = formLines("Cambodia", formItems([kh], [], "KH", "entry"), [], "2099-01-08");
  assertEquals(c.text, "The Cambodia e-Arrival Card is required (by air only), filed online in the 7 days before you land. It's free on the official site.");
  assertEquals(c.keep, ["required"]);
});

Deno.test("rewording that drops or swaps the status is rejected", async () => {
  const { formLines } = await import("./briefInsights.ts");
  const { validate } = await import("./briefPhrasing.ts");
  const picked = formLines("Canada", formItems([rule({})], [], "CA", "entry"), [], "2099-01-08");
  const profile = { firstName: "Test", homeCity: null, passportCountry: "United States" };
  const errs = (t: string) => validate(t, picked, profile).filter((e) => e.startsWith("dropped the form status"));
  assertEquals(errs("Canada asks for the Advance Declaration (ArriveCAN) arrival form, which you file online in the 3 days before you land."), [
    "dropped the form status: recommended", "dropped the form status: not required",
  ]);
  assertEquals(errs("Canada requires the Advance Declaration (ArriveCAN) arrival form within 72 hours."), [
    "dropped the form status: recommended", "dropped the form status: not required",
  ]);
  assertEquals(errs("Canada's Advance Declaration (ArriveCAN) is recommended but not required, filed online in the 3 days before you land."), []);
});
