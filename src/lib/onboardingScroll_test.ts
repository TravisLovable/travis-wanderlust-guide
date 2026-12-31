import { assertEquals } from "jsr:@std/assert@1";
import { listRoom } from "./onboardingScroll.ts";

Deno.test("list fits above the keyboard", () => {
  // iPhone SE, keyboard up: visible area ends at 409pt; field bottom at 180pt.
  assertEquals(listRoom({ viewportBottom: 409, fieldBottom: 180 }), { height: 217, scrollUp: false });
  // No keyboard: capped at 300.
  assertEquals(listRoom({ viewportBottom: 667, fieldBottom: 180 }).height, 300);
});

Deno.test("field low on the screen: scroll it up so the list has room", () => {
  assertEquals(listRoom({ viewportBottom: 409, fieldBottom: 330 }).scrollUp, true);
});
