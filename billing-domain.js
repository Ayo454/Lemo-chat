const crypto = require("node:crypto");
const {
  getCountries,
  getCountryCallingCode,
  parsePhoneNumberFromString
} = require("libphonenumber-js/max");

const FREE_MESSAGE_LIMIT = 500;
const PAID_MESSAGE_LIMIT = 2500;
const PAYSTACK_CURRENCY_CODES = new Set(["NGN", "USD", "GHS", "ZAR", "KES"]);

function getCountryOptions() {
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  return getCountries().map((code) => ({
    code,
    name: names.of(code),
    callingCode: `+${getCountryCallingCode(code)}`
  })).sort((a, b) => a.name.localeCompare(b.name));
}

function isSupportedCountryCode(value) {
  return typeof value === "string" && getCountries().includes(value);
}

function parseAccountPhone(value, countryCode) {
  if (!isSupportedCountryCode(countryCode)) return null;
  const normalized = String(value || "").replace(/[()\s.-]/g, "");
  const parsed = parsePhoneNumberFromString(normalized, countryCode);
  if (!parsed || !parsed.isValid() || parsed.country !== countryCode) return null;
  return parsed.number;
}

function normalizePhoneForLookup(value, defaultCountryCode, accountPhone) {
  if (typeof value !== "string" || value.length > 80) return null;
  const normalized = value.trim().replace(/[()\s.-]/g, "");
  const countryCode = isSupportedCountryCode(defaultCountryCode)
    ? defaultCountryCode
    : typeof accountPhone === "string"
      ? parsePhoneNumberFromString(accountPhone)?.country
      : undefined;
  const parsed = normalized.startsWith("+")
    ? parsePhoneNumberFromString(normalized)
    : countryCode
      ? parsePhoneNumberFromString(normalized, countryCode)
      : null;
  return parsed?.isValid() ? parsed.number : null;
}

function parseInternationalPhone(value, countryCode) {
  const normalized = String(value || "").replace(/[()\s.-]/g, "");
  if (!normalized.startsWith("+")) return null;
  const parsed = parsePhoneNumberFromString(normalized);
  if (!parsed || !parsed.isValid() || parsed.country !== countryCode) return null;
  return parsed;
}

function getCurrentMonthStart(timestamp = Date.now()) {
  const date = new Date(timestamp);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

function getMessageQuota(used, subscriptionExpiresAt, timestamp = Date.now()) {
  const paid = Number(subscriptionExpiresAt || 0) > timestamp;
  const limit = paid ? PAID_MESSAGE_LIMIT : FREE_MESSAGE_LIMIT;
  const sent = Number(used);
  return {
    plan: paid ? "plus" : "free",
    sent,
    limit,
    remaining: Math.max(0, limit - sent),
    periodStartsAt: getCurrentMonthStart(timestamp),
    subscriptionExpiresAt: subscriptionExpiresAt || null
  };
}

function getAmountMinor(value) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) return null;
  const amountMinor = Math.round(amount * 100);
  return Number.isSafeInteger(amountMinor) && amountMinor > 0 ? amountMinor : null;
}

function validCurrency(value) {
  return typeof value === "string" && PAYSTACK_CURRENCY_CODES.has(value.toUpperCase())
    ? value.toUpperCase()
    : null;
}

function verifyPaystackSignature(secret, rawBody, supplied) {
  if (!secret || !rawBody || !supplied) return false;
  const expected = crypto.createHmac("sha512", secret).update(rawBody).digest("hex");
  const suppliedBuffer = Buffer.from(supplied, "hex");
  const expectedBuffer = Buffer.from(expected, "hex");
  return suppliedBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(suppliedBuffer, expectedBuffer);
}

module.exports = {
  FREE_MESSAGE_LIMIT,
  PAID_MESSAGE_LIMIT,
  PAYSTACK_CURRENCY_CODES,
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
};
