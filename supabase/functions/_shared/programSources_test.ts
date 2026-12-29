import { assert, assertEquals } from "jsr:@std/assert@1";
import { checkSources, factText, opsMessage } from "./programSources.ts";
import { FakeDb } from "./testing/fakeDb.ts";

const page = (hours: string, extra = "") => `<html><head><script>var t=Date.now()</script></head><body>
<div>Cookie banner ${extra}</div><table><tr><td>Checkpoint 1</td><td>${hours}</td></tr></table>
<p>TSA Precheck available during checkpoint hours.</p><div>Current wait 12 min wait</div></body></html>`;

Deno.test("sources: the fingerprint is the fact text, not banners, scripts or live waits", () => {
  assertEquals(factText(page("4:00 am – 8:15 pm", "v1")), factText(page("4:00 am – 8:15 pm", "v2")));
  assert(factText(page("4:00 am – 8:15 pm")) !== factText(page("4:30 am – 8:15 pm")), "an hours change is a change");
  assert(!factText(page("4:00 am – 8:15 pm")).includes("12 min wait"));
});

Deno.test("sources: first check records, a change is flagged, a block is reported (and never retried around)", async () => {
  const url = "https://www.example-airport.com/security";
  const db = new FakeDb({ program_sources: [{ url, dataset: "security_checkpoints", fingerprint: null }] });
  let html = page("4:00 am – 8:15 pm"), status = 200;
  const f = (() => Promise.resolve(new Response(html, { status }))) as typeof fetch;
  const r1 = await checkSources(db, f);
  assertEquals([r1[0].first, r1[0].changed], [true, false]);
  assertEquals(opsMessage(r1), null);
  html = page("4:30 am – 8:15 pm");
  const r2 = await checkSources(db, f);
  assert(r2[0].changed);
  assert(opsMessage(r2)!.includes("example-airport.com"), opsMessage(r2)!);
  status = 403;
  const r3 = await checkSources(db, f);
  assertEquals(r3[0].error, "HTTP 403");
  assert(opsMessage(r3)!.includes("Couldn't read"));
});
