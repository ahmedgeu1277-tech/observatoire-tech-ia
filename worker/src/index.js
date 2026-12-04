import { handleCommunityAuth } from "./community_auth.js";

// ============================================================
// ZYVERIQ — CLOUDFLARE WORKER PRINCIPAL
// API publique, Direction privée, Communauté et Honeytokens
// ============================================================

const MAX_REQUEST_BYTES = 10_000;
const MAX_PSEUDONYM_LENGTH = 30;
const MAX_COMMENT_LENGTH = 1_000;
const MAX_RECORD_TITLE_LENGTH = 150;
const MAX_RECORD_BODY_LENGTH = 10_000;

const COMMENT_RATE_SECONDS = 600;
const HONEYPOT_RATE_SECONDS = 60;

const DEFAULT_ORIGINS = [
  "https://github.io",
  "https://github.io",
  "http://127.0.0.1:4173",
];

const HONEYPOT_PATHS = new Set([
  "/api/admin/export-keys",
  "/api/admin/backup",
  "/api/internal/secrets",
  "/backup.sql",
  "/.env",
  "/.git/config",
  "/config.php",
  "/adminer.php",
  "/phpmyadmin",
]);

const ALLOWED_RECORD_KINDS = new Set([
  "mission",
  "meeting",
  "decision",
  "document",
]);

const ALLOWED_RECORD_STATUSES = new Set([
  "draft",
  "active",
  "completed",
  "archived",
]);

// ============================================================
// RÉPONSES ET EN-TÊTES DE SÉCURITÉ
// ============================================================

function jsonResponse(data, status = 200, headers = {}) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Content-Type", "application/json; charset=utf-8");
  responseHeaders.set("Cache-Control", "no-store");

  return new Response(JSON.stringify(data), {
    status,
    headers: responseHeaders,
  });
}

function success(data = {}, status = 200) {
  return jsonResponse({ ok: true, ...data }, status);
}

function failure(error, status = 400) {
  return jsonResponse({ ok: false, error }, status);
}

function applySecurityHeaders(response) {
  const headers = new Headers(response.headers);

  headers.set(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data:",
      "font-src 'self'",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join("; ")
  );

  headers.set("X-Frame-Options", "DENY");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// ============================================================
// CORS
// ============================================================

function getAllowedOrigins(env) {
  const extra = String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  return new Set([...DEFAULT_ORIGINS, ...extra]);
}

function getCorsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowedOrigins = getAllowedOrigins(env);

  const headers = new Headers({
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
  });

  if (origin && allowedOrigins.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Credentials", "true");
  }

  return headers;
}

function isOriginAllowed(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  return getAllowedOrigins(env).has(origin);
}

// ============================================================
// UTILITAIRES & CRYPTOGRAPHIE
// ============================================================

function normalizeString(value) {
  if (typeof value !== "string") return "";
  return value.normalize("NFC").trim();
}

async function readJson(request) {
  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > MAX_REQUEST_BYTES) {
    throw new Error("REQUEST_TOO_LARGE");
  }

  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_REQUEST_BYTES) {
    throw new Error("REQUEST_TOO_LARGE");
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new Error("INVALID_JSON");
  }
}

function isValidEmail(email) {
  return (
    typeof email === "string" &&
    email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  );
}

function base64UrlToBytes(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function decodeJwtPart(value) {
  const bytes = base64UrlToBytes(value);
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function hmacSha256(value, secret) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return Array.from(new Uint8Array(signature))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function getRequestFingerprint(request, env) {
  const secret = env.FEEDBACK_HASH_SECRET;
  if (!secret) {
    throw new Error("FEEDBACK_HASH_SECRET_NOT_CONFIGURED");
  }
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  return hmacSha256(ip, secret);
}

// ============================================================
// CLOUDFLARE ACCESS — VÉRIFICATION JWT DIRECTION
// ============================================================

let jwksCache = null;
let jwksCacheExpiresAt = 0;

async function getAccessJwks(teamDomain) {
  const now = Date.now();
  if (jwksCache && now < jwksCacheExpiresAt) {
    return jwksCache;
  }

  const response = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`, {
    headers: { "Accept": "application/json" },
  });

  if (!response.ok) {
    throw new Error("ACCESS_JWKS_UNAVAILABLE");
  }

  const data = await response.json();
  if (!Array.isArray(data.keys)) {
    throw new Error("ACCESS_JWKS_INVALID");
  }

  jwksCache = data.keys;
  jwksCacheExpiresAt = now + 5 * 60 * 1000;
  return jwksCache;
}

async function verifyAccessJwt(request, env) {
  const authorization = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!authorization) return null;

  const parts = authorization.split(".");
  if (parts.length !== 3) return null;

  const [encodedHeader, encodedPayload, encodedSignature] = parts;

  try {
    const header = decodeJwtPart(encodedHeader);
    const payload = decodeJwtPart(encodedPayload);

    if (header.alg !== "RS256" || !header.kid) return null;

    const teamDomain = String(env.ACCESS_TEAM_DOMAIN || "")
      .replace(/^https?:\/\//, "")
      .replace(/\/$/, "");
    const audience = String(env.ACCESS_AUD || "");

    if (!teamDomain || !audience) return null;

    const issuer = `https://${teamDomain}`;
    if (payload.iss !== issuer) return null;

    const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!audiences.includes(audience)) return null;

    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== "number" || payload.exp <= now) return null;
    if (typeof payload.nbf === "number" && payload.nbf > now) return null;
    if (typeof payload.iat === "number" && payload.iat > now + 60) return null;

    const keys = await getAccessJwks(teamDomain);
    const jwk = keys.find((candidate) => candidate.kid === header.kid);
    if (!jwk) return null;

    const publicKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );

    const signature = base64UrlToBytes(encodedSignature);
    const signedContent = new TextEncoder().encode(
      `${encodedHeader}.${encodedPayload}`
    );

    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      publicKey,
      signature,
      signedContent
    );

    if (!valid) return null;

    const email = String(payload.email || "").toLowerCase();
    if (!isValidEmail(email)) return null;

    return { email, subject: payload.sub || null };
  } catch {
    return null;
  }
}

async function requireAdmin(request, env) {
  const identity = await verifyAccessJwt(request, env);
  if (!identity) {
    return { ok: false, response: failure("Authentification requise.", 401) };
  }

  const allowedAdmins = String(env.ADMIN_EMAILS || "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);

  if (!allowedAdmins.includes(identity.email)) {
    return { ok: false, response: failure("Accès interdit.", 403) };
  }

  return { ok: true, identity };
}

// ============================================================
// AUDIT & LIMITATION DES REQUÊTES
// ============================================================

async function writeAuditEvent(
  env,
  { eventType, actor = null, path = null, ipHash = null, details = null }
) {
  await env.DB.prepare(`
    INSERT INTO audit_events (event_type, actor, path, ip_hash, created_at, details)
    VALUES (?, ?, ?, ?, ?, ?)
  `)
    .bind(
      eventType,
      actor,
      path,
      ipHash,
      new Date().toISOString(),
      details ? JSON.stringify(details) : null
    )
    .run();
}

async function checkRateLimit(env, key, windowSeconds, maxRequests) {
  const now = Math.floor(Date.now() / 1000);

  const existing = await env.DB.prepare(`
    SELECT window_started_at, request_count
    FROM feedback_rate_limits
    WHERE rate_key = ?
  `)
    .bind(key)
    .first();

  if (!existing || now - existing.window_started_at >= windowSeconds) {
    await env.DB.prepare(`
      INSERT INTO feedback_rate_limits (rate_key, window_started_at, request_count)

