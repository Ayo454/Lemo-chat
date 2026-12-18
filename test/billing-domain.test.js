const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const {
  FREE_MESSAGE_LIMIT,
  PAID_MESSAGE_LIMIT,
  getCountryOptions,
  isSupportedCountryCode,
  parseAccountPhone,
  normalizePhoneForLookup,
  parseInternationalPhone,
  getCurrentMonthStart,
  getMessageQuota,
  getAmountMinor,
  validCurrency,
  verifyPaystackSignature
} = require("../billing-domain");

test("country choices include calling codes and require supported region codes", () => {
  const nigeria = getCountryOptions().find((country) => country.code === "NG");
  assert.deepEqual(nigeria, { code: "NG", name: "Nigeria", callingCode: "+234" });
  assert.equal(isSupportedCountryCode("NG"), true);
  assert.equal(isSupportedCountryCode("ZZ"), false);
});

test("account phone is accepted only when valid for its selected country", () => {
  assert.equal(parseAccountPhone("+2348031234567", "NG"), "+2348031234567");
  assert.equal(parseAccountPhone("+14155552671", "NG"), null);
  assert.equal(parseAccountPhone("+14155552671", "US"), "+14155552671");
  assert.equal(parseAccountPhone("not a number", "US"), null);
});

test("phone lookup normalizes local numbers and accepts international contacts", () => {
  assert.equal(normalizePhoneForLookup("0803 123 4567", "NG"), "+2348031234567");
  assert.equal(normalizePhoneForLookup("+1 (415) 555-2671", "NG"), "+14155552671");
  assert.equal(normalizePhoneForLookup("not a number", "NG"), null);
  assert.equal(normalizePhoneForLookup("08031234567", "ZZ"), null);
  assert.equal(normalizePhoneForLookup("08031234567", null, "+2348031234567"), "+2348031234567");
});

test("admin phone inventory requires a valid E.164 number matching selected country", () => {
  assert.equal(parseInternationalPhone("+14155552671", "US").number, "+14155552671");
  assert.equal(parseInternationalPhone("+14155552671", "NG"), null);
  assert.equal(parseInternationalPhone("4155552671", "US"), null);
});

test("message usage resets at the UTC calendar month and applies paid allowance only when active", () => {
  const timestamp = Date.UTC(2026, 11, 17, 10);
  assert.equal(getCurrentMonthStart(timestamp), Date.UTC(2026, 11, 1));
  assert.deepEqual(getMessageQuota(499, null, timestamp), {
    plan: "free",
    sent: 499,
    limit: FREE_MESSAGE_LIMIT,
    remaining: 1,
    periodStartsAt: Date.UTC(2026, 11, 1),
    subscriptionExpiresAt: null
  });
  assert.equal(getMessageQuota(2500, timestamp + 1, timestamp).remaining, 0);
  assert.equal(getMessageQuota(2500, timestamp, timestamp).plan, "free");
  assert.equal(getMessageQuota(600, timestamp + 1, timestamp).limit, PAID_MESSAGE_LIMIT);
});

test("prices are converted to minor units and only supported currencies pass", () => {
  assert.equal(getAmountMinor("1200.50"), 120050);
  assert.equal(getAmountMinor("0.001"), null);
  assert.equal(getAmountMinor("-10"), null);
  assert.equal(getAmountMinor("not a price"), null);
  assert.equal(validCurrency("ngn"), "NGN");
  assert.equal(validCurrency("EUR"), null);
});

test("Paystack signatures are checked against the exact raw request body", () => {
  const secret = "test-secret";
  const body = Buffer.from('{"event":"charge.success"}');
  const signature = crypto.createHmac("sha512", secret).update(body).digest("hex");
  assert.equal(verifyPaystackSignature(secret, body, signature), true);
  assert.equal(verifyPaystackSignature(secret, body, `${signature.slice(0, -2)}00`), false);
  assert.equal(verifyPaystackSignature("", body, signature), false);
});
