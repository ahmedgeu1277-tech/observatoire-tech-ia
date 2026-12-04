-- ============================================================
-- ZYVERIQ — Migration 0004
-- Direction, modération et sécurité renforcée
-- ============================================================

-- 1. Modération des commentaires existants
ALTER TABLE feedback_comments
ADD COLUMN moderated_at TEXT;

ALTER TABLE feedback_comments
ADD COLUMN moderated_by TEXT;

ALTER TABLE feedback_comments
ADD COLUMN moderation_note TEXT;

CREATE INDEX IF NOT EXISTS idx_feedback_comments_status_created
ON feedback_comments(status, created_at);

-- 2. Enregistrements privés de Direction
CREATE TABLE IF NOT EXISTS direction_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK (
        kind IN ('mission', 'meeting', 'decision', 'document')
    ),
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (
        status IN ('draft', 'active', 'completed', 'archived')
    ),
    credits INTEGER NOT NULL DEFAULT 0 CHECK (credits >= 0),
    box_file_id TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_direction_records_created
ON direction_records(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_direction_records_status
ON direction_records(status);

-- 3. Table d'audit unique (Direction + alertes Honeytokens)
CREATE TABLE IF NOT EXISTS audit_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type TEXT NOT NULL,
    actor TEXT,
    path TEXT,
    ip_hash TEXT,
    created_at TEXT NOT NULL,
    details TEXT
);

CREATE INDEX IF NOT EXISTS idx_audit_events_created
ON audit_events(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_events_type
ON audit_events(event_type);

CREATE INDEX IF NOT EXISTS idx_audit_events_security
ON audit_events(event_type, path, ip_hash);

-- 4. Limitation des requêtes publiques
CREATE TABLE IF NOT EXISTS feedback_rate_limits (
    rate_key TEXT PRIMARY KEY,
    window_started_at INTEGER NOT NULL,
    request_count INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_feedback_rate_limits_window
ON feedback_rate_limits(window_started_at);
