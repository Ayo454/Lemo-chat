require("dotenv").config();

const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const bcrypt = require("bcryptjs");
const db = require("./database");
const express = require("express");
const helmet = require("helmet");
const { Server } = require("socket.io");
const {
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
} = require("./billing-domain");

const ROOT = __dirname;
const DEFAULT_FRONTEND_ORIGIN = "https://lemochat.netlify.app";
const HTML_PAGE_NAMES = new Set(
  fs.readdirSync(ROOT)
    .filter((name) => /^[a-z0-9-]+\.html$/i.test(name))
    .map((name) => name.slice(0, -5).toLowerCase())
);
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "0.0.0.0";
const SESSION_COOKIE = "luma.sid";
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const ADMIN_SESSION_COOKIE = "luma.admin.sid";
const ADMIN_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const MAX_IMAGE_DATA_LENGTH = 7 * 1024 * 1024;
const EMAIL_CODE_TTL_MS = 10 * 60 * 1000;
const EMAIL_CODE_RESEND_MS = 60 * 1000;
const EMAIL_CODE_MAX_ATTEMPTS = 5;
const PAID_PLAN_DAYS = 30;
const PHONE_RENTAL_DAYS = 30;
const STATUS_REACTIONS = new Set(["like", "love", "laugh", "wow", "sad"]);
const ALLOWED_SETTINGS = new Set([
  "enter-to-send",
  "wallpaper",
  "read-receipts",
  "last-seen",
  "status-audience",
  "two-step-preview",
  "security-alerts",
  "message-notifications",
  "group-notifications",
  "status-notifications",
  "sound-notifications"
]);

const app = express();
app.set("trust proxy", 1);
const server = http.createServer(app);
const io = new Server(server, {
  serveClient: true,
  maxHttpBufferSize: 1e6,
  cors: { origin: false }
});

app.disable("x-powered-by");
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:", "blob:"],
      mediaSrc: ["'self'", "blob:"],
      connectSrc: ["'self'", "ws:", "wss:"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"]
    }
  },
  crossOriginEmbedderPolicy: false
}));
app.use(express.json({
  limit: "9mb",
  verify(req, res, buffer) {
    req.rawBody = buffer;
  }
}));

const now = () => Date.now();
const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");
const safeEqual = (left, right) => {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
};
const publicUser = (user) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  phone: user.phone,
  countryCode: user.country_code || null,
  about: user.about,
  avatar: user.avatar_data || null,
  role: user.role
});

function parseCookies(header = "") {
  return header.split(";").reduce((cookies, part) => {
    const separator = part.indexOf("=");
    if (separator < 0) return cookies;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    try {
      cookies[key] = decodeURIComponent(value);
    } catch {
      cookies[key] = "";
    }
    return cookies;
  }, {});
}

async function getUserFromCookieHeader(header) {
  const token = parseCookies(header)[SESSION_COOKIE];
  if (!token || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  const tokenHash = hashToken(token);
  const session = await db.prepare("SELECT user_id, expires_at FROM sessions WHERE token_hash = ?").get(tokenHash);
  if (!session) return null;
  if (session.expires_at <= now()) {
    await db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
    return null;
  }
  const user = await db.prepare("SELECT * FROM users WHERE id = ?").get(session.user_id);
  return user && !user.suspended ? user : null;
}

function adminCredentialsConfigured() {
  return Boolean(ADMIN_EMAIL) && ADMIN_PASSWORD.length >= 12 && ADMIN_PASSWORD.length <= 128;
}

function adminSessionSignature(payload) {
  return crypto.createHmac("sha256", ADMIN_PASSWORD).update(payload).digest("base64url");
}

function getAdminFromCookieHeader(header) {
  if (!adminCredentialsConfigured()) return null;
  const token = parseCookies(header)[ADMIN_SESSION_COOKIE];
  if (!token || token.length > 256 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const [payload, signature] = token.split(".");
  if (!safeEqual(signature, adminSessionSignature(payload))) return null;

  const decoded = Buffer.from(payload, "base64url").toString("utf8");
  const separator = decoded.indexOf(".");
  if (separator < 0) return null;
  const expiresAt = Number(decoded.slice(0, separator));
  const nonce = decoded.slice(separator + 1);
  if (
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= now() ||
    expiresAt > now() + ADMIN_SESSION_TTL_MS + 60_000 ||
    !/^[A-Za-z0-9_-]{43}$/.test(nonce)
  ) return null;
  return { email: ADMIN_EMAIL };
}

function createAdminSession(res) {
  const expiresAt = now() + ADMIN_SESSION_TTL_MS;
  const nonce = crypto.randomBytes(32).toString("base64url");
  const payload = Buffer.from(`${expiresAt}.${nonce}`).toString("base64url");
  const token = `${payload}.${adminSessionSignature(payload)}`;
  const secure = process.env.COOKIE_SECURE === "true" || process.env.NODE_ENV === "production";
  res.setHeader("Set-Cookie", [
    `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.floor(ADMIN_SESSION_TTL_MS / 1000)}`,
    secure ? "Secure" : ""
  ].filter(Boolean).join("; "));
}

function clearAdminSession(res) {
  const secure = process.env.COOKIE_SECURE === "true" || process.env.NODE_ENV === "production";
  res.setHeader("Set-Cookie", [
    `${ADMIN_SESSION_COOKIE}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
    secure ? "Secure" : ""
  ].filter(Boolean).join("; "));
}

async function requireAuth(req, res, next) {
  try {
    const user = await getUserFromCookieHeader(req.headers.cookie);
    if (!user) return res.status(401).json({ error: "Please log in to continue." });
    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
}

function requireAdminSession(req, res, next) {
  if (!adminCredentialsConfigured()) {
    return res.status(503).json({ error: "Administrator sign-in is not configured. Set ADMIN_EMAIL and a 12- to 128-character ADMIN_PASSWORD in the server environment." });
  }
  const admin = getAdminFromCookieHeader(req.headers.cookie);
  if (!admin) return res.status(401).json({ error: "Administrator sign-in required." });
  req.admin = admin;
  next();
}

function requireSameOrigin(req, res, next) {
  const origin = req.get("origin");
  if (!origin) return next();
  try {
    const requestOrigin = `${req.protocol}://${req.get("host")}`;
    const allowedOrigins = [
      DEFAULT_FRONTEND_ORIGIN,
      process.env.FRONTEND_ORIGIN,
      ...(process.env.FRONTEND_ORIGINS || "").split(",")
    ].filter((value) => typeof value === "string" && value.trim()).map((value) => {
      const configured = new URL(value.trim());
      if (!["http:", "https:"].includes(configured.protocol) || configured.username || configured.password) {
        throw new Error("Configured frontend origins must be valid HTTP or HTTPS origins.");
      }
      return configured.origin;
    });
    const requestOriginHeader = new URL(origin).origin;
    if (requestOriginHeader !== requestOrigin && !allowedOrigins.includes(requestOriginHeader)) {
      return res.status(403).json({ error: "This request was not made by this site." });
    }
  } catch {
    return res.status(403).json({ error: "The request origin is invalid." });
  }
  next();
}

async function createSession(userId, res) {
  const token = crypto.randomBytes(32).toString("base64url");
  const createdAt = now();
  await db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
    .run(hashToken(token), userId, createdAt + SESSION_TTL_MS, createdAt);
  const secure = process.env.COOKIE_SECURE === "true" || process.env.NODE_ENV === "production";
  res.setHeader("Set-Cookie", [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
    secure ? "Secure" : ""
  ].filter(Boolean).join("; "));
}

async function clearSession(req, res) {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (token && /^[A-Za-z0-9_-]{40,60}$/.test(token)) {
    await db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
  }
  res.setHeader("Set-Cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${process.env.NODE_ENV === "production" ? "; Secure" : ""}`);
}

async function getBillingSetting(key, database = db) {
  const row = await database.prepare("SELECT setting_value FROM billing_settings WHERE setting_key = ?").get(key);
  return row ? row.setting_value : null;
}

async function getMessageUsage(userId, database = db, timestamp = now()) {
  const user = await database.prepare("SELECT subscription_expires_at FROM users WHERE id = ?").get(userId);
  if (!user) throw new Error("User account was not found.");
  const monthStart = getCurrentMonthStart(timestamp);
  const sentRow = await database.prepare(
    "SELECT COUNT(*) AS count FROM messages WHERE sender_id = ? AND created_at >= ?"
  ).get(userId, monthStart);
  const sent = Number(sentRow.count);
  return getMessageQuota(sent, user.subscription_expires_at, timestamp);
}

async function paystackRequest(endpoint, options = {}) {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) throw new Error("Paystack is not configured. Add PAYSTACK_SECRET_KEY to the server environment.");
  const response = await fetch(`https://api.paystack.co${endpoint}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
      ...options.headers
    },
    signal: AbortSignal.timeout(15_000)
  });
  const result = await response.json();
  if (!response.ok || result.status !== true) {
    throw new Error(typeof result.message === "string" ? result.message : "Paystack could not complete the request.");
  }
  return result.data;
}

function validPaystackSignature(req) {
  return verifyPaystackSignature(process.env.PAYSTACK_SECRET_KEY, req.rawBody, req.get("x-paystack-signature"));
}

async function completeBillingOrder(reference, paystackData) {
  if (!paystackData || paystackData.status !== "success") {
    throw new Error("Paystack has not confirmed a successful payment.");
  }
  const result = await db.rpc("luma_complete_billing_order", {
    p_reference: reference,
    p_amount_minor: Number(paystackData.amount),
    p_currency: paystackData.currency,
    p_metadata: paystackData.metadata || {},
    p_timestamp: now(),
    p_plan_duration_ms: PAID_PLAN_DAYS * 24 * 60 * 60 * 1000,
    p_phone_duration_ms: PHONE_RENTAL_DAYS * 24 * 60 * 60 * 1000
  });
  if (result.changed) {
    await logActivity(
      result.order.user_id,
      result.order.order_type === "plan" ? "billing.plan_paid" : "billing.number_paid",
      "billing_order",
      result.order.id,
      { reference: result.order.reference, amountMinor: Number(result.order.amount_minor), currency: result.order.currency }
    );
  }
  return result.order;
}

function isValidImageData(value) {
  return value === null || (
    typeof value === "string" &&
    value.length <= MAX_IMAGE_DATA_LENGTH &&
    /^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  );
}

async function logActivity(actorId, action, entityType = null, entityId = null, details = {}) {
  await db.prepare(`
    INSERT INTO activity_logs (actor_id, action, entity_type, entity_id, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(actorId, action, entityType, entityId, JSON.stringify(details), now());
}

async function logAdminActivity(admin, action, entityType = null, entityId = null, details = {}) {
  await logActivity(null, action, entityType, entityId, { ...details, adminEmail: admin.email });
}

async function isMember(conversationId, userId) {
  return Boolean(await db.prepare("SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?")
    .get(conversationId, userId));
}

function conversationMembers(conversationId, database = db) {
  return database.prepare(`
    SELECT u.id, u.name, u.avatar_data AS avatar
    FROM conversation_members cm
    JOIN users u ON u.id = cm.user_id
    WHERE cm.conversation_id = ?
    ORDER BY cm.joined_at, u.name
  `).all(conversationId);
}

async function conversationSummary(row, currentUserId) {
  const members = await conversationMembers(row.id);
  const contact = row.kind === "direct" ? members.find((member) => member.id !== currentUserId) : null;
  const membership = await db.prepare(`
    SELECT last_read_at, favorite FROM conversation_members WHERE conversation_id = ? AND user_id = ?
  `).get(row.id, currentUserId);
  const unreadRow = await db.prepare(`
    SELECT COUNT(*) AS count FROM messages
    WHERE conversation_id = ? AND sender_id != ? AND created_at > ?
  `).get(row.id, currentUserId, membership.last_read_at);
  const unread = Number(unreadRow.count);
  const last = await db.prepare(`
    SELECT m.id, m.body, m.created_at, m.sender_id, u.name AS sender_name
    FROM messages m JOIN users u ON u.id = m.sender_id
    WHERE m.conversation_id = ?
    ORDER BY m.created_at DESC LIMIT 1
  `).get(row.id);
  return {
    id: row.id,
    kind: row.kind,
    name: row.kind === "direct" ? contact?.name || "Conversation" : row.name,
    avatar: row.kind === "direct" ? contact?.avatar || null : null,
    members,
    createdAt: row.created_at,
    unread: Number(unread),
    favorite: Boolean(membership.favorite),
    lastMessage: last ? {
      id: last.id,
      body: last.body,
      createdAt: last.created_at,
      senderId: last.sender_id,
      senderName: last.sender_name
    } : null
  };
}

const authAttempts = new Map();
function limitAuthAttempts(req, res, next) {
  const key = req.ip;
  const timestamp = now();
  const record = authAttempts.get(key) || { count: 0, resetAt: timestamp + 15 * 60 * 1000 };
  if (record.resetAt <= timestamp) {
    record.count = 0;
    record.resetAt = timestamp + 15 * 60 * 1000;
  }
  record.count += 1;
  authAttempts.set(key, record);
  if (record.count > 40) return res.status(429).json({ error: "Too many account attempts. Wait a little and try again." });
  next();
}

const phoneLookupAttempts = new Map();
let phoneLookupCleanupAt = 0;
function limitPhoneLookupAttempts(req, res, next) {
  const timestamp = now();
  if (timestamp >= phoneLookupCleanupAt) {
    for (const [userId, attempt] of phoneLookupAttempts) {
      if (attempt.resetAt <= timestamp) phoneLookupAttempts.delete(userId);
    }
    phoneLookupCleanupAt = timestamp + 60_000;
  }
  const record = phoneLookupAttempts.get(req.user.id) || { count: 0, resetAt: timestamp + 60_000 };
  if (record.resetAt <= timestamp) {
    record.count = 0;
    record.resetAt = timestamp + 60_000;
  }
  if (record.count >= 20) {
    res.set("Retry-After", String(Math.ceil((record.resetAt - timestamp) / 1000)));
    return res.status(429).json({ error: "Too many phone lookups. Wait a minute and try again." });
  }
  record.count += 1;
  phoneLookupAttempts.set(req.user.id, record);
  next();
}

const statusReplyAttempts = new Map();
let statusReplyCleanupAt = 0;
function limitStatusReplyAttempts(req, res, next) {
  const timestamp = now();
  if (timestamp >= statusReplyCleanupAt) {
    for (const [userId, attempt] of statusReplyAttempts) {
      if (attempt.resetAt <= timestamp) statusReplyAttempts.delete(userId);
    }
    statusReplyCleanupAt = timestamp + 60_000;
  }
  const record = statusReplyAttempts.get(req.user.id) || { count: 0, resetAt: timestamp + 60_000 };
  if (record.resetAt <= timestamp) {
    record.count = 0;
    record.resetAt = timestamp + 60_000;
  }
  if (record.count >= 10) {
    res.set("Retry-After", String(Math.ceil((record.resetAt - timestamp) / 1000)));
    return res.status(429).json({ error: "Too many status replies. Wait a minute and try again." });
  }
  record.count += 1;
  statusReplyAttempts.set(req.user.id, record);
  next();
}

function isBrevoConfigured() {
  return Boolean(
    process.env.BREVO_API_KEY &&
    process.env.BREVO_SENDER_EMAIL
  );
}

function hashEmailCode(email, code) {
  const secret = process.env.EMAIL_VERIFICATION_SECRET || process.env.BREVO_API_KEY;
  if (!secret) throw new Error("Email verification secret is not configured.");
  return crypto.createHmac("sha256", secret).update(`${email}\0${code}`).digest("hex");
}

function escapeEmailHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[character]);
}

async function sendBrevoEmail({ email, name, subject, htmlContent, textContent }) {
  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      accept: "application/json",
      "api-key": process.env.BREVO_API_KEY,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      sender: {
        email: process.env.BREVO_SENDER_EMAIL,
        name: process.env.BREVO_SENDER_NAME || "Luma"
      },
      to: [{ email, name }],
      subject,
      htmlContent,
      textContent
    }),
    signal: AbortSignal.timeout(15_000)
  });
  if (!response.ok) {
    const details = await response.text();
    throw new Error(`Brevo returned HTTP ${response.status}${details ? `: ${details.slice(0, 240)}` : ""}`);
  }
}

