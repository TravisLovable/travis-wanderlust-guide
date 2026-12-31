import { assertEquals } from "jsr:@std/assert@1";
import { checkEmail, sendErrorMessage, suggestEmail } from "./emailCheck.ts";

Deno.test("typos get a suggestion: name@gmai → name@gmail.com", () => {
  assertEquals(suggestEmail("name@gmai"), "name@gmail.com");
  assertEquals(suggestEmail("name@gmial.com"), "name@gmail.com");
  assertEquals(suggestEmail("name@gmail.con"), "name@gmail.com");
  assertEquals(suggestEmail("name@yaho.com"), "name@yahoo.com");
  assertEquals(suggestEmail("name@hotmial.co.uk"), "name@hotmail.co.uk");
  assertEquals(suggestEmail("Name@Outlok.com"), "name@outlook.com");
});

Deno.test("correct or unknown domains get no suggestion", () => {
  assertEquals(suggestEmail("name@gmail.com"), null);
  assertEquals(suggestEmail("name@mycompany.io"), null);
  assertEquals(suggestEmail("name@"), null);
  assertEquals(suggestEmail("name"), null);
});

Deno.test("incomplete address: a clear message (and a fix when it's a typo)", () => {
  assertEquals(checkEmail("name@gmai"), { ok: false, message: "That email address isn't complete. Check it and try again.", suggestion: "name@gmail.com" });
  assertEquals(checkEmail("name@gmail.com").ok, true);
  assertEquals(checkEmail("").message, null);
});

Deno.test("send errors: never 'Error sending confirmation email'", () => {
  const m = sendErrorMessage({ message: "Error sending confirmation email", status: 500 }, "name@gmial.com");
  assertEquals(m, "We couldn't send a code to name@gmial.com. Did you mean name@gmail.com?");
  assertEquals(sendErrorMessage({ message: "Error sending confirmation email" }, "a@b.io"), "We couldn't send a code to a@b.io. Check the address and try again.");
  assertEquals(sendErrorMessage({ status: 429, message: "x" }, "a@b.io"), "Too many codes requested. Wait a minute, then try again.");
  assertEquals(sendErrorMessage({ message: "Unable to validate email address: invalid format" }, "a@b"), "That email address doesn't look right. Check it and try again.");
});
