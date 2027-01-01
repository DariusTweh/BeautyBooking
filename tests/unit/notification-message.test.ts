import { strict as assert } from "node:assert";
import { test } from "node:test";
import { messageFor } from "../../src/lib/notification-message.ts";

test("quote notification links the recipient to their appointment", () => {
  const booking = "ef0b334d-7655-4d9b-9815-5814db27eb87";
  const site = "https://booking.example";
  const message = messageFor({ purpose: "modification", payload: { kind: "quoted", booking_id: booking } }, site);
  assert.ok(message.text.includes(`${site}/bookings/${booking}`));
  assert.ok(message.html.includes(`href="${site}/bookings/${booking}"`));
  assert.ok(message.text.includes("pay any required deposit"));
});

test("a quote notification does not link to an unvalidated booking ID", () => {
  const message = messageFor({ purpose: "modification", payload: { kind: "quoted", booking_id: "https://example.test" } }, "https://booking.example");
  assert.ok(!message.html.includes("href="));
});

test("a group invitation links to the private join route and rejects invalid tokens", () => {
  const token = "ab".repeat(32);
  const origin = "https://booking.example";
  const invite = (value: string) => messageFor({ purpose: "group_invitation", payload: { invite_token: value } }, origin);
  assert.match(invite(token).html, new RegExp(`href="${origin}/groups/join/${token}"`));
  assert.throws(() => invite("https://outside.example"), /unavailable/);
});

test("an unopened balance reminder links to the group with no checkout or charge data", () => {
  const group = "ef0b334d-7655-4d9b-9815-5814db27eb87";
  const reminder = messageFor({ purpose: "group_payment_obligation", payload: { group_event_id: group, phase: "balance" } }, "https://booking.example");
  assert.equal(reminder.subject, "Group appointment balance reminder");
  assert.ok(reminder.text.includes(`https://booking.example/groups/${group}`));
});

test("an opening notice links directly to a current booking with service options", () => {
  const opening = "ef0b334d-7655-4d9b-9815-5814db27eb87";
  const service = "3b47742f-2426-4259-9bac-b012fd899d47";
  const addon = "c0fbe879-754e-4602-ade9-144a3eae1620";
  const message = messageFor({ purpose: "modification", payload: {
    purpose: "slot_recovery", slug: "demo-studio", service_id: service, service_name: "Braids",
    professional_name: "Demo Studio", opening_id: opening, starts_at: "2027-01-06T20:00:00Z",
    local_date: "2027-01-06", timezone: "America/Chicago", options: [addon],
  } }, "https://booking.example");
  const url = new URL(message.text.split(" ").at(-1)!);
  assert.equal(url.pathname, "/book/demo-studio");
  assert.equal(url.searchParams.get("opening"), opening);
  assert.equal(url.searchParams.get("step"), "details");
  assert.deepEqual(url.searchParams.getAll("extra"), [addon]);
  assert.match(message.text, /2:00 PM/);
  assert.match(message.text, /only guaranteed after your booking is confirmed/);
});

test("the professional request email links to the professional appointment detail", () => {
  const booking = "ef0b334d-7655-4d9b-9815-5814db27eb87";
  const message = messageFor({ purpose: "reschedule", payload: {
    booking_id: booking, professional: true, message: "A customer requested a new time.",
  } }, "https://booking.example");
  assert.match(message.text, /A customer requested a new time/);
  assert.ok(message.text.includes(`/pro/appointments/${booking}`));
});
