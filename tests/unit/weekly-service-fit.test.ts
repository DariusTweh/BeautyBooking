import assert from "node:assert/strict";
import { test } from "node:test";
import { weeklyServiceFit } from "../../src/lib/weekly-service-fit.ts";

test("weekly fit accounts for the buffer, quarter-hour starts and separate openings", () => {
  assert.deepEqual(weeklyServiceFit([
    { weekday: 1, opens: 541, closes: 615 },
    { weekday: 1, opens: 630, closes: 690 },
  ], [
    { duration_minutes: 45, buffer_minutes: 15 },
    { duration_minutes: 60, buffer_minutes: 15 },
  ]), [true, false]);
});

test("weekly fit joins contiguous overnight openings across the week boundary", () => {
  assert.deepEqual(weeklyServiceFit([
    { weekday: 6, opens: 1380, closes: 1470 },
    { weekday: 0, opens: 30, closes: 120 },
  ], [
    { duration_minutes: 165, buffer_minutes: 15 },
    { duration_minutes: 180, buffer_minutes: 15 },
  ]), [true, false]);
});
