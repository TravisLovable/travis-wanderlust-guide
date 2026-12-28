import { assertEquals } from "jsr:@std/assert@1";
import { clean } from "./groundLive.ts";

Deno.test("clean cuts at a word boundary, never mid-word", () => {
  assertEquals(clean("G20 Leaders' Summit – National Special Security Event", 50), "G20 Leaders' Summit – National Special Security");
  assertEquals(clean("motorcade-driven road closures, checkpoints, security perimeters across Miami-Dade County", 80),
    "motorcade-driven road closures, checkpoints, security perimeters");
  assertEquals(clean("G20 summit in Doral", 40), "G20 summit in Doral");
});
