import assert from "node:assert/strict";
import { test } from "node:test";
import { businessInput, hasAllowedImageSignature, lookup, registration, serviceInput, slug } from "../../src/lib/validation.ts";

const business = {
  name: "Nu Style", professional_name: "A Nunez", slug: "nu-style",
  city: "Las Vegas", region: "NV", timezone: "America/Los_Angeles", bio: "", visibility: "public",
};
const service = {
  name: "Twists", description: "", duration_minutes: "90", labor_cents: "99.09",
  materials_cents: "3.5", active: "true", booking_mode: "request",
};

test("booking slugs are trimmed, case-sensitive URL segments", () => {
  assert.equal(slug.parse(" nu-style "), "nu-style");
  for (const value of ["a", "-start", "two--hyphens", "upperCase", "../path", "bad/name", "x".repeat(65)]) {
    assert.equal(slug.safeParse(value).success, false, value);
  }
});

test("visibility and IANA timezone are validated on the server", () => {
  for (const visibility of ["public", "invite_only", "marketplace_opt_in"]) {
    assert.equal(businessInput.safeParse({ ...business, visibility }).success, true);
  }
  assert.equal(businessInput.safeParse({ ...business, timezone: "Pacific/Fiction" }).success, false);
  assert.equal(businessInput.safeParse({ ...business, visibility: "everyone" }).success, false);
});

test("currency conversion uses decimal digits and whole cents", () => {
  const result = serviceInput.parse(service);
  assert.equal(result.labor_cents, 9909);
  assert.equal(result.materials_cents, 350);
  assert.equal(result.duration_minutes, 90);
  assert.equal(result.active, true);
  assert.equal(serviceInput.parse({ ...service, labor_cents: "0" }).labor_cents, 0);
  assert.equal(serviceInput.parse({ ...service, labor_cents: "99999.99" }).labor_cents, 9999999);
  for (const value of ["0.001", "1e2", "-0.01", "100000", "", "12."]) {
    assert.equal(serviceInput.safeParse({ ...service, labor_cents: value }).success, false, value);
  }
});

test("service mode, status and duration reject invalid input", () => {
  for (const duration_minutes of ["4", "1441", "3.5", "-1", "5e1", ""]) {
    assert.equal(serviceInput.safeParse({ ...service, duration_minutes }).success, false, duration_minutes);
  }
  assert.equal(serviceInput.safeParse({ ...service, active: "1" }).success, false);
  assert.equal(serviceInput.safeParse({ ...service, booking_mode: "other" }).success, false);
  assert.equal(serviceInput.parse({ ...service, active: "false", booking_mode: "instant" }).active, false);
});

test("lookup preserves punctuation and accepts only one bounded name", () => {
  assert.equal(lookup.parse("  Ola's Hair (NV)  "), "Ola's Hair (NV)");
  for (const value of [["A", "B"], "", " ", "A".repeat(101)]) assert.equal(lookup.safeParse(value).success, false);
});

test("registration requires a valid email and a 12-character password", () => {
  assert.equal(registration.safeParse({ email: "test@example.test", password: "a-long-password" }).success, true);
  assert.equal(registration.safeParse({ email: "invalid", password: "a-long-password" }).success, false);
  assert.equal(registration.safeParse({ email: "test@example.test", password: "short" }).success, false);
});

test("attachment validation checks file signatures, not only browser MIME labels", () => {
  assert.equal(hasAllowedImageSignature("image/png", new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])), true);
  assert.equal(hasAllowedImageSignature("image/jpeg", new Uint8Array([0xff,0xd8,0xff,0xe0])), true);
  assert.equal(hasAllowedImageSignature("image/png", new Uint8Array([0xff,0xd8,0xff])), false);
  assert.equal(hasAllowedImageSignature("image/svg+xml", new Uint8Array([0x3c,0x73,0x76])), false);
});
