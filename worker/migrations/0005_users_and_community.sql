-- ZYVERIQ — Migration 0005
-- Comptes, sessions, vérification e-mail et confrontations.
-- Base existante : zyveriq-main
-- Migration à exécuter une seule fois.

PRAGMA foreign_keys = ON;

-- 1. Compléter la table users existante.
ALTER TABLE users ADD COLUMN email TEXT;
ALTER TABLE users ADD COLUMN email_normalized TEXT;
ALTER TABLE users ADD COLUMN password_hash TEXT;
ALTER TABLE users ADD COLUMN password_salt TEXT;
ALTER TABLE users ADD COLUMN password_iterations INTEGER NOT NULL DEFAULT 310000;
ALTER TABLE users ADD COLUMN email_verified_at TEXT;
ALTER TABLE users ADD COLUMN points_cache INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN division TEXT NOT NULL DEFAULT 'Bronze';

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_normalized
ON users(email_normalized)
WHERE email_normalized IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_users_points
ON users(points_cache DESC);

-- 2. Sessions : uniquement le hash du jeton est conservé.
CREATE TABLE IF NOT EXISTS user_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    last_used_at TEXT NOT NULL,
    revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_sessions_user
ON user_sessions(user_id, expires_at);

CREATE INDEX IF NOT EXISTS idx_sessions_expiration
ON user_sessions(expires_at);

-- 3. Jetons de vérification d'adresse.
CREATE TABLE IF NOT EXISTS email_verification_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_email_tokens_user
ON email_verification_tokens(user_id, expires_at);

-- 4. Limitation anti-spam par empreinte HMAC (aucune IP brute).
CREATE TABLE IF NOT EXISTS auth_rate_limits (
    id TEXT PRIMARY KEY,
    fingerprint TEXT NOT NULL,
    action TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_lookup
ON auth_rate_limits(fingerprint, action, created_at);

-- 5. Confrontations entre deux membres.
CREATE TABLE IF NOT EXISTS duels (
    id TEXT PRIMARY KEY,
    challenge_id TEXT NOT NULL REFERENCES challenges(id),
    challenger_id TEXT NOT NULL REFERENCES users(id),
    opponent_id TEXT NOT NULL REFERENCES users(id),
    challenger_submission_id TEXT REFERENCES challenge_submissions(id),
    opponent_submission_id TEXT REFERENCES challenge_submissions(id),
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK(status IN ('pending','active','resolved','cancelled')),
    winner_user_id TEXT REFERENCES users(id),
    challenger_score INTEGER NOT NULL DEFAULT 0,
    opponent_score INTEGER NOT NULL DEFAULT 0,
    points_awarded INTEGER NOT NULL DEFAULT 0
      CHECK(points_awarded BETWEEN 0 AND 100),
    created_at TEXT NOT NULL,
    resolved_at TEXT,
    CHECK(challenger_id <> opponent_id)
);

CREATE INDEX IF NOT EXISTS idx_duels_challenger
ON duels(challenger_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_duels_opponent
ON duels(opponent_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_duels_status
ON duels(status, created_at DESC);

-- 6. Historique des récompenses de confrontations.
CREATE TABLE IF NOT EXISTS duel_rewards (
    id TEXT PRIMARY KEY,
    duel_id TEXT NOT NULL REFERENCES duels(id),
    user_id TEXT NOT NULL REFERENCES users(id),
    points INTEGER NOT NULL CHECK(points BETWEEN 0 AND 100),
    created_at TEXT NOT NULL,
    UNIQUE(duel_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_duel_rewards_user
ON duel_rewards(user_id, created_at DESC);

-- 7. Vue publique du classement.
CREATE VIEW IF NOT EXISTS public_leaderboard AS
SELECT
    id,
    pseudonym,
    points_cache AS points,
    division
FROM users
WHERE
    email_verified_at IS NOT NULL
    AND status = 'active';
