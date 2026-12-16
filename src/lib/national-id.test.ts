import assert from "node:assert/strict";
import { test } from "node:test";
import { isNationalId, normaliseNationalId } from "./national-id";

test("spaces and dashes are removed", () => {
  assert.equal(normaliseNationalId(" 1-2345-67890-12-1 "), "1234567890121");
});

test("a number with the right check digit is accepted", () => {
  assert.equal(isNationalId("1234567890121"), true);
});

test("a mistyped digit or two swapped digits are refused", () => {
  assert.equal(isNationalId("1234567890122"), false);
  assert.equal(isNationalId("1234567890211"), false);
});

test("anything but 13 digits is refused", () => {
  for (const value of ["", "123456789012", "12345678901211", "12345678901a1"]) {
    assert.equal(isNationalId(value), false);
  }
});

test("numbers outside the civil registry only need 13 digits", () => {
  assert.equal(isNationalId("0000000000001"), true);
  assert.equal(isNationalId("9000000000005"), true);
});
