import { assertEquals } from "jsr:@std/assert@1";
import { classify, isFailure, PLACE_ID } from "./placesLog.ts";

Deno.test("places: error categories", () => {
  assertEquals(classify("autocomplete", "OK"), "ok");
  assertEquals(classify("autocomplete", "ZERO_RESULTS"), "zero_results");
  assertEquals(classify("details", "INVALID_REQUEST", "Invalid request. Invalid 'placeid' parameter."), "bad_place_id");
  assertEquals(classify("details", "NOT_FOUND"), "bad_place_id");
  assertEquals(classify("autocomplete", "INVALID_REQUEST", "Invalid session token"), "invalid_session");
  assertEquals(classify("autocomplete", "OVER_QUERY_LIMIT"), "quota");
  assertEquals(classify("autocomplete", "REQUEST_DENIED", "You must enable Billing on the Google Cloud Project"), "quota");
  assertEquals(classify("autocomplete", "REQUEST_DENIED", "This IP, site or mobile application is not authorized to use this API key."), "key_restriction");
  assertEquals(classify("details", "TIMEOUT"), "timeout");
  assertEquals(classify("details", "UNKNOWN_ERROR"), "other");
  assertEquals([isFailure("ok"), isFailure("zero_results"), isFailure("timeout")], [false, false, true]);
  assertEquals([PLACE_ID.test("ChIJs5ydyTiuEmsR0fRSlU0C7k0"), PLACE_ID.test("abc"), PLACE_ID.test("ChIJ<script>xxxxxxxx")], [true, false, false]);
});
