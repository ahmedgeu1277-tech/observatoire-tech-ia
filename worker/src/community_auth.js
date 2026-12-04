"use strict";

const encoder = new TextEncoder();

const SESSION_COOKIE = "__Host-zyveriq_session";
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const PASSWORD_ITERATIONS = 310000;

const ALLOWED_ORIGINS = new Set([
  "https://github.io",
  "https://github.io",
  "http://127.0.0.1:4173"
]);

const THEMES = new Set([
  "ia",
  "technologie",
  "gaming",
  "cyberdefense",
  "science",
  "creation"
]);

function responseHeaders(origin = "") {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin"
  };

  if (ALLOWED_ORIGINS.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Credentials"] = "true";
    headers["Vary"] = "Origin";
  }

  return headers;
}

function json(data, status = 200, headers = {}) {
  return Response.json(data, {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers
    }
  });
}

function error(code, status = 400, headers = {}) {
  return json({ ok: false, error: code }, status, headers);
}

function uuid() {
  return crypto.randomUUID();
}

function now() {
  return new Date().toISOString();
}

function randomToken(bytes = 32) {
  const value = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(value)
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(digest))
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function hmac(value, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return Array.from(new Uint8Array(signature))
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");
}

function equalConstantTime(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  let diff = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function hexToBytes(hex) {
  if (!/^[a-f0-9]+$/i.test(hex) || hex.length % 2 !== 0) {
    throw new Error("invalid_hex");
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function derivePassword(password, salt, iterations) {
  const material = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: hexToBytes(salt), iterations, hash: "SHA-256" },
    material,
    256
  );
  return Array.from(new Uint8Array(bits))
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");
}

function validEmail(value) {
  return typeof value === "string" &&
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function validPassword(value) {
  return typeof value === "string" &&
    value.length >= 12 &&
    value.length <= 128 &&
    /[a-z]/.test(value) &&
    /[A-Z]/.test(value) &&
    /\d/.test(value);
}

async function readBody(request) {
  const type = request.headers.get("Content-Type") || "";
  if (!type.toLowerCase().includes("application/json")) {
    throw new Error("content_type_required");
  }
  const raw = await request.text();
  if (raw.length > 12000) {
    throw new Error("payload_too_large");
  }
  return JSON.parse(raw);
}

function getCookie(request, name) {
  const cookies = request.headers.get("Cookie") || "";
  for (const part of cookies.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key === name) return value;
  }
  return null;
}

function sessionCookie(token) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=${SESSION_SECONDS}`;
}

function expiredCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0`;
}

function division(points) {
  if (points >= 5000) return "Maître";
  if (points >= 2500) return "Diamant";
  if (points >= 1000) return "Or";
  if (points >= 300) return "Argent";
  return "Bronze";
}

async function rateLimit(request, env, action, maximum = 5) {
  if (!env.AUTH_HMAC_SECRET) {
    throw new Error("auth_not_configured");
  }
  const ip = request.headers.get("CF-Connecting-IP");
  if (!ip) return false;
  const fingerprint = await hmac(ip, env.AUTH_HMAC_SECRET);
  const recent = await env.DB.prepare(`
    SELECT COUNT(*) AS total
    FROM auth_rate_limits
    WHERE fingerprint = ?
      AND action = ?
      AND created_at >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-15 minutes')
  `).bind(fingerprint, action).first();

  if (Number(recent?.total || 0) >= maximum) {
    return false;
  }

  await env.DB.prepare(`
    INSERT INTO auth_rate_limits (id, fingerprint, action, created_at)
    VALUES (?, ?, ?, ?)
  `).bind(uuid(), fingerprint, action, now()).run();

  return true;
}

async function authenticatedUser(request, env) {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token || !/^[a-f0-9]{64}$/i.test(token)) return null;
  const tokenHash = await sha256(token);

  return await env.DB.prepare(`
    SELECT s.id AS session_id, u.id, u.pseudonym, u.status, u.email_verified_at
    FROM user_sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
      AND s.revoked_at IS NULL
      AND s.expires_at > ?
      AND u.status = 'active'
      AND u.email_verified_at IS NOT NULL
    LIMIT 1
  `).bind(tokenHash, now()).first();
}

