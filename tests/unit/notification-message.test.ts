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
