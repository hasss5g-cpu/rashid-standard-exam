-- قاعدة D1 لبوابة الاختبار المعياري (الخادم الدائم على Cloudflare Workers).
CREATE TABLE IF NOT EXISTS submissions (
  student_id TEXT PRIMARY KEY,
  submitted_at TEXT NOT NULL,
  original_name TEXT NOT NULL,
  stored_key TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ip TEXT NOT NULL,
  attempted_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_login_attempts_ip_time ON login_attempts (ip, attempted_at);
