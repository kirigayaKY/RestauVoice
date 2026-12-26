import assert from "node:assert/strict";
import test from "node:test";
import { isWithinReminderWindow, nextAllowedReminderTime } from "../src/lib/reminder-policy";

test("keeps a reminder inside the restaurant's local calling window", () => {
  const allowed = new Date("2026-12-26T10:00:00.000Z");
  assert.equal(isWithinReminderWindow(allowed, "Africa/Abidjan", 8, 20), true);

  const outside = new Date("2026-12-26T20:00:00.000Z");
  assert.equal(isWithinReminderWindow(outside, "Africa/Abidjan", 8, 20), false);
});

test("defers a late reminder to the next allowed local time", () => {
  const late = new Date("2026-12-26T22:15:00.000Z");
  const next = nextAllowedReminderTime(late, "Africa/Abidjan", 8, 20);
  assert.equal(next.toISOString(), "2026-12-27T08:00:00.000Z");
});
