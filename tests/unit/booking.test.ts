import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, localDate, policyDeadlines, slotTime } from "../../src/lib/booking-format.ts";
import { parseSchedule, safeBookingPath, scheduleWindow } from "../../src/lib/booking-validation.ts";

test("booking continuation keeps the booking date and service and rejects external or unrelated routes", () => {
  const service = "dc5eaf06-8032-4779-a3a3-06109966a7b3";
  assert.equal(
    safeBookingPath(`/book/cedar-studio?date=2027-01-02&service=${service}&next=https://example.test`),
    `/book/cedar-studio?service=${service}&date=2027-01-02`,
  );
  const token = "da".repeat(32);
  assert.equal(safeBookingPath(`/invite/${token}`), `/invite/${token}`);
  assert.equal(safeBookingPath(`/groups/join/${token}`), `/groups/join/${token}`);
  assert.equal(safeBookingPath("/groups/new/cedar-studio?private=1"), "/groups/new/cedar-studio?private=1");
  for (const path of ["/account", "https://example.test/book/a", "//example.test", "/book/..", `/invite/${token}?other=1`,
    `/groups/join/${token}?next=https://example.test`, "/groups/new/%2e%2e", "/groups/other/cedar-studio"]) {
    assert.equal(safeBookingPath(path), null);
  }
});

test("schedule windows express overnight hours and reject inverted or longer-than-one-day ranges", () => {
  assert.deepEqual(scheduleWindow({ opens: 1320, closes: 120, overnight: "on" }), { opens: 1320, closes: 1560 });
  assert.deepEqual(scheduleWindow({ opens: 0, closes: 0, overnight: "on" }), { opens: 0, closes: 1440 });
  assert.equal(scheduleWindow({ opens: 1320, closes: 120 }), null);
  assert.equal(scheduleWindow({ opens: 0, closes: 600, overnight: "on" }), null);
  const invalid = new FormData();
  for (const [name, value] of Object.entries({ operation: "override", day: "2027-05-33", opens: "22:00", closes: "02:00" })) {
    invalid.append(name, value);
  }
  assert.equal(parseSchedule(invalid).success, false);
});

test("business-local dates differ from UTC and repeated DST slots have different labels", () => {
  assert.equal(localDate("2026-03-08T03:00:00Z", "America/Chicago"), "2026-03-07");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(slotTime("2026-11-01T06:30:00Z", "America/Chicago"), "1:30 AM CDT");
  assert.equal(slotTime("2026-11-01T07:30:00Z", "America/Chicago"), "1:30 AM CST");
});

test("policy deadlines use elapsed hours and display the appointment timezone across daylight saving", () => {
  const [deadline] = policyDeadlines({ cancellation_hours:24 }, "2026-11-01T18:00:00Z", "America/Chicago");
  assert.equal(deadline.label, "Cancellation cutoff");
  assert.match(deadline.time, /Oct 31.*1:00 PM CDT/);
});
