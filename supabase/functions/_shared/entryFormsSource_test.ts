import { assertEquals } from "jsr:@std/assert@1";
import { formsFor, isOfficialUrl } from "./entryForms.ts";

// A tiny stand-in for the Supabase query builder: rows per table, eq/in filters.
function fakeDb(tables: Record<string, Record<string, unknown>[]>) {
  return {
    from(t: string) {
      let rows = [...(tables[t] ?? [])];
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => ((rows = rows.filter((r) => r[k] === v)), q),
        in: (k: string, vs: unknown[]) => ((rows = rows.filter((r) => vs.includes(r[k]))), q),
        maybeSingle: () => Promise.resolve({ data: rows[0] ?? null }),
        then: (res: (v: { data: unknown[] }) => unknown) => Promise.resolve({ data: rows }).then(res),
      };
      return q;
    },
  };
}

const travelBuddy = {
  origin_country_code: "GB", destination_country_code: "US",
  registration_note: "Health Declaration",
  registration_link: "https://www.cdc.gov/port-health/legal-authorities/attestation-order.html",
};
const rule = (over: Record<string, unknown> = {}) => ({
  country_code: "PH", name: "eTravel", short_label: "eTravel", direction: "entry", anchor: "arrival",
  opens_hours_before: 72, closes_hours_before: 0, requirement: "required", requirement_note: null,
  official_url: "https://etravel.gov.ph/", fee: null, scam_warning: true, exempt_nationalities: [],
  air_only: false, notes: null, last_verified: "2026-12-01", status: "approved", ...over,
});

Deno.test("entry forms: Travel Buddy's registration note is never stated (UK passport → US: no 'Health Declaration')", async () => {
  const db = fakeDb({ entry_forms: [], visa_requirements: [travelBuddy] });
  assertEquals(await formsFor(db, { country: "US", passport: "GB", direction: "entry" }), []);
});

Deno.test("entry forms: an approved curated rule with its official link applies", async () => {
  const db = fakeDb({ entry_forms: [rule()], visa_requirements: [] });
  const out = await formsFor(db, { country: "PH", passport: "US", direction: "entry" });
  assertEquals(out.map((r) => [r.name, r.official_url, r.source]), [["eTravel", "https://etravel.gov.ph/", "curated"]]);
});

Deno.test("entry forms: unapproved, exempt or link-less rules say nothing", async () => {
  const db = fakeDb({
    entry_forms: [rule({ status: "draft" }), rule({ name: "No link", official_url: "" }), rule({ name: "Exempt", exempt_nationalities: ["US"] })],
    visa_requirements: [],
  });
  assertEquals(await formsFor(db, { country: "PH", passport: "US", direction: "entry" }), []);
  // Own country: nothing.
  assertEquals(await formsFor(fakeDb({ entry_forms: [rule({ country_code: "US" })] }), { country: "US", passport: "US", direction: "entry" }), []);
});

Deno.test("entry forms: official link check", () => {
  assertEquals(isOfficialUrl("https://etravel.gov.ph/"), true);
  assertEquals(isOfficialUrl(""), false);
  assertEquals(isOfficialUrl(null), false);
  assertEquals(isOfficialUrl("not a url"), false);
});
