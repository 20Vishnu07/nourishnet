import assert from "node:assert/strict";
import test from "node:test";
import {
  buildGoogleMapsDirectionsUrl,
  buildWhatsAppHandoffUrl,
  formatExpiryCountdown,
  normalizeWhatsAppDigits,
} from "../src/utils/handoff.ts";

test("buildGoogleMapsDirectionsUrl builds destination query URL", () => {
  assert.equal(
    buildGoogleMapsDirectionsUrl(13.0827, 80.2707),
    "https://www.google.com/maps/dir/?api=1&destination=13.0827,80.2707",
  );
});

test("normalizeWhatsAppDigits handles 10-digit, 0-prefixed, formatted, and invalid numbers", () => {
  const cases = [
    ["9876543210", "919876543210"],
    ["09876543210", "919876543210"],
    ["+91 98765-43210", "919876543210"],
    ["14155552671", "14155552671"],
    ["12345", null],
    ["", null],
    [null, null],
  ];

  for (const [input, expected] of cases) {
    assert.equal(normalizeWhatsAppDigits(input), expected);
  }
});

test("formatExpiryCountdown formats expired, sub-minute, <1h, >=1h, and naive UTC timestamps", () => {
  const nowMs = Date.parse("2026-12-17T10:00:00.000Z");

  assert.deepEqual(formatExpiryCountdown("2026-12-17T10:00:00.000Z", nowMs), {
    label: "Expired",
    urgent: true,
    expired: true,
    minutesLeft: 0,
  });
  assert.deepEqual(formatExpiryCountdown("2026-12-17T09:59:00.000Z", nowMs), {
    label: "Expired",
    urgent: true,
    expired: true,
    minutesLeft: 0,
  });
  assert.deepEqual(formatExpiryCountdown("2026-12-17T10:00:30.000Z", nowMs), {
    label: "< 1m left",
    urgent: true,
    expired: false,
    minutesLeft: 1,
  });
  assert.deepEqual(formatExpiryCountdown("2026-12-17T10:45:00.000Z", nowMs), {
    label: "45m left",
    urgent: true,
    expired: false,
    minutesLeft: 45,
  });
  assert.deepEqual(formatExpiryCountdown("2026-12-17T11:30:00.000Z", nowMs), {
    label: "1h 30m left",
    urgent: true,
    expired: false,
    minutesLeft: 90,
  });
  assert.deepEqual(formatExpiryCountdown("2026-12-17T13:00:00", nowMs), {
    label: "3h left",
    urgent: false,
    expired: false,
    minutesLeft: 180,
  });
  assert.deepEqual(formatExpiryCountdown("not-a-date", nowMs), {
    label: "--",
    urgent: false,
    expired: false,
    minutesLeft: 999,
  });
});

test("buildWhatsAppHandoffUrl formats wa.me links with Maps URL and optional 4-digit PIN", () => {
  const withPhone = buildWhatsAppHandoffUrl({
    phone: "09876543210",
    foodType: "Veg Biryani",
    quantity: 25,
    unit: "meals",
    lat: 13.0827,
    lng: 80.2707,
    address: "Anna Nagar, Chennai",
    handoffPin: "4821",
    dietaryType: "Veg",
    foodCategory: "Cooked",
    partnerName: "Hope Kitchen",
  });

  assert.ok(withPhone.startsWith("https://wa.me/919876543210?text="));
  const decodedWithPhone = decodeURIComponent(withPhone.split("?text=")[1]);
  assert.ok(decodedWithPhone.includes("25 meals of Veg Biryani (Cooked / Veg)"));
  assert.ok(decodedWithPhone.includes("Anna Nagar, Chennai"));
  assert.ok(
    decodedWithPhone.includes("https://www.google.com/maps/dir/?api=1&destination=13.0827,80.2707"),
  );
  assert.ok(decodedWithPhone.includes("4-Digit Handoff PIN: 4821"));
  assert.ok(decodedWithPhone.includes("Coordinating with: Hope Kitchen"));

  const withoutPhone = buildWhatsAppHandoffUrl({
    phone: null,
    foodType: "Bread Loaves",
    quantity: 10,
    unit: "kg",
    lat: 12.9716,
    lng: 77.5946,
  });

  assert.ok(withoutPhone.startsWith("https://wa.me/?text="));
  const decodedWithoutPhone = decodeURIComponent(withoutPhone.split("?text=")[1]);
  assert.ok(
    decodedWithoutPhone.includes(
      "https://www.google.com/maps/dir/?api=1&destination=12.9716,77.5946",
    ),
  );
  assert.ok(!decodedWithoutPhone.includes("4-Digit Handoff PIN"));
});
