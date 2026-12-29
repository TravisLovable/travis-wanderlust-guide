import { assert, assertEquals } from "jsr:@std/assert@1";
import { type GoldenEvent, replay } from "./replay.ts";
import { headlineProblems } from "../groundHeadline.ts";

const dir = new URL("./events/", import.meta.url);
const events = [...Deno.readDirSync(dir)].filter((f) => f.name.endsWith(".json")).map((f) => f.name).sort();

Deno.test("golden events: at least the two reported ones", () => {
  assert(events.includes("mia-2026-12-28.json") && events.includes("g20-miami-2026-12-14.json"), events.join(", "));
});

for (const file of events) {
  const ev = JSON.parse(Deno.readTextFileSync(new URL(file, dir))) as GoldenEvent;
  Deno.test({
    name: `golden: ${ev.name}`,
    // Paced AeroDataBox calls and timers can outlive a replay that's done.
    sanitizeOps: false, sanitizeResources: false,
    fn: async () => {
      const { headlines, live, stops } = await replay(ev);
      const shown = headlines.join("\n");
      for (const e of ev.expect.ground) {
        assert(headlines.some((h) => new RegExp(e.match).test(h)), `missed (${e.why}): /${e.match}/\nGround showed:\n${shown || "(nothing)"}`);
      }
      for (const n of ev.expect.not ?? []) {
        assert(!headlines.some((h) => new RegExp(n).test(h)), `shown but shouldn't be: /${n}/\nGround showed:\n${shown}`);
      }
      for (const n of ev.expect.not_on ?? []) {
        const bad = live.items.find((i) => i.when.includes(n.when) && new RegExp(n.match).test(i.headline));
        assert(!bad, `shown ${n.when} but shouldn't be: ${bad?.when} | ${bad?.headline}`);
      }
      for (const [iata, floor] of Object.entries(ev.expect.floors ?? {})) {
        const got = live.airport_counts?.[iata];
        assert(got?.floor === floor, `${iata}: the floor should be ${floor}, was ${got?.floor ?? "not reached"} (${JSON.stringify(got)})`);
      }
      // Every headline in Travis's format: no repeated place, no parentheses or "(broader context)".
      const places = [...new Set(stops.flatMap((s) => [s.city, ...(s.airports ?? []).map((a) => a.match(/\(([A-Z]{3})\)/)?.[1] ?? "")]))];
      for (const i of live.items) {
        for (const h of [i.headline, i.short]) assertEquals(headlineProblems(h, places), [], h);
      }
    },
  });
}