function verificationEmail(name, code) {
  const safeName = escapeEmailHtml(name);
  return {
    subject: "Your Luma verification code",
    htmlContent: `<!doctype html><html><body style="margin:0;background:#f3f5ef;font-family:Arial,sans-serif;color:#17231c"><div style="max-width:560px;margin:32px auto;padding:32px 28px;background:#fff;border:1px solid #e6eadf;border-radius:18px"><p style="margin:0 0 24px;color:#71874c;font-size:13px;font-weight:bold;letter-spacing:3px">✳ LUMA</p><p style="margin:0 0 8px;color:#7a857c;font-size:12px">A little hello, on its way</p><h1 style="margin:0 0 18px;font-size:26px">Verify your email</h1><p style="font-size:15px;line-height:1.6">Hi ${safeName}, use this code to finish creating your Luma account:</p><p style="margin:24px 0;padding:18px;border-radius:12px;background:#f2f5eb;color:#243521;text-align:center;font-size:34px;font-weight:bold;letter-spacing:9px">${code}</p><p style="color:#6b756c;font-size:13px;line-height:1.6">This code expires in 10 minutes. If you did not request it, you can ignore this email.</p><hr style="margin:26px 0;border:0;border-top:1px solid #edf0e9"><p style="margin:0;color:#8a938b;font-size:11px">A softer place to stay in touch.</p></div></body></html>`,
    textContent: `Hi ${name}, use this code to finish creating your Luma account: ${code}. The code expires in 10 minutes. If you did not request it, ignore this email.`
  };
}

function welcomeEmail(name) {
  const safeName = escapeEmailHtml(name);
  return {
    subject: "Welcome to Luma",
    htmlContent: `<!doctype html><html><body style="margin:0;background:#f3f5ef;font-family:Arial,sans-serif;color:#17231c"><div style="max-width:560px;margin:32px auto;padding:32px 28px;background:#fff;border:1px solid #e6eadf;border-radius:18px"><p style="margin:0 0 24px;color:#71874c;font-size:13px;font-weight:bold;letter-spacing:3px">✳ LUMA</p><p style="margin:0 0 8px;color:#7a857c;font-size:12px">Your people are right here</p><h1 style="margin:0 0 18px;font-size:26px">Welcome, ${safeName}.</h1><p style="font-size:15px;line-height:1.7">Your Luma account is ready. Find your friends, share a little moment, and keep the conversation going — wherever the day takes you.</p><p style="margin:24px 0;padding:16px;border-radius:12px;background:#f2f5eb;color:#4f6338;font-size:14px;line-height:1.6">A softer place to stay in touch, made for being together.</p><p style="margin:0;color:#8a938b;font-size:11px">Thanks for being here,<br>The Luma team</p></div></body></html>`,
    textContent: `Welcome to Luma, ${name}. Your account is ready. Find your friends, share a little moment, and keep the conversation going. Thanks for being here, The Luma team.`
  };
}

app.get("/api/health", async (req, res) => {
  await db.prepare("SELECT 1").get();
  res.json({ ok: true });
});

app.get("/api/countries", (req, res) => {
  res.json({ countries: getCountryOptions() });
});

