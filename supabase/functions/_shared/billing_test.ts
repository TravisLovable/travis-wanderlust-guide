import { assertEquals } from "jsr:@std/assert@1";
import { rowFromSubscriber, statusFromEvent } from "./billing.ts";

const NOW = Date.parse("2027-01-10T00:00:00Z");
const U = "11111111-1111-4111-8111-111111111111";
const sub = (s: Record<string, unknown>, exp = "2027-02-10T00:00:00Z") => ({
  entitlements: { travis: { product_identifier: "travis_annual", expires_date: exp } },
  subscriptions: { travis_annual: { expires_date: exp, period_type: "normal", store: "app_store", ...s } },
});

Deno.test("rowFromSubscriber: trial, cancelled, billing issue, expired, refunded, never subscribed", () => {
  assertEquals(rowFromSubscriber(U, sub({ period_type: "trial" }), NOW)?.status, "active");
  assertEquals(rowFromSubscriber(U, sub({ period_type: "trial" }), NOW)?.is_trial, true);
  assertEquals(rowFromSubscriber(U, sub({ unsubscribe_detected_at: "2027-01-05T00:00:00Z" }), NOW)?.status, "cancelled");
  assertEquals(rowFromSubscriber(U, sub({ billing_issues_detected_at: "2027-01-09T00:00:00Z" }), NOW)?.status, "billing_issue");
  assertEquals(rowFromSubscriber(U, sub({}, "2027-01-01T00:00:00Z"), NOW)?.status, "expired");
  assertEquals(rowFromSubscriber(U, sub({ refunded_at: "2027-01-09T00:00:00Z" }), NOW)?.status, "refunded");
  assertEquals(rowFromSubscriber(U, { entitlements: {}, subscriptions: {} }, NOW), null);
});

Deno.test("statusFromEvent", () => {
  const exp = NOW + 86400_000;
  assertEquals(statusFromEvent({ type: "INITIAL_PURCHASE", expiration_at_ms: exp }, NOW), "active");
  assertEquals(statusFromEvent({ type: "CANCELLATION", expiration_at_ms: exp, cancel_reason: "UNSUBSCRIBE" }, NOW), "cancelled");
  assertEquals(statusFromEvent({ type: "CANCELLATION", expiration_at_ms: exp, cancel_reason: "CUSTOMER_SUPPORT" }, NOW), "refunded");
  assertEquals(statusFromEvent({ type: "BILLING_ISSUE", expiration_at_ms: exp }, NOW), "billing_issue");
  assertEquals(statusFromEvent({ type: "EXPIRATION", expiration_at_ms: NOW - 1 }, NOW), "expired");
  assertEquals(statusFromEvent({ type: "TRANSFER" }, NOW), null);
});
