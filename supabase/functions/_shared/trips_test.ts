import { assertEquals } from "jsr:@std/assert@1";
import { PAUSE_RE, RESUME_RE } from "./trips.ts";

Deno.test("pause by text: phrasings", () => {
  const place = (t: string) => t.match(PAUSE_RE)?.[2] ?? null;
  assertEquals(place("stop watching Lisbon"), "Lisbon");
  assertEquals(place("Stop watching my Lisbon trip."), "Lisbon");
  assertEquals(place("pause monitoring the Barranquilla trip"), "Barranquilla");
  assertEquals(place("please stop tracking Cape Town"), "Cape Town");
  assertEquals(place("stop alerts for Tokyo!"), "Tokyo");
  assertEquals(place("STOP"), null);
  assertEquals(place("stop"), null);
  assertEquals(place("what should I stop packing for Lisbon"), null);
});

Deno.test("resume by text: phrasings", () => {
  const place = (t: string) => t.match(RESUME_RE)?.[1] ?? null;
  assertEquals(place("resume watching Lisbon"), "Lisbon");
  assertEquals(place("start watching my Lisbon trip again"), "Lisbon");
  assertEquals(place("unpause monitoring Cape Town"), "Cape Town");
  assertEquals(place("START"), null);
});
