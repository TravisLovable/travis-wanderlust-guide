import { assert } from "jsr:@std/assert@1";
import { type GoldenEvent, replay } from "./replay.ts";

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
      const { headlines } = await replay(ev);
      const shown = headlines.join("\n");
      for (const e of ev.expect.ground) {
        assert(headlines.some((h) => new RegExp(e.match).test(h)), `missed (${e.why}): /${e.match}/\nGround showed:\n${shown || "(nothing)"}`);
      }
      for (const n of ev.expect.not ?? []) {
        assert(!headlines.some((h) => new RegExp(n).test(h)), `shown but shouldn't be: /${n}/\nGround showed:\n${shown}`);
      }
    },
  });
}