async function register(request, env, headers) {
  let data;
  try {
    data = await readBody(request);
  } catch {
    return error("invalid_request", 400, headers);
  }

  const email = String(data.email || "").trim().toLowerCase();
  const pseudonym = String(data.pseudonym || "").trim();
  const password = data.password;

  if (
    !validEmail(email) ||
    !validPassword(password) ||
    pseudonym.length < 3 ||
    pseudonym.length > 24 ||
    !/^[\p{L}\p{N}_-]+$/u.test(pseudonym)
  ) {
    return error("invalid_registration", 400, headers);
  }

  try {
    if (!await rateLimit(request, env, "register")) {
      return error("rate_limited", 429, headers);
    }

    const existing = await env.DB.prepare(`
      SELECT id FROM users
      WHERE email_normalized = ? OR pseudonym_normalized = ?
      LIMIT 1
    `).bind(email, pseudonym.toLowerCase()).first();

    if (existing) {
      return error("account_unavailable", 409, headers);
    }

    const id = uuid();
    const salt = randomToken(16);
    const hash = await derivePassword(password, salt, PASSWORD_ITERATIONS);

    await env.DB.prepare(`
      INSERT INTO users (
        id, auth_subject, pseudonym, pseudonym_normalized,
        email, email_normalized, password_hash, password_salt,
        password_iterations, status
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')
    `).bind(
      id, `local:${id}`, pseudonym, pseudonym.toLowerCase(),
      email, email, hash, salt, PASSWORD_ITERATIONS
    ).run();

    const verificationToken = randomToken(32);

    await env.DB.prepare(`
      INSERT INTO email_verification_tokens (id, user_id, token_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).bind(
      uuid(), id, await sha256(verificationToken),
      new Date(Date.now() + 30 * 60 * 1000).toISOString(), now()
    ).run();

    return json({
      ok: true,
      status: "verification_pending",
      message: "Inscription enregistrée. La vérification de l'adresse est nécessaire."
    }, 202, headers);
  } catch {
    return error("service_unavailable", 503, headers);
  }
}

async function verifyEmail(request, env, headers) {
  let data;
  try {
    data = await readBody(request);
  } catch {
    return error("invalid_request", 400, headers);
  }

  if (typeof data.token !== "string" || !/^[a-f0-9]{64}$/i.test(data.token)) {
    return error("invalid_token", 400, headers);
  }

  const tokenHash = await sha256(data.token);
  const record = await env.DB.prepare(`
    SELECT id, user_id FROM email_verification_tokens
    WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
    LIMIT 1
  `).bind(tokenHash, now()).first();

  if (!record) {
    return error("invalid_or_expired_token", 400, headers);
  }

  const timestamp = now();
  await env.DB.batch([
    env.DB.prepare(`
      UPDATE users SET email_verified_at = ?, updated_at = ?
      WHERE id = ? AND email_verified_at IS NULL
    `).bind(timestamp, timestamp, record.user_id),
    env.DB.prepare(`
      UPDATE email_verification_tokens SET used_at = ?
      WHERE id = ? AND used_at IS NULL
    `).bind(timestamp, record.id)
  ]);

  return json({ ok: true, verified: true }, 200, headers);
}

async function login(request, env, headers) {
  let data;
  try {
    data = await readBody(request);
  } catch {
    return error("invalid_request", 400, headers);
  }

  const email = String(data.email || "").trim().toLowerCase();
  if (!validEmail(email) || typeof data.password !== "string") {
    return error("invalid_credentials", 401, headers);
  }

  try {
    if (!await rateLimit(request, env, "login")) {
      return error("rate_limited", 429, headers);
    }

    const user = await env.DB.prepare(`
      SELECT id, password_hash, password_salt, password_iterations, email_verified_at, status
