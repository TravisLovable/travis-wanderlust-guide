import { assertEquals } from "jsr:@std/assert@1";
import { isNonUsE164, parseUsPhone, unformatted } from "./usPhone.ts";

Deno.test("US phone: complete US numbers, typed or pasted any way", () => {
  for (const raw of ["(212) 555-2123", "2125552123", "+1 212 555 2123", "1-212-555-2123", "001 212 555 2123"]) {
    assertEquals(parseUsPhone(raw), { kind: "us", national: "2125552123", e164: "+12125552123" }, raw);
  }
});

Deno.test("US phone: a pasted UK number is non-US, never cut to a different US number", () => {
  assertEquals(parseUsPhone("+44 7700 900123"), { kind: "non_us" });
  assertEquals(parseUsPhone("447700900123"), { kind: "non_us" });
  assertEquals(parseUsPhone("07700 900123"), { kind: "non_us" });
  assertEquals(parseUsPhone("0044 7700 900123"), { kind: "non_us" });
});

Deno.test("US phone: other countries and impossible US numbers are non-US", () => {
  assertEquals(parseUsPhone("+33 6 12 34 56 78").kind, "non_us");
  assertEquals(parseUsPhone("+49 151 23456789").kind, "non_us");
  // Area code or exchange starting 0/1 doesn't exist in North America.
  assertEquals(parseUsPhone("+1 112 555 2123").kind, "non_us");
  assertEquals(parseUsPhone("2121552123").kind, "non_us");
});

Deno.test("US phone: still typing and empty", () => {
  assertEquals(parseUsPhone(""), { kind: "empty" });
  assertEquals(parseUsPhone("212"), { kind: "partial", national: "212" });
  assertEquals(parseUsPhone("+1 212"), { kind: "partial", national: "212" });
  // Starting with the country code: no warning while typing.
  assertEquals(parseUsPhone("1"), { kind: "partial", national: "" });
  assertEquals(parseUsPhone("1212"), { kind: "partial", national: "212" });
});

Deno.test("US phone: stored numbers from before the rule", () => {
  assertEquals(isNonUsE164("+447700900123"), true);
  assertEquals(isNonUsE164("+12125552123"), false);
  assertEquals(isNonUsE164(null), false);
});

Deno.test("US phone: a non-US number loses the US grouping it picked up while typing", () => {
  assertEquals(unformatted("(447) 700-900123"), "447700900123");
  assertEquals(unformatted("+44 7700 900123"), "+447700900123");
  assertEquals(parseUsPhone("(447) 700-900123").kind, "non_us");
});