app.post("/api/auth/register", requireSameOrigin, limitAuthAttempts, async (req, res) => {
  const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const countryCode = typeof req.body.countryCode === "string" ? req.body.countryCode.toUpperCase() : "";
  const phone = parseAccountPhone(req.body.phone, countryCode);
  const password = typeof req.body.password === "string" ? req.body.password : "";
  if (name.length < 2 || name.length > 60) return res.status(400).json({ error: "Enter a name between 2 and 60 characters." });
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Enter a valid email address." });
  if (!phone) return res.status(400).json({ error: "Enter a valid phone number for the selected country." });
  if (password.length < 8 || password.length > 128) return res.status(400).json({ error: "Password must be between 8 and 128 characters." });
  if (!isBrevoConfigured()) {
    return res.status(503).json({ error: "Email verification is not configured. Add the Brevo API key and verified sender to the server environment." });
  }

  const timestamp = now();
  await db.prepare("DELETE FROM pending_registrations WHERE expires_at <= ?").run(timestamp);
  const existingUser = await db.prepare("SELECT email, phone FROM users WHERE email = ? OR phone = ?").get(email, phone);
  if (existingUser) return res.status(409).json({ error: "An account already uses that email or phone number." });
  const pendingEmail = await db.prepare("SELECT email, phone FROM pending_registrations WHERE email = ?").get(email);
  if (pendingEmail) {
    if (pendingEmail.phone !== phone) {
      return res.status(409).json({ error: "A signup with this email is already awaiting verification. Use its original phone number." });
    }
    return res.status(409).json({
      error: "A verification code is already pending for this email.",
      verificationRequired: true,
      email
    });
  }
  const pendingPhone = await db.prepare("SELECT email FROM pending_registrations WHERE phone = ?").get(phone);
  if (pendingPhone) return res.status(409).json({ error: "A signup with this phone number is already awaiting verification." });

  const passwordHash = await bcrypt.hash(password, 12);
  const code = String(crypto.randomInt(100000, 1_000_000));
  try {
    // bcrypt embeds its salt in the hash; the empty value only supports legacy table schemas.
    await db.prepare(`
      INSERT INTO pending_registrations (
        email, name, phone, country_code, password_hash, password_salt, code_hash, expires_at, sent_at, attempts, created_at
      ) VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, 0, ?)
    `).run(email, name, phone, countryCode, passwordHash, hashEmailCode(email, code), timestamp + EMAIL_CODE_TTL_MS, timestamp, timestamp);
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: "An account already uses that email or phone number." });
    }
    throw error;
  }
  await logActivity(null, "registration.verification_sent", "registration", email);
  try {
    await sendBrevoEmail({ email, name, ...verificationEmail(name, code) });
  } catch (error) {
    console.error("Brevo verification email delivery failed:", error.message);
    return res.status(502).json({
      error: "We could not send the verification email. Check your Brevo setup, then resend the code.",
      verificationRequired: true,
      email
    });
  }
  res.status(201).json({ verificationRequired: true, email });
});

app.post("/api/auth/verification/resend", requireSameOrigin, limitAuthAttempts, async (req, res) => {
  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Enter a valid email address." });
  if (!isBrevoConfigured()) {
    return res.status(503).json({ error: "Email verification is not configured. Add the Brevo API key and verified sender to the server environment." });
  }
  const pending = await db.prepare("SELECT * FROM pending_registrations WHERE email = ?").get(email);
  if (!pending) return res.status(404).json({ error: "No signup is waiting for verification. Create your account again." });
  const waitMs = pending.sent_at + EMAIL_CODE_RESEND_MS - now();
  if (waitMs > 0) {
    return res.status(429).json({
      error: `Please wait ${Math.ceil(waitMs / 1000)} seconds before requesting another code.`,
      retryAfterSeconds: Math.ceil(waitMs / 1000)
    });
  }

  const timestamp = now();
  const code = String(crypto.randomInt(100000, 1_000_000));
  await db.prepare(`
    UPDATE pending_registrations
    SET code_hash = ?, expires_at = ?, sent_at = ?, attempts = 0
    WHERE email = ?
  `).run(hashEmailCode(email, code), timestamp + EMAIL_CODE_TTL_MS, timestamp, email);
  try {
    await sendBrevoEmail({ email, name: pending.name, ...verificationEmail(pending.name, code) });
  } catch (error) {
    console.error("Brevo verification email delivery failed:", error.message);
    return res.status(502).json({ error: "Brevo could not send a new verification email. Please try again later." });
  }
  res.json({ ok: true, message: "A new verification code has been sent." });
});

app.post("/api/auth/verification/confirm", requireSameOrigin, limitAuthAttempts, async (req, res) => {
  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const code = typeof req.body.code === "string" ? req.body.code.trim() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Enter a valid email address." });
  if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: "Enter the 6-digit code from your email." });
  const pending = await db.prepare("SELECT * FROM pending_registrations WHERE email = ?").get(email);
  if (!pending) return res.status(404).json({ error: "No signup is waiting for verification. Create your account again." });
  if (pending.expires_at <= now()) return res.status(400).json({ error: "That code has expired. Request a new code." });
  if (pending.attempts >= EMAIL_CODE_MAX_ATTEMPTS) {
    return res.status(429).json({ error: "Too many incorrect codes. Request a new code before trying again." });
  }
  if (typeof pending.code_hash !== "string" || !/^[a-f0-9]{64}$/.test(pending.code_hash)) {
    return res.status(400).json({ error: "This signup needs a fresh verification code. Request a new code." });
  }

  const suppliedHash = Buffer.from(hashEmailCode(email, code), "hex");
  const expectedHash = Buffer.from(pending.code_hash, "hex");
  if (!crypto.timingSafeEqual(suppliedHash, expectedHash)) {
    const attempts = pending.attempts + 1;
    await db.prepare("UPDATE pending_registrations SET attempts = ? WHERE email = ?").run(attempts, email);
    return res.status(attempts >= EMAIL_CODE_MAX_ATTEMPTS ? 429 : 400).json({
      error: attempts >= EMAIL_CODE_MAX_ATTEMPTS
        ? "Too many incorrect codes. Request a new code before trying again."
        : "That verification code is not correct."
    });
  }

  const userId = crypto.randomUUID();
  try {
    await db.rpc("luma_finalize_registration", {
      p_user_id: userId,
      p_email: email,
      p_created_at: now()
    });
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: "An account already uses that email or phone number. Please log in instead." });
    }
    throw error;
  }

  await logActivity(userId, "account.registered", "user", userId);
  await createSession(userId, res);
  let welcomeEmailSent = true;
  try {
    await sendBrevoEmail({ email, name: pending.name, ...welcomeEmail(pending.name) });
  } catch (error) {
    welcomeEmailSent = false;
    console.error("Brevo welcome email delivery failed:", error.message);
  }
  const user = await db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
  res.json({ user: publicUser(user), welcomeEmailSent });
});

app.post("/api/auth/login", requireSameOrigin, limitAuthAttempts, async (req, res) => {
  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";
  const user = await db.prepare("SELECT * FROM users WHERE email = ?").get(email);
  if (!user) {
    const pending = await db.prepare("SELECT password_hash FROM pending_registrations WHERE email = ?").get(email);
    if (pending && await bcrypt.compare(password, pending.password_hash)) {
      return res.status(403).json({
        error: "Verify your email before logging in. Enter the code sent to your inbox.",
        verificationRequired: true,
        email
      });
    }
    return res.status(401).json({ error: "Email or password is incorrect." });
  }
  if (!(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({ error: "Email or password is incorrect." });
  }
  if (user.suspended) return res.status(403).json({ error: "This account has been disabled. Contact the site administrator." });
  await createSession(user.id, res);
  await logActivity(user.id, "auth.login", "user", user.id);
  res.json({ user: publicUser(user) });
});

app.post("/api/admin/login", requireSameOrigin, limitAuthAttempts, async (req, res) => {
  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";
  if (!adminCredentialsConfigured()) {
    return res.status(503).json({ error: "Administrator sign-in is not configured. Set ADMIN_EMAIL and a 12- to 128-character ADMIN_PASSWORD in the server environment." });
  }
  if (email.length > 254 || password.length > 128) {
    return res.status(401).json({ error: "Email or password is incorrect." });
  }
  if (email !== ADMIN_EMAIL || !safeEqual(password, ADMIN_PASSWORD)) {
    return res.status(401).json({ error: "Email or password is incorrect." });
  }
  createAdminSession(res);
  res.json({ admin: { email: ADMIN_EMAIL } });
});

app.get("/api/auth/me", requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));
app.get("/api/admin/me", requireAdminSession, (req, res) => res.json({ admin: req.admin }));
app.post("/api/admin/logout", requireSameOrigin, (req, res) => {
  clearAdminSession(res);
  res.json({ ok: true });
});

app.get("/api/billing/me", requireAuth, async (req, res) => {
  const [usage, priceValue, currencyValue, pendingPlan] = await Promise.all([
    getMessageUsage(req.user.id),
    getBillingSetting("plan_price_minor"),
    getBillingSetting("currency"),
    db.prepare(`
      SELECT reference, authorization_url AS "authorizationUrl"
      FROM billing_orders
      WHERE user_id = ? AND order_type = 'plan' AND status = 'pending'
      ORDER BY created_at DESC LIMIT 1
    `).get(req.user.id)
  ]);
  const currency = validCurrency(currencyValue) || "NGN";
  const numbers = req.user.country_code
    ? await db.prepare(`
      SELECT id, phone_e164 AS phone, country_code AS "countryCode", country_name AS "countryName",
        price_minor AS "priceMinor", currency, status, rental_expires_at AS "rentalExpiresAt",
        (SELECT authorization_url FROM billing_orders
          WHERE phone_number_id = phone_numbers.id AND user_id = ? AND status = 'pending'
          ORDER BY created_at DESC LIMIT 1) AS "authorizationUrl"
      FROM phone_numbers
      WHERE country_code <> ?
        AND (status = 'available' OR assigned_user_id = ? OR reserved_by = ?)
      ORDER BY country_name, phone_e164
    `).all(req.user.id, req.user.country_code, req.user.id, req.user.id)
    : [];
  res.json({
    countryCode: req.user.country_code || null,
    usage,
    plan: {
      configured: Number(priceValue) > 0,
      priceMinor: Number(priceValue) || null,
      currency
    },
    pendingPlan,
    numbers,
    numberLoginEnabled: false,
    paymentConfigured: Boolean(process.env.PAYSTACK_SECRET_KEY)
  });
});

