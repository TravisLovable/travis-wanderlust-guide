import { assertEquals } from "jsr:@std/assert@1";
import { conditionText, spanText } from "./formWindow.ts";

Deno.test("window in days when it's whole days", () => {
  assertEquals(spanText(168), "7 days");
  assertEquals(spanText(72), "3 days");
  assertEquals(spanText(48), "2 days");
  assertEquals(spanText(24), "24 hours");
  assertEquals(spanText(36), "36 hours");
  assertEquals(spanText(1), "1 hour");
});

Deno.test("air-only condition comes from the data", () => {
  assertEquals(conditionText({ air_only: true }), "by air only");
  assertEquals(conditionText({ air_only: false }), null);
});

Deno.test("the app's copy is identical", async () => {
  const here = await Deno.readTextFile(new URL("./formWindow.ts", import.meta.url));
  const app = await Deno.readTextFile(new URL("../../../src/lib/formWindow.ts", import.meta.url));
  assertEquals(app, here);
});
