import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(HERE, "..");
export const DEFAULT_SEED = path.join(PROJECT_ROOT, "public", "data", "students.json");
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const DEFAULT_ADMIN_PASSWORD = "545454";

export function hashPassword(password, salt = crypto.randomBytes(16)) {
  const derived = crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString("hex")}$${derived.toString("hex")}`;
}

export function verifyPassword(password, encoded) {
  try {
    const [algorithm, n, r, p, saltHex, hashHex] = String(encoded).split("$");
    if (algorithm !== "scrypt") return false;
    const expected = Buffer.from(hashHex, "hex");
    const derived = crypto.scryptSync(String(password), Buffer.from(saltHex, "hex"), expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
    });
    return expected.length === derived.length && crypto.timingSafeEqual(expected, derived);
  } catch {
    return false;
  }
}

export function sha256Hex(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function makeNonce() {
  return crypto.randomBytes(32).toString("base64url");
}

export function openStore({
  dataDir,
  seedPath = DEFAULT_SEED,
  adminPassword = process.env.ADMIN_PASSWORD || DEFAULT_ADMIN_PASSWORD,
} = {}) {
  if (!dataDir) throw new Error("dataDir مطلوب");
  dataDir = path.resolve(dataDir);
  const uploadsDir = path.join(dataDir, "uploads");
  fs.mkdirSync(uploadsDir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path.join(dataDir, "exam.sqlite"));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS students (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      class_name TEXT NOT NULL,
      class_number INTEGER NOT NULL,
      sort_order INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS submissions (
      student_id TEXT PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
      submitted_at TEXT NOT NULL,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL UNIQUE,
      mime TEXT NOT NULL,
      size INTEGER NOT NULL CHECK (size > 0),
      sha256 TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_sessions (
      token_hash TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  const seed = JSON.parse(fs.readFileSync(seedPath, "utf8"));
  if (!Array.isArray(seed.students) || seed.students.length === 0) {
    throw new Error("ملف قائمة الطلاب فارغ أو غير صالح");
  }
  if (seed.count !== undefined && seed.count !== seed.students.length) {
    throw new Error("عدد الطلاب في ملف البيانات لا يطابق الحقل count");
  }

  const upsertStudent = db.prepare(`
    INSERT INTO students (id, name, class_name, class_number, sort_order)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      class_name = excluded.class_name,
      class_number = excluded.class_number,
      sort_order = excluded.sort_order
  `);
  db.exec("BEGIN IMMEDIATE");
  try {
    seed.students.forEach((student, index) => {
      if (!student.id || !student.name || !student.className) {
        throw new Error("سجل طالب ناقص في ملف البيانات");
      }
      upsertStudent.run(
        String(student.id),
        String(student.name),
        String(student.className),
        Number(student.classNumber),
        index + 1,
      );
    });
    db.prepare("INSERT INTO settings (key, value) VALUES ('school_meta', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
      JSON.stringify({
        school: seed.school,
        academicYear: seed.academicYear,
        grade: seed.grade,
        count: seed.students.length,
        classes: seed.classes,
      }),
    );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  const getPasswordHash = db.prepare("SELECT value FROM settings WHERE key = 'admin_password_hash'");
  const setSetting = db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  );
  const previousHash = getPasswordHash.get()?.value;
  let effectivePassword = adminPassword;
  if (!effectivePassword) {
    if (previousHash) {
      effectivePassword = null;
    } else {
      effectivePassword = DEFAULT_ADMIN_PASSWORD;
    }
  }
  if (effectivePassword && !(previousHash && verifyPassword(effectivePassword, previousHash))) {
    setSetting.run("admin_password_hash", hashPassword(effectivePassword));
    db.exec("DELETE FROM admin_sessions");
  }

  const publicStudents = db
    .prepare("SELECT id, name, class_name AS className, class_number AS classNumber FROM students ORDER BY sort_order, id")
    .all()
    .map((row) => ({ ...row }));
  const meta = JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'school_meta'").get().value);

  function getPublicData() {
    return {
      ...meta,
      count: publicStudents.length,
      students: publicStudents,
    };
  }

  function findStudent(studentId) {
    const row = db.prepare("SELECT id, name, class_name AS className FROM students WHERE id = ?").get(studentId);
    return row ? { ...row } : null;
  }

  function getSubmissionRow(studentId) {
    const row = db.prepare("SELECT * FROM submissions WHERE student_id = ?").get(studentId);
    return row ? { ...row } : null;
  }

  function getOverview() {
    const rows = db
      .prepare(`
        SELECT
          s.id, s.name, s.class_name AS className, s.class_number AS classNumber, s.sort_order AS sortOrder,
          sub.submitted_at AS submittedAt, sub.original_name AS originalName,
          sub.mime, sub.size, sub.sha256
        FROM students s
        LEFT JOIN submissions sub ON sub.student_id = s.id
        ORDER BY s.sort_order, s.id
      `)
      .all()
      .map((row) => {
        const submitted = Boolean(row.submittedAt);
        return {
          id: row.id,
          name: row.name,
          className: row.className,
          classNumber: row.classNumber,
          submitted,
          submission: submitted
            ? {
                submittedAt: row.submittedAt,
                originalName: row.originalName,
                mime: row.mime,
                size: row.size,
                sha256: row.sha256,
              }
            : null,
        };
      });
    const total = rows.length;
    const completed = rows.filter((row) => row.submitted).length;
    const pending = total - completed;
    const byClass = [];
    for (const classNumber of [...new Set(rows.map((row) => row.classNumber))].sort((a, b) => a - b)) {
      const classRows = rows.filter((row) => row.classNumber === classNumber);
      const classCompleted = classRows.filter((row) => row.submitted).length;
      byClass.push({
        classNumber,
        className: classRows[0]?.className ?? `ثاني متوسط - ${classNumber}`,
        total: classRows.length,
        completed: classCompleted,
        pending: classRows.length - classCompleted,
        rate: classRows.length ? Math.round((classCompleted / classRows.length) * 1000) / 10 : 0,
      });
    }
    return {
      generatedAt: new Date().toISOString(),
      stats: {
        total,
        completed,
        pending,
        rate: total ? Math.round((completed / total) * 1000) / 10 : 0,
      },
      byClass,
      students: rows,
    };
  }

  function createSubmission({ studentId, originalName, mime, extension, buffer, sha256 }) {
    const existingBefore = getSubmissionRow(studentId);
    if (existingBefore) return { ok: false, reason: "already_submitted" };
    const storedName = `submission-${studentId}-${crypto.randomUUID()}${extension}`;
    const target = path.join(uploadsDir, storedName);
    const submittedAt = new Date().toISOString();
    db.exec("BEGIN IMMEDIATE");
    try {
      const existing = getSubmissionRow(studentId);
      if (existing) {
        db.exec("ROLLBACK");
        return { ok: false, reason: "already_submitted" };
      }
      fs.writeFileSync(target, buffer, { flag: "wx", mode: 0o600 });
      db.prepare(`
        INSERT INTO submissions (student_id, submitted_at, original_name, stored_name, mime, size, sha256)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(studentId, submittedAt, originalName, storedName, mime, buffer.length, sha256);
      db.exec("COMMIT");
      return {
        ok: true,
        submission: { studentId, submittedAt, originalName, mime, size: buffer.length, sha256 },
      };
    } catch (error) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // المعاملة قد تكون أُغلقت تلقائيًا.
      }
      try {
        fs.unlinkSync(target);
      } catch {
        // لم يُكتب الملف بعد.
      }
      throw error;
    }
  }

  function getEvidenceRecord(studentId) {
    const row = db
      .prepare(`
        SELECT sub.student_id AS studentId, sub.stored_name AS storedName, sub.mime, sub.size,
               sub.original_name AS originalName, sub.submitted_at AS submittedAt,
               s.name, s.class_name AS className
        FROM submissions sub JOIN students s ON s.id = sub.student_id
        WHERE sub.student_id = ?
      `)
      .get(studentId);
    return row ? { ...row } : null;
  }

  function revokeSubmission(studentId) {
    const record = getEvidenceRecord(studentId);
    if (!record) return { ok: false, reason: "not_found" };
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("DELETE FROM submissions WHERE student_id = ?").run(studentId);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    try {
      fs.unlinkSync(path.join(uploadsDir, path.basename(record.storedName)));
    } catch (error) {
      if (error.code !== "ENOENT") console.error("تعذر حذف ملف الشاهد:", error.message);
    }
    return { ok: true };
  }

  function verifyAdminPassword(password) {
    const hash = getPasswordHash.get()?.value;
    return Boolean(hash) && verifyPassword(password, hash);
  }

  function createSession() {
    const now = Date.now();
    const token = makeNonce();
    const expiresAt = now + SESSION_TTL_MS;
    db.prepare("DELETE FROM admin_sessions WHERE expires_at <= ?").run(now);
    db.prepare("INSERT INTO admin_sessions (token_hash, expires_at, created_at) VALUES (?, ?, ?)").run(
      sha256Hex(token),
      expiresAt,
      now,
    );
    return { token, expiresAt: new Date(expiresAt).toISOString() };
  }

  function verifySession(token) {
    if (typeof token !== "string" || token.length < 32 || token.length > 128) return false;
    const hash = sha256Hex(token);
    const row = db.prepare("SELECT expires_at FROM admin_sessions WHERE token_hash = ?").get(hash);
    if (!row) return false;
    if (row.expires_at <= Date.now()) {
      db.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").run(hash);
      return false;
    }
    return true;
  }

  function revokeSession(token) {
    if (typeof token !== "string" || !token) return false;
    const result = db.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").run(sha256Hex(token));
    return result.changes > 0;
  }

  function close() {
    db.close();
  }

  return {
    db,
    dataDir,
    uploadsDir,
    getPublicData,
    findStudent,
    getOverview,
    createSubmission,
    getEvidenceRecord,
    revokeSubmission,
    verifyAdminPassword,
    createSession,
    verifySession,
    revokeSession,
    close,
  };
}