app.post("/api/billing/country", requireAuth, requireSameOrigin, async (req, res) => {
  const countryCode = typeof req.body.countryCode === "string" ? req.body.countryCode.toUpperCase() : "";
  if (!isSupportedCountryCode(countryCode)) return res.status(400).json({ error: "Choose a supported country." });
  if (req.user.country_code && req.user.country_code !== countryCode) {
    return res.status(409).json({ error: "Your account country is already set and cannot be changed here." });
  }
  if (!req.user.country_code) {
    const updated = await db.prepare("UPDATE users SET country_code = ? WHERE id = ? AND country_code IS NULL")
      .run(countryCode, req.user.id);
    if (!updated.changes) {
      const current = await db.prepare("SELECT country_code FROM users WHERE id = ?").get(req.user.id);
      if (current?.country_code !== countryCode) {
        return res.status(409).json({ error: "Your account country was set by another request and cannot be changed here." });
      }
    }
    await logActivity(req.user.id, "account.country_set", "user", req.user.id, { countryCode });
  }
  res.json({ countryCode });
});

app.post("/api/billing/checkout", requireAuth, requireSameOrigin, async (req, res) => {
  const orderType = req.body.type;
  if (!["plan", "phone"].includes(orderType)) return res.status(400).json({ error: "Choose a valid purchase." });
  if (!req.user.country_code) return res.status(400).json({ error: "Set your home country before buying a plan or number." });
  if (!process.env.PAYSTACK_SECRET_KEY) {
    return res.status(503).json({ error: "Paystack checkout is not configured. Ask the administrator to configure it." });
  }
  const callbackOrigin = process.env.FRONTEND_ORIGIN || (
    process.env.NODE_ENV === "production" ? DEFAULT_FRONTEND_ORIGIN : `${req.protocol}://${req.get("host")}`
  );
  let callbackUrl;
  try {
    callbackUrl = new URL("/billing", callbackOrigin);
  } catch {
    return res.status(503).json({ error: "FRONTEND_ORIGIN is not a valid checkout return address." });
  }
  if (!["http:", "https:"].includes(callbackUrl.protocol) || callbackUrl.username || callbackUrl.password) {
    return res.status(503).json({ error: "FRONTEND_ORIGIN is not a valid checkout return address." });
  }

  const configuredCurrency = validCurrency(await getBillingSetting("currency")) || "NGN";
  let amountMinor;
  let currency = configuredCurrency;
  let phoneNumberId = null;
  let reservedNumberId = null;
  if (orderType === "plan") {
    amountMinor = Number(await getBillingSetting("plan_price_minor"));
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
      return res.status(503).json({ error: "The messaging plan is not available yet. Ask the administrator to set its price." });
    }
    const pending = await db.prepare(`
      SELECT id FROM billing_orders
      WHERE user_id = ? AND order_type = 'plan' AND status = 'pending'
      LIMIT 1
    `).get(req.user.id);
    if (pending) return res.status(409).json({ error: "You already have a pending plan payment. Complete it or contact support." });
  } else {
    phoneNumberId = typeof req.body.phoneNumberId === "string" ? req.body.phoneNumberId : "";
    const number = await db.prepare("SELECT * FROM phone_numbers WHERE id = ?").get(phoneNumberId);
    if (!number) return res.status(404).json({ error: "That number is not in the inventory." });
    if (number.country_code === req.user.country_code) {
      return res.status(400).json({ error: "Choose a number from a country other than your account country." });
    }
    const pending = await db.prepare(`
      SELECT id FROM billing_orders
      WHERE user_id = ? AND phone_number_id = ? AND status = 'pending'
      LIMIT 1
    `).get(req.user.id, phoneNumberId);
    if (pending) return res.status(409).json({ error: "You already have a pending payment for this number." });

    if (number.status === "assigned" && number.assigned_user_id === req.user.id) {
      amountMinor = Number(number.price_minor);
      currency = number.currency;
    } else if (number.status === "available") {
      amountMinor = Number(number.price_minor);
      currency = number.currency;
      const reserved = await db.prepare(`
        UPDATE phone_numbers
        SET status = 'reserved', reserved_by = ?, reserved_until = 0, updated_at = ?
        WHERE id = ? AND status = 'available'
      `).run(req.user.id, now(), phoneNumberId);
      if (!reserved.changes) return res.status(409).json({ error: "That number was just reserved by someone else. Refresh and choose another." });
      reservedNumberId = phoneNumberId;
    } else {
      return res.status(409).json({ error: "That number is not available to your account." });
    }
  }

  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0 || !validCurrency(currency)) {
    if (reservedNumberId) {
      await db.prepare("UPDATE phone_numbers SET status = 'available', reserved_by = NULL, reserved_until = NULL WHERE id = ? AND reserved_by = ?")
        .run(reservedNumberId, req.user.id);
    }
    return res.status(503).json({ error: "The purchase price or currency is not configured correctly." });
  }

  const orderId = crypto.randomUUID();
  const reference = `luma_${crypto.randomBytes(16).toString("hex")}`;
  const createdAt = now();
  try {
    await db.prepare(`
      INSERT INTO billing_orders (id, reference, user_id, order_type, phone_number_id, amount_minor, currency, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(orderId, reference, req.user.id, orderType, phoneNumberId, amountMinor, currency, createdAt);
    callbackUrl.searchParams.set("from", req.body.from === "web" ? "web" : "app");
    const checkout = await paystackRequest("/transaction/initialize", {
      method: "POST",
      body: JSON.stringify({
        email: req.user.email,
        amount: amountMinor,
        currency,
        reference,
        callback_url: callbackUrl.toString(),
        metadata: { order_id: orderId, order_type: orderType, user_id: req.user.id }
      })
    });
    const authorizationUrl = new URL(checkout.authorization_url);
    if (
      authorizationUrl.protocol !== "https:" ||
      (authorizationUrl.hostname !== "paystack.com" && !authorizationUrl.hostname.endsWith(".paystack.com"))
    ) throw new Error("Paystack returned an unexpected checkout address.");
    await db.prepare("UPDATE billing_orders SET authorization_url = ? WHERE reference = ? AND status = 'pending'")
      .run(authorizationUrl.toString(), reference);
    res.status(201).json({ authorizationUrl: authorizationUrl.toString(), reference });
  } catch (error) {
    await db.prepare("UPDATE billing_orders SET status = 'failed' WHERE reference = ? AND status = 'pending'")
      .run(reference);
    if (reservedNumberId) {
      await db.prepare("UPDATE phone_numbers SET status = 'available', reserved_by = NULL, reserved_until = NULL, updated_at = ? WHERE id = ? AND reserved_by = ?")
        .run(now(), reservedNumberId, req.user.id);
    }
    if (error.code === "23505") {
      return res.status(409).json({ error: "A payment for this plan or number is already pending. Continue it from this page." });
    }
    if (error.message === "Currency not supported by merchant") {
      return res.status(503).json({
        error: "This currency is not enabled for your Paystack merchant. Enable it in Paystack or select an enabled currency in Admin > Billing & numbers."
      });
    }
    throw error;
  }
});

app.post("/api/billing/verify", requireAuth, requireSameOrigin, async (req, res) => {
  const reference = typeof req.body.reference === "string" ? req.body.reference : "";
  if (!/^luma_[a-f0-9]{32}$/.test(reference)) return res.status(400).json({ error: "Enter a valid payment reference." });
  const order = await db.prepare("SELECT * FROM billing_orders WHERE reference = ? AND user_id = ?").get(reference, req.user.id);
  if (!order) return res.status(404).json({ error: "That payment does not belong to this account." });
  if (order.status === "paid") return res.json({ paid: true, orderType: order.order_type });
  if (order.status !== "pending") return res.status(409).json({ error: "This payment is no longer pending." });
  const verification = await paystackRequest(`/transaction/verify/${encodeURIComponent(reference)}`);
  if (verification.reference !== reference) return res.status(400).json({ error: "The verified reference does not match this order." });
  if (verification.status !== "success") return res.status(202).json({ paid: false, status: verification.status });
  const completed = await completeBillingOrder(reference, verification);
  res.json({ paid: true, orderType: completed.order_type });
});

app.post("/api/paystack/webhook", async (req, res) => {
  if (!validPaystackSignature(req)) return res.sendStatus(401);
  if (req.body.event !== "charge.success" || typeof req.body.data?.reference !== "string") {
    return res.sendStatus(200);
  }
  try {
    const reference = req.body.data.reference;
    const verification = await paystackRequest(`/transaction/verify/${encodeURIComponent(reference)}`);
    if (verification.reference !== reference) return res.sendStatus(400);
    await completeBillingOrder(reference, verification);
    res.sendStatus(200);
  } catch (error) {
    console.error("Paystack webhook processing failed:", error.message);
    res.sendStatus(500);
  }
});

app.post("/api/auth/logout", requireAuth, requireSameOrigin, async (req, res) => {
  await clearSession(req, res);
  await logActivity(req.user.id, "auth.logout", "user", req.user.id);
  res.json({ ok: true });
});

app.put("/api/profile", requireAuth, requireSameOrigin, async (req, res) => {
  const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
  const about = typeof req.body.about === "string" ? req.body.about.trim() : "";
  const avatar = req.body.avatar === undefined ? req.user.avatar_data : req.body.avatar;
  if (name.length < 2 || name.length > 60) return res.status(400).json({ error: "Enter a name between 2 and 60 characters." });
  if (about.length > 120) return res.status(400).json({ error: "About text must be 120 characters or fewer." });
  if (!isValidImageData(avatar)) return res.status(400).json({ error: "Profile picture data is not a supported image or is too large." });
  await db.prepare("UPDATE users SET name = ?, about = ?, avatar_data = ? WHERE id = ?")
    .run(name, about || "A softer place to stay in touch.", avatar, req.user.id);
  await logActivity(req.user.id, "profile.updated", "user", req.user.id);
  res.json({ user: publicUser(await db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id)) });
});

app.get("/api/users/search", requireAuth, async (req, res) => {
  const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (query.length < 2) return res.json({ users: [] });
  const pattern = `%${query.replace(/[%_]/g, "\\$&")}%`;
  const phone = String(query || "").replace(/[()\s.-]/g, "");
  const phoneDigits = phone.replace(/\D/g, "");
  const phoneSuffix = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : null;
  const users = await db.prepare(`
    SELECT id, name, avatar_data AS avatar
    FROM users
    WHERE id != ?
        AND id NOT IN (SELECT contact_id FROM contacts WHERE user_id = ?)
      AND (
          name ILIKE ? ESCAPE '\\'
        OR email = ?
        OR phone = ?
          OR (? IS NOT NULL AND RIGHT(replace(phone, '+', ''), 10) = ?)
      )
      ORDER BY name
    LIMIT 25
  `).all(req.user.id, req.user.id, pattern, query.toLowerCase(), phone, phoneSuffix, phoneSuffix);
  res.json({ users });
});

app.post("/api/users/lookup-phones", requireAuth, requireSameOrigin, limitPhoneLookupAttempts, async (req, res) => {
  const phones = req.body && Array.isArray(req.body.phones) ? req.body.phones : null;
  if (!phones || phones.length < 1 || phones.length > 500) {
    return res.status(400).json({ error: "Choose between 1 and 500 phone numbers to check." });
  }

  const normalizedPhones = phones.map((phone, index) => ({
    index,
    phone: normalizePhoneForLookup(phone, req.user.country_code, req.user.phone)
  }));
  const uniquePhones = [...new Set(normalizedPhones.map((entry) => entry.phone).filter(Boolean))];
  const users = uniquePhones.length
    ? await db.prepare(`
      SELECT id, name, phone
      FROM users
      WHERE suspended = FALSE AND phone IN (${uniquePhones.map(() => "?").join(",")})
    `).all(...uniquePhones)
    : [];
  const usersByPhone = new Map(users.map((user) => [user.phone, user]));

  res.json({
    results: normalizedPhones.map(({ index, phone }) => {
      if (!phone) return { index, status: "invalid" };
      const user = usersByPhone.get(phone);
      if (!user) return { index, status: "not_registered" };
      if (user.id === req.user.id) return { index, status: "self" };
      return {
        index,
        status: "registered",
        user: { id: user.id, name: user.name }
      };
    })
  });
});

app.get("/api/contacts", requireAuth, async (req, res) => {
  const contacts = await db.prepare(`
    SELECT u.id, u.name, u.avatar_data AS avatar, u.about,
      c.created_at,
      (SELECT conv.id FROM conversations conv WHERE conv.direct_key = CASE
        WHEN ? < u.id THEN ? || ':' || u.id ELSE u.id || ':' || ? END LIMIT 1) AS conversation_id
    FROM contacts c JOIN users u ON u.id = c.contact_id
    WHERE c.user_id = ?
    ORDER BY u.name
  `).all(req.user.id, req.user.id, req.user.id, req.user.id);
  res.json({ contacts });
});

app.post("/api/contacts", requireAuth, requireSameOrigin, async (req, res) => {
  const contactId = typeof req.body.userId === "string" ? req.body.userId : "";
  if (!contactId || contactId === req.user.id) return res.status(400).json({ error: "Choose another registered user." });
  const contact = await db.prepare("SELECT id, name, avatar_data AS avatar, about FROM users WHERE id = ?").get(contactId);
  if (!contact) return res.status(404).json({ error: "That account could not be found." });

  const createdAt = now();
  const conversationId = await db.rpc("luma_add_contact", {
    p_user_id: req.user.id,
    p_contact_id: contactId,
    p_conversation_id: crypto.randomUUID(),
    p_created_at: createdAt
  });
  await logActivity(req.user.id, "contact.added", "user", contactId);
  io.to(`user:${contactId}`).emit("contacts:changed");
  res.status(201).json({ contact, conversationId });
});

app.get("/api/conversations", requireAuth, async (req, res) => {
  const rows = await db.prepare(`
    SELECT c.id, c.kind, c.name, c.created_at
    FROM conversations c
    JOIN conversation_members cm ON cm.conversation_id = c.id
    WHERE cm.user_id = ?
    ORDER BY COALESCE(
      (SELECT MAX(m.created_at) FROM messages m WHERE m.conversation_id = c.id),
      c.created_at
    ) DESC
  `).all(req.user.id);
  res.json({ conversations: await Promise.all(rows.map((row) => conversationSummary(row, req.user.id))) });
});

app.post("/api/conversations", requireAuth, requireSameOrigin, async (req, res) => {
  const kind = req.body.kind === "community" ? "community" : "group";
  const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
  const memberIds = Array.isArray(req.body.memberIds)
    ? [...new Set(req.body.memberIds.filter((id) => typeof id === "string" && id !== req.user.id))]
    : [];
  if (name.length < 2 || name.length > 60) return res.status(400).json({ error: "Give the group a name between 2 and 60 characters." });
  if (memberIds.length < 1 || memberIds.length > 50) return res.status(400).json({ error: "Choose at least one contact and no more than 50." });
  const placeholders = memberIds.map(() => "?").join(",");
  const validMembers = (await db.prepare(`
    SELECT contact_id FROM contacts WHERE user_id = ? AND contact_id IN (${placeholders})
  `).all(req.user.id, ...memberIds)).map((row) => row.contact_id);
  if (validMembers.length !== memberIds.length) return res.status(400).json({ error: "Groups can include only your contacts." });

  const conversationId = crypto.randomUUID();
  const createdAt = now();
  await db.rpc("luma_create_group_conversation", {
    p_conversation_id: conversationId,
    p_kind: kind,
    p_name: name,
    p_created_by: req.user.id,
    p_created_at: createdAt,
    p_member_ids: validMembers
  });
  await logActivity(req.user.id, "conversation.created", "conversation", conversationId, { kind, memberCount: validMembers.length + 1 });
  validMembers.forEach((id) => io.to(`user:${id}`).emit("conversations:changed"));
  const row = await db.prepare("SELECT id, kind, name, created_at FROM conversations WHERE id = ?").get(conversationId);
  res.status(201).json({ conversation: await conversationSummary(row, req.user.id) });
});

app.get("/api/conversations/:conversationId/messages", requireAuth, async (req, res) => {
  const { conversationId } = req.params;
  if (!await isMember(conversationId, req.user.id)) return res.status(404).json({ error: "Conversation not found." });
  const messages = (await db.prepare(`
    SELECT m.id, m.body, m.created_at, m.sender_id, u.name AS sender_name, u.avatar_data AS sender_avatar
    FROM messages m JOIN users u ON u.id = m.sender_id
    WHERE m.conversation_id = ?
    ORDER BY m.created_at DESC
    LIMIT 100
  `).all(conversationId)).reverse().map((message) => ({
    id: message.id,
    body: message.body,
    createdAt: message.created_at,
    senderId: message.sender_id,
    senderName: message.sender_name,
    senderAvatar: message.sender_avatar
  }));
  res.json({ messages });
});

app.post("/api/conversations/:conversationId/messages", requireAuth, requireSameOrigin, async (req, res) => {
  const { conversationId } = req.params;
  const body = typeof req.body.body === "string" ? req.body.body.trim() : "";
  if (!body || body.length > 2000) return res.status(400).json({ error: "Message must be between 1 and 2000 characters." });
  if (!await isMember(conversationId, req.user.id)) return res.status(404).json({ error: "Conversation not found." });
  const createdAt = now();
  const monthStart = getCurrentMonthStart(createdAt);
  const id = crypto.randomUUID();
  const created = await db.rpc("luma_send_message", {
    p_user_id: req.user.id,
    p_conversation_id: conversationId,
    p_message_id: id,
    p_body: body,
    p_created_at: createdAt,
    p_month_start: monthStart,
    p_free_limit: FREE_MESSAGE_LIMIT,
    p_paid_limit: PAID_MESSAGE_LIMIT,
    p_sender_name: req.user.name,
    p_sender_avatar: req.user.avatar_data || null
  });
  if (created.quotaExceeded) {
    const usage = created.usage;
    return res.status(429).json({
      error: `You have reached your monthly limit of ${usage.limit.toLocaleString()} messages. Upgrade your plan or wait for the next month.`,
      code: "MESSAGE_QUOTA_EXCEEDED",
      usage
    });
  }
  await logActivity(req.user.id, "message.sent", "conversation", conversationId, { messageId: created.message.id });
  io.to(`conversation:${conversationId}`).emit("message:new", created.message);
  res.status(201).json(created);
});

app.post("/api/conversations/:conversationId/read", requireAuth, requireSameOrigin, async (req, res) => {
  const { conversationId } = req.params;
  if (!await isMember(conversationId, req.user.id)) return res.status(404).json({ error: "Conversation not found." });
  await db.prepare("UPDATE conversation_members SET last_read_at = ? WHERE conversation_id = ? AND user_id = ?")
    .run(now(), conversationId, req.user.id);
  res.json({ ok: true });
});

app.put("/api/conversations/:conversationId/favorite", requireAuth, requireSameOrigin, async (req, res) => {
  const { conversationId } = req.params;
  if (typeof req.body.favorite !== "boolean") return res.status(400).json({ error: "Favorite must be true or false." });
  if (!await isMember(conversationId, req.user.id)) return res.status(404).json({ error: "Conversation not found." });
  await db.prepare("UPDATE conversation_members SET favorite = ? WHERE conversation_id = ? AND user_id = ?")
    .run(req.body.favorite, conversationId, req.user.id);
  res.json({ conversationId, favorite: req.body.favorite });
});

app.get("/api/statuses", requireAuth, async (req, res) => {
  const time = now();
  const statuses = await db.prepare(`
    SELECT s.id, s.user_id, s.text, s.image_data, s.audience, s.created_at, s.expires_at,
      u.name, u.avatar_data AS avatar
    FROM statuses s
    JOIN users u ON u.id = s.user_id
    WHERE s.expires_at > ?
      AND (
        s.user_id = ?
        OR s.audience = 'everyone'
        OR (s.audience = 'friends' AND EXISTS (
          SELECT 1 FROM contacts c WHERE c.user_id = ? AND c.contact_id = s.user_id
        ))
      )
    ORDER BY s.created_at DESC
  `).all(time, req.user.id, req.user.id);
  res.json({ statuses });
});

async function findVisibleStatus(statusId, userId) {
  return db.prepare(`
    SELECT s.id, s.user_id, s.audience
    FROM statuses s
    WHERE s.id = ? AND s.expires_at > ?
      AND (
        s.user_id = ?
        OR s.audience = 'everyone'
        OR (s.audience = 'friends' AND EXISTS (
          SELECT 1 FROM contacts c WHERE c.user_id = ? AND c.contact_id = s.user_id
        ))
      )
  `).get(statusId, now(), userId, userId);
}

app.get("/api/statuses/:statusId/interactions", requireAuth, async (req, res) => {
  const status = await findVisibleStatus(req.params.statusId, req.user.id);
  if (!status) return res.status(404).json({ error: "Status not found." });

  const [reactions, ownReaction, replyRows] = await Promise.all([
    db.prepare(`
      SELECT reaction, COUNT(*)::INTEGER AS count
      FROM status_reactions
      WHERE status_id = ?
      GROUP BY reaction
    `).all(status.id),
    db.prepare("SELECT reaction FROM status_reactions WHERE status_id = ? AND user_id = ?")
      .get(status.id, req.user.id),
    db.prepare(`
      SELECT r.id, r.user_id, r.body, r.created_at, u.name
      FROM status_replies r
      JOIN users u ON u.id = r.user_id
      JOIN statuses s ON s.id = r.status_id
      WHERE r.status_id = ? AND (r.user_id = ? OR s.user_id = ?)
      ORDER BY r.created_at DESC
      LIMIT 100
    `).all(status.id, req.user.id, req.user.id)
  ]);
  res.json({
    reactions,
    myReaction: ownReaction?.reaction || null,
    replies: replyRows.reverse().map((reply) => ({
      id: reply.id,
      userId: reply.user_id,
      name: reply.name,
      body: reply.body,
      createdAt: reply.created_at
    })),
    canReply: status.user_id !== req.user.id
  });
});

app.post("/api/statuses/:statusId/reactions", requireAuth, requireSameOrigin, async (req, res) => {
  const reaction = typeof req.body?.reaction === "string" ? req.body.reaction : "";
  if (!STATUS_REACTIONS.has(reaction)) return res.status(400).json({ error: "Choose a supported reaction." });
  const status = await findVisibleStatus(req.params.statusId, req.user.id);
  if (!status) return res.status(404).json({ error: "Status not found." });

  await db.prepare(`
    INSERT INTO status_reactions (status_id, user_id, reaction, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT (status_id, user_id)
    DO UPDATE SET reaction = EXCLUDED.reaction, updated_at = EXCLUDED.updated_at
  `).run(status.id, req.user.id, reaction, now());
  io.to(`user:${status.user_id}`).emit("statuses:changed");
  res.json({ reaction });
});

app.delete("/api/statuses/:statusId/reaction", requireAuth, requireSameOrigin, async (req, res) => {
  const status = await findVisibleStatus(req.params.statusId, req.user.id);
  if (!status) return res.status(404).json({ error: "Status not found." });
  await db.prepare("DELETE FROM status_reactions WHERE status_id = ? AND user_id = ?")
    .run(status.id, req.user.id);
  io.to(`user:${status.user_id}`).emit("statuses:changed");
  res.json({ ok: true });
});

app.post("/api/statuses/:statusId/replies", requireAuth, requireSameOrigin, limitStatusReplyAttempts, async (req, res) => {
  const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
  if (!body || body.length > 500) return res.status(400).json({ error: "Reply must be between 1 and 500 characters." });
  const status = await findVisibleStatus(req.params.statusId, req.user.id);
  if (!status) return res.status(404).json({ error: "Status not found." });
  if (status.user_id === req.user.id) return res.status(400).json({ error: "You cannot reply to your own status." });

  const reply = {
    id: crypto.randomUUID(),
    user_id: req.user.id,
    name: req.user.name,
    body,
    created_at: now()
  };
  await db.prepare(`
    INSERT INTO status_replies (id, status_id, user_id, body, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(reply.id, status.id, reply.user_id, reply.body, reply.created_at);
  await logActivity(req.user.id, "status.replied", "status", status.id);
  io.to(`user:${status.user_id}`).emit("statuses:changed");
  res.status(201).json({
    reply: {
      id: reply.id,
      userId: reply.user_id,
      name: reply.name,
      body: reply.body,
      createdAt: reply.created_at
    }
  });
});

app.post("/api/statuses", requireAuth, requireSameOrigin, async (req, res) => {
  const text = typeof req.body.text === "string" ? req.body.text.trim() : "";
  const image = req.body.image === undefined ? null : req.body.image;
  const audience = typeof req.body.audience === "string" ? req.body.audience : "friends";
  if ((!text && !image) || text.length > 280) return res.status(400).json({ error: "Add text or a picture; status text is limited to 280 characters." });
  if (!isValidImageData(image)) return res.status(400).json({ error: "Status image is not supported or is too large." });
  if (!["friends", "only-me", "everyone"].includes(audience)) return res.status(400).json({ error: "Choose a valid status audience." });
  const status = {
    id: crypto.randomUUID(),
    user_id: req.user.id,
    text,
    image_data: image,
    audience,
    created_at: now(),
    expires_at: now() + 24 * 60 * 60 * 1000,
    name: req.user.name,
    avatar: req.user.avatar_data || null
  };
  await db.prepare(`
    INSERT INTO statuses (id, user_id, text, image_data, audience, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(status.id, status.user_id, status.text, status.image_data, status.audience, status.created_at, status.expires_at);
  await logActivity(req.user.id, "status.posted", "status", status.id, { audience, hasImage: Boolean(image) });
  const contactIds = await db.prepare("SELECT contact_id FROM contacts WHERE user_id = ?").all(req.user.id);
  contactIds.forEach(({ contact_id: userId }) => io.to(`user:${userId}`).emit("statuses:changed"));
  res.status(201).json({ status });
});

app.get("/api/settings", requireAuth, async (req, res) => {
  const rows = await db.prepare("SELECT setting_key, setting_value FROM user_settings WHERE user_id = ?").all(req.user.id);
  const settings = {};
  rows.forEach(({ setting_key: key, setting_value: value }) => {
    settings[key] = JSON.parse(value);
  });
  res.json({ settings });
});

app.put("/api/settings/:key", requireAuth, requireSameOrigin, async (req, res) => {
  const { key } = req.params;
  const value = req.body.value;
  if (!ALLOWED_SETTINGS.has(key)) return res.status(404).json({ error: "Setting not found." });
  if (!["string", "boolean"].includes(typeof value) || JSON.stringify(value).length > 100) {
    return res.status(400).json({ error: "Setting value is invalid." });
  }
  await db.prepare(`
    INSERT INTO user_settings (user_id, setting_key, setting_value, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = excluded.updated_at
  `).run(req.user.id, key, JSON.stringify(value), now());
  await logActivity(req.user.id, "settings.updated", "setting", key);
  res.json({ key, value });
});

app.post("/api/feedback", requireAuth, requireSameOrigin, async (req, res) => {
  const body = typeof req.body.body === "string" ? req.body.body.trim() : "";
  if (!body || body.length > 500) return res.status(400).json({ error: "Feedback must be between 1 and 500 characters." });
  await db.prepare("INSERT INTO feedback (id, user_id, body, created_at) VALUES (?, ?, ?, ?)")
    .run(crypto.randomUUID(), req.user.id, body, now());
  await logActivity(req.user.id, "feedback.submitted", "feedback");
  res.status(201).json({ ok: true });
});

app.get("/api/admin/overview", requireAdminSession, async (req, res) => {
  const [users, conversations, messages, statuses, sessions, activity] = await Promise.all([
    db.prepare("SELECT COUNT(*) AS count FROM users").get(),
    db.prepare("SELECT COUNT(*) AS count FROM conversations").get(),
    db.prepare("SELECT COUNT(*) AS count FROM messages").get(),
    db.prepare("SELECT COUNT(*) AS count FROM statuses WHERE expires_at > ?").get(now()),
    db.prepare("SELECT COUNT(*) AS count FROM sessions WHERE expires_at > ?").get(now()),
    db.prepare(`
      SELECT a.id, a.action, a.entity_type, a.entity_id, a.details, a.created_at,
        u.name AS actor_name, u.email AS actor_email
      FROM activity_logs a
      LEFT JOIN users u ON u.id = a.actor_id
      ORDER BY a.created_at DESC
      LIMIT 12
    `).all()
  ]);
  res.json({
    counts: {
      users: Number(users.count),
      conversations: Number(conversations.count),
      messages: Number(messages.count),
      statuses: Number(statuses.count),
      activeSessions: Number(sessions.count)
    },
    activity
  });
});

app.get("/api/admin/users", requireAdminSession, async (req, res) => {
  const query = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
  const pattern = `%${query.replace(/[%_]/g, "\\$&")}%`;
  const users = await db.prepare(`
    SELECT u.id, u.name, u.email, u.phone, u.role, u.suspended, u.created_at,
      (SELECT COUNT(*) FROM messages m WHERE m.sender_id = u.id) AS messages_sent
    FROM users u
    WHERE ? = '' OR u.name ILIKE ? ESCAPE '\\' OR u.email ILIKE ? ESCAPE '\\' OR u.phone ILIKE ? ESCAPE '\\'
    ORDER BY u.created_at DESC
    LIMIT 200
  `).all(query, pattern, pattern, pattern);
  res.json({ users: users.map((user) => ({ ...user, messages_sent: Number(user.messages_sent) })) });
});

app.get("/api/admin/billing-settings", requireAdminSession, async (req, res) => {
  const [priceValue, currencyValue] = await Promise.all([
    getBillingSetting("plan_price_minor"),
    getBillingSetting("currency")
  ]);
  res.json({
    planPriceMinor: Number(priceValue) || null,
    currency: validCurrency(currencyValue) || "NGN",
    supportedCurrencies: [...PAYSTACK_CURRENCY_CODES],
    messageLimits: { free: FREE_MESSAGE_LIMIT, paid: PAID_MESSAGE_LIMIT },
    numberLoginEnabled: false
  });
});

app.put("/api/admin/billing-settings", requireAdminSession, requireSameOrigin, async (req, res) => {
  const planPriceMinor = getAmountMinor(req.body.planPrice);
  const currency = validCurrency(req.body.currency);
  if (!planPriceMinor) return res.status(400).json({ error: "Enter a plan price greater than zero." });
  if (!currency) return res.status(400).json({ error: "Choose a supported Paystack currency." });
  const timestamp = now();
  await db.prepare(`
    INSERT INTO billing_settings (setting_key, setting_value, updated_by, updated_at)
    VALUES (?, ?, ?, ?), (?, ?, ?, ?)
    ON CONFLICT (setting_key) DO UPDATE
    SET setting_value = excluded.setting_value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  `).run(
    "plan_price_minor", String(planPriceMinor), null, timestamp,
    "currency", currency, null, timestamp
  );
  await logAdminActivity(req.admin, "billing.settings_updated", "billing", "plan", { planPriceMinor, currency });
  res.json({ planPriceMinor, currency });
});

app.get("/api/admin/phone-numbers", requireAdminSession, async (req, res) => {
  const numbers = await db.prepare(`
    SELECT p.id, p.phone_e164 AS phone, p.country_code AS "countryCode", p.country_name AS "countryName",
      p.price_minor AS "priceMinor", p.currency, p.status, p.assigned_user_id AS "assignedUserId",
      p.rental_expires_at AS "rentalExpiresAt", p.reserved_by AS "reservedBy", p.reserved_until AS "reservedUntil",
      u.name AS "assignedUserName", u.email AS "assignedUserEmail"
    FROM phone_numbers p
    LEFT JOIN users u ON u.id = p.assigned_user_id
    ORDER BY p.country_name, p.phone_e164
  `).all();
  res.json({ numbers });
});

app.post("/api/admin/phone-numbers", requireAdminSession, requireSameOrigin, async (req, res) => {
  const countryCode = typeof req.body.countryCode === "string" ? req.body.countryCode.toUpperCase() : "";
  const parsedPhone = parseInternationalPhone(req.body.phone, countryCode);
  const priceMinor = getAmountMinor(req.body.price);
  if (!isSupportedCountryCode(countryCode)) return res.status(400).json({ error: "Choose a supported country." });
  if (!parsedPhone) {
    return res.status(400).json({ error: "Enter a valid international number whose country matches your selection." });
  }
  if (!priceMinor) return res.status(400).json({ error: "Enter a monthly rental price greater than zero." });
  const currency = validCurrency(await getBillingSetting("currency")) || "NGN";
  const countryName = new Intl.DisplayNames(["en"], { type: "region" }).of(countryCode);
  const timestamp = now();
  const id = crypto.randomUUID();
  try {
    await db.prepare(`
      INSERT INTO phone_numbers (
        id, phone_e164, country_code, country_name, price_minor, currency, status, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'available', ?, ?, ?)
    `).run(id, parsedPhone.number, countryCode, countryName, priceMinor, currency, null, timestamp, timestamp);
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "That phone number is already in the inventory." });
    throw error;
  }
  await logAdminActivity(req.admin, "phone_number.added", "phone_number", id, { countryCode, currency, priceMinor });
  res.status(201).json({ id, phone: parsedPhone.number, countryCode, countryName, priceMinor, currency, status: "available" });
});

app.patch("/api/admin/phone-numbers/:numberId", requireAdminSession, requireSameOrigin, async (req, res) => {
  const number = await db.prepare("SELECT * FROM phone_numbers WHERE id = ?").get(req.params.numberId);
  if (!number) return res.status(404).json({ error: "Phone number was not found." });
  if (typeof req.body.active === "boolean") {
    if (["reserved", "assigned"].includes(number.status)) {
      return res.status(409).json({ error: "A reserved or assigned number cannot be disabled from inventory." });
    }
    const status = req.body.active ? "available" : "inactive";
    await db.prepare("UPDATE phone_numbers SET status = ?, updated_at = ? WHERE id = ?")
      .run(status, now(), number.id);
    await logAdminActivity(req.admin, req.body.active ? "phone_number.enabled" : "phone_number.disabled", "phone_number", number.id);
    return res.json({ id: number.id, status });
  }
  if (req.body.release !== true) return res.status(400).json({ error: "Choose whether to enable, disable or release this number." });
  if (req.body.confirmRecycled !== true) {
    return res.status(400).json({ error: "Confirm the number is no longer assigned by its provider and safe to return to inventory." });
  }
  if (number.status !== "assigned" || Number(number.rental_expires_at || 0) > now()) {
    return res.status(409).json({ error: "Only an expired number assignment can be released." });
  }
  const pendingOrder = await db.prepare(`
    SELECT id FROM billing_orders WHERE phone_number_id = ? AND status = 'pending' LIMIT 1
  `).get(number.id);
  if (pendingOrder) return res.status(409).json({ error: "This number has a pending payment and cannot be released." });
  await db.prepare(`
    UPDATE phone_numbers
    SET status = 'available', assigned_user_id = NULL, rental_expires_at = NULL, updated_at = ?
    WHERE id = ?
  `).run(now(), number.id);
  await logAdminActivity(req.admin, "phone_number.released", "phone_number", number.id);
  res.json({ id: number.id, status: "available" });
});

app.patch("/api/admin/users/:userId", requireAdminSession, requireSameOrigin, async (req, res) => {
  const { userId } = req.params;
  const suspended = req.body.suspended;
  if (typeof suspended !== "boolean") {
    return res.status(400).json({ error: "Suspended must be true or false." });
  }
  const target = await db.prepare("SELECT id, role FROM users WHERE id = ?").get(userId);
  if (!target) return res.status(404).json({ error: "User not found." });
  if (target.role === "admin") {
    return res.status(400).json({ error: "Administrator accounts cannot be suspended here." });
  }
  await db.prepare("UPDATE users SET suspended = ? WHERE id = ?").run(suspended, userId);
  if (suspended) {
    const sockets = await io.in(`user:${userId}`).fetchSockets();
    sockets.forEach((socket) => socket.disconnect(true));
  }
  await logAdminActivity(req.admin, suspended ? "user.suspended" : "user.unsuspended", "user", userId);
  res.json({ userId, suspended });
});

app.get("/api/admin/activity", requireAdminSession, async (req, res) => {
  const activity = await db.prepare(`
    SELECT a.id, a.action, a.entity_type, a.entity_id, a.details, a.created_at,
      u.name AS actor_name, u.email AS actor_email
    FROM activity_logs a
    LEFT JOIN users u ON u.id = a.actor_id
    ORDER BY a.created_at DESC
    LIMIT 100
  `).all();
  res.json({ activity });
});

app.get("/api/admin/messages", requireAdminSession, async (req, res) => {
  const messages = await db.prepare(`
    SELECT m.id, m.body, m.created_at, u.name AS sender_name, u.email AS sender_email,
      c.id AS conversation_id, c.kind AS conversation_kind, c.name AS conversation_name
    FROM messages m
    LEFT JOIN users u ON u.id = m.sender_id
    LEFT JOIN conversations c ON c.id = m.conversation_id
    ORDER BY m.created_at DESC
    LIMIT 100
  `).all();
  res.json({ messages });
});

app.get("/api/admin/statuses", requireAdminSession, async (req, res) => {
  const statuses = await db.prepare(`
    SELECT s.id, s.text, s.audience, s.created_at, s.expires_at,
      u.id AS user_id, u.name AS user_name, u.email AS user_email
    FROM statuses s
    JOIN users u ON u.id = s.user_id
    ORDER BY s.created_at DESC
    LIMIT 100
  `).all();
  res.json({ statuses });
});

app.get("/api/webrtc-config", requireAuth, (req, res) => {
  let iceServers;
  try {
    iceServers = JSON.parse(process.env.ICE_SERVERS_JSON || '[{"urls":"stun:stun.l.google.com:19302"}]');
  } catch {
    return res.status(500).json({ error: "ICE_SERVERS_JSON is not valid JSON." });
  }
  if (!Array.isArray(iceServers) || iceServers.length > 10) {
    return res.status(500).json({ error: "ICE_SERVERS_JSON must be an array of at most 10 servers." });
  }
  res.json({ iceServers });
});

const hiddenStaticPaths = new Set([
  "/server.js",
  "/billing-domain.js",
  "/package.json",
  "/package-lock.json",
  "/.gitignore",
  "/.env.example",
  "/supabase-sql.js"
]);
app.get(/^\/([a-z0-9-]+)\.html$/i, (req, res) => {
  const page = req.params[0].toLowerCase();
  const target = page === "index" ? "/" : `/${page}`;
  res.redirect(308, `${target}${req.url.slice(req.path.length)}`);
});
app.get("/admin/login", (req, res) => res.redirect(308, "/admin"));
app.get("/admin", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const page = getAdminFromCookieHeader(req.headers.cookie) ? "admin.html" : "admin-login.html";
  res.sendFile(path.join(ROOT, page));
});
app.get("/index", (req, res) => res.redirect(308, "/"));
app.get(/^\/([a-z0-9-]+)$/i, (req, res, next) => {
  const page = req.params[0].toLowerCase();
  if (!HTML_PAGE_NAMES.has(page) || page === "admin" || page === "index") return next();
  res.sendFile(path.join(ROOT, `${page}.html`));
});
app.use((req, res, next) => {
  const pathname = req.path.toLowerCase();
  if (
    hiddenStaticPaths.has(pathname) ||
    pathname === "/database.js" ||
    pathname === "/supabase-schema.sql" ||
    pathname.startsWith("/data/") ||
    pathname.startsWith("/node_modules/") ||
    pathname.startsWith("/.git/") ||
    pathname === "/.env"
  ) return res.sendStatus(404);
  next();
});
app.get("/favicon.ico", (req, res) => res.sendFile(path.join(ROOT, "favicon.svg")));
app.use(express.static(ROOT, { dotfiles: "deny", index: false, etag: true }));
app.get("/", (req, res) => res.sendFile(path.join(ROOT, "index.html")));
app.use("/api", (req, res) => res.status(404).json({ error: "API endpoint not found." }));
app.use((req, res) => res.sendStatus(404));
app.use((error, req, res, next) => {
  console.error(error);
  if (res.headersSent) return next(error);
  res.status(500).json({ error: "The server could not complete that request." });
});

async function socketUserFromCookie(header) {
  return getUserFromCookieHeader(header || "");
}

io.use(async (socket, next) => {
  try {
    const user = await socketUserFromCookie(socket.handshake.headers.cookie);
    if (!user) return next(new Error("Please log in to use live messaging."));
    socket.data.user = publicUser(user);
    next();
  } catch (error) {
    next(error);
  }
});

const activeCalls = new Map();
function acknowledge(callback, result) {
  if (typeof callback === "function") callback(result);
}

function registerAsyncSocketEvent(socket, event, handler) {
  socket.on(event, (...args) => {
    handler(...args).catch((error) => {
      console.error(`Socket event ${event} failed:`, error);
      acknowledge(args[1], { ok: false, error: "The server could not complete this action." });
    });
  });
}

function finishCall(callId, reason, actorId) {
  const call = activeCalls.get(callId);
  if (!call) return;
  clearTimeout(call.timeout);
  activeCalls.delete(callId);
  const otherId = actorId === call.callerId ? call.calleeId : call.callerId;
  io.to(`user:${otherId}`).emit("call:ended", { callId, reason });
  io.to(`user:${actorId}`).emit("call:ended", { callId, reason });
}

io.on("connection", (socket) => {
  initializeSocket(socket).catch((error) => {
    console.error("Could not initialize a live connection:", error);
    socket.disconnect(true);
  });
});

async function initializeSocket(socket) {
  const user = socket.data.user;
  const userRoom = `user:${user.id}`;
  socket.join(userRoom);
  (await db.prepare("SELECT conversation_id FROM conversation_members WHERE user_id = ?").all(user.id))
    .forEach(({ conversation_id: id }) => socket.join(`conversation:${id}`));

  registerAsyncSocketEvent(socket, "conversation:join", async (conversationId, callback) => {
    if (typeof conversationId !== "string" || !await isMember(conversationId, user.id)) {
      acknowledge(callback, { ok: false, error: "Conversation not found." });
      return;
    }
    socket.join(`conversation:${conversationId}`);
    acknowledge(callback, { ok: true });
  });

  registerAsyncSocketEvent(socket, "call:invite", async (payload, callback) => {
    const conversationId = payload && typeof payload.conversationId === "string" ? payload.conversationId : "";
    const mode = payload && payload.mode === "video" ? "video" : "voice";
    if (!await isMember(conversationId, user.id)) {
      acknowledge(callback, { ok: false, error: "Conversation not found." });
      return;
    }
    const conversation = await db.prepare("SELECT kind FROM conversations WHERE id = ?").get(conversationId);
    if (!conversation || conversation.kind !== "direct") {
      acknowledge(callback, { ok: false, error: "Calls are available for one-to-one chats only." });
      return;
    }
    const members = await conversationMembers(conversationId);
    const callee = members.find((member) => member.id !== user.id);
    if (!callee) {
      acknowledge(callback, { ok: false, error: "A contact is required to start a call." });
      return;
    }
    if ([...activeCalls.values()].some((call) => call.callerId === user.id || call.calleeId === user.id || call.callerId === callee.id || call.calleeId === callee.id)) {
      acknowledge(callback, { ok: false, error: "One of these people is already in a call." });
      return;
    }
    const recipientSockets = await io.in(`user:${callee.id}`).fetchSockets();
    if (recipientSockets.length === 0) {
      acknowledge(callback, { ok: false, error: "That person is offline right now." });
      return;
    }
    const callId = crypto.randomUUID();
    const call = {
      id: callId,
      conversationId,
      callerId: user.id,
      calleeId: callee.id,
      mode,
      state: "ringing",
      timeout: null
    };
    call.timeout = setTimeout(() => finishCall(callId, "no-answer", user.id), 45_000);
    activeCalls.set(callId, call);
    await logActivity(user.id, "call.started", "conversation", conversationId, { mode });
    io.to(`user:${callee.id}`).emit("call:incoming", {
      callId,
      conversationId,
      mode,
      caller: { id: user.id, name: user.name, avatar: user.avatar }
    });
    acknowledge(callback, { ok: true, callId, callee: { id: callee.id, name: callee.name } });
  });

  registerAsyncSocketEvent(socket, "call:accept", async (payload, callback) => {
    const callId = payload && typeof payload.callId === "string" ? payload.callId : "";
    const call = activeCalls.get(callId);
    if (!call || call.calleeId !== user.id || call.state !== "ringing") {
      acknowledge(callback, { ok: false, error: "This call is no longer available." });
      return;
    }
    clearTimeout(call.timeout);
    call.state = "active";
    await logActivity(user.id, "call.accepted", "conversation", call.conversationId, { mode: call.mode });
    io.to(`user:${call.callerId}`).emit("call:accepted", { callId, by: publicUser(user) });
    io.to(`user:${user.id}`).emit("call:accepted-elsewhere", { callId });
    acknowledge(callback, { ok: true });
  });

  registerAsyncSocketEvent(socket, "call:reject", async (payload, callback) => {
    const callId = payload && typeof payload.callId === "string" ? payload.callId : "";
    const call = activeCalls.get(callId);
    if (!call || call.calleeId !== user.id || call.state !== "ringing") {
      acknowledge(callback, { ok: false, error: "This call is no longer available." });
      return;
    }
    await logActivity(user.id, "call.rejected", "conversation", call.conversationId, { mode: call.mode });
    finishCall(callId, "rejected", user.id);
    acknowledge(callback, { ok: true });
  });

  socket.on("call:signal", (payload) => {
    const callId = payload && typeof payload.callId === "string" ? payload.callId : "";
    const type = payload && typeof payload.type === "string" ? payload.type : "";
    const call = activeCalls.get(callId);
    if (!call || call.state !== "active" || !["offer", "answer", "ice"].includes(type)) return;
    if (user.id !== call.callerId && user.id !== call.calleeId) return;
    let payloadSize;
    try {
      payloadSize = JSON.stringify(payload.data).length;
    } catch {
      return;
    }
    if (payloadSize > 128_000) return;
    const recipientId = user.id === call.callerId ? call.calleeId : call.callerId;
    io.to(`user:${recipientId}`).emit("call:signal", { callId, type, data: payload.data });
  });

  registerAsyncSocketEvent(socket, "call:avatar-mode", async (payload, callback) => {
    const callId = payload && typeof payload.callId === "string" ? payload.callId : "";
    const enabled = payload && payload.enabled;
    const call = activeCalls.get(callId);
    if (
      !call ||
      call.state !== "active" ||
      call.mode !== "video" ||
      (user.id !== call.callerId && user.id !== call.calleeId) ||
      typeof enabled !== "boolean"
    ) {
      acknowledge(callback, { ok: false, error: "Profile avatar mode is not available for this call." });
      return;
    }
    await logActivity(user.id, "call.avatar_mode_changed", "conversation", call.conversationId, { enabled });
    const recipientId = user.id === call.callerId ? call.calleeId : call.callerId;
    io.to(`user:${recipientId}`).emit("call:avatar-mode", { callId, enabled });
    acknowledge(callback, { ok: true });
  });

  registerAsyncSocketEvent(socket, "call:end", async (payload, callback) => {
    const callId = payload && typeof payload.callId === "string" ? payload.callId : "";
    const call = activeCalls.get(callId);
    if (!call || (user.id !== call.callerId && user.id !== call.calleeId)) {
      acknowledge(callback, { ok: false, error: "Call not found." });
      return;
    }
    await logActivity(user.id, "call.ended", "conversation", call.conversationId, { mode: call.mode });
    finishCall(callId, "ended", user.id);
    acknowledge(callback, { ok: true });
  });

  registerAsyncSocketEvent(socket, "disconnect", async () => {
    const sockets = await io.in(userRoom).fetchSockets();
    if (sockets.length > 0) return;
    [...activeCalls.values()].forEach((call) => {
      if (call.callerId === user.id || call.calleeId === user.id) finishCall(call.id, "disconnected", user.id);
    });
  });
}

db.checkReady().then(() => {
  server.listen(PORT, HOST, () => {
    console.log(`Luma server listening on ${HOST}:${PORT}`);
    console.log("Using Supabase API.");
  });
}).catch((error) => {
  console.error("Could not start Luma. Confirm Supabase is reachable and supabase-schema.sql has been run.", error);
  process.exitCode = 1;
});

function shutdown() {
  io.close();
  db.close().catch((error) => {
    console.error("Could not close the Supabase API client cleanly:", error);
    process.exitCode = 1;
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
