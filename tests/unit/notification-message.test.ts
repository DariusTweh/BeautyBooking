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
