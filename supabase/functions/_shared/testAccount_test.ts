import { assertEquals } from "jsr:@std/assert@1";
import { authUid, isTestUser } from "./testAccount.ts";

const jwt = (payload: unknown) => `Bearer x.${btoa(JSON.stringify(payload)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_")}.y`;
const fakeDb = (row: unknown) => ({
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: row, error: null }) }) }) }),
});

Deno.test("signed-in user id only for authenticated tokens", () => {
  assertEquals(authUid(jwt({ role: "authenticated", sub: "u1" })), "u1");
  assertEquals(authUid(jwt({ role: "anon" })), null);
  assertEquals(authUid(null), null);
  assertEquals(authUid("Bearer nonsense"), null);
});

Deno.test("only accounts marked is_test are test accounts", async () => {
  assertEquals(await isTestUser(fakeDb({ is_test: true }), "u1"), true);
  assertEquals(await isTestUser(fakeDb({ is_test: false }), "u1"), false);
  assertEquals(await isTestUser(fakeDb(null), "u1"), false);
  assertEquals(await isTestUser(fakeDb({ is_test: true }), null), false);
  const broken = { from: () => { throw new Error("down"); } };
  assertEquals(await isTestUser(broken, "u1"), false);
});
