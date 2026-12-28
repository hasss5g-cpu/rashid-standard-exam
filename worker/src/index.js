// الخادم الدائم للبوابة: Cloudflare Worker + D1 للحالة + KV للشواهد.
// الواجهة (GitHub Pages) تتصل به عبر HTTPS ولا تحفظ أي أسرار هنا.
import studentsPayload from "../../public/data/students.json";

const students = studentsPayload.students;
const studentById = new Map(students.map((student) => [student.id, student]));
const encoder = new TextEncoder();

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 6;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

class ApiError extends Error {
  constructor(status, code, message, headers = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

const fail = (status, code, message, headers = {}) => new ApiError(status, code, message, headers);

function jsonResponse(body, { status = 200, cors = {}, headers = {} } = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
      ...cors,
      ...headers,
    },
  });
}

function errorResponse(error, cors) {
  if (error instanceof ApiError) {
    return jsonResponse(
      { error: error.code, message: error.message },
      { status: error.status, cors, headers: error.headers },
    );
  }
  console.error("Worker error", error && error.stack ? error.stack : error);
  return jsonResponse(
    { error: "internal_error", message: "حدث خطأ غير متوقع في الخادم. حاول مرة أخرى." },
    { status: 500, cors },
  );
}

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((value) => value.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

function corsFor(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return { allowed: true, headers: {} };
  const allowed = allowedOrigins(env);
  if (allowed.includes("*") || allowed.includes(origin.replace(/\/+$/, ""))) {
    return { allowed: true, headers: { "Access-Control-Allow-Origin": origin, Vary: "Origin" } };
  }
  return { allowed: false, headers: {} };
}

function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256Bytes(value) {
  const data = typeof value === "string" ? encoder.encode(value) : value;
  return new Uint8Array(await crypto.subtle.digest("SHA-256", data));
}

async function sha256Hex(value) {
  return toHex(await sha256Bytes(value));
}

function safeEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a[index] ^ b[index];
  return difference === 0;
}

function base64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function newSessionToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

function bearerToken(request) {
  const header = String(request.headers.get("Authorization") || "");
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : null;
}

async function requireAdmin(request, env) {
  const token = bearerToken(request);
  if (!token || token.length < 32 || token.length > 128) {
    throw fail(401, "unauthorized", "انتهت جلسة الإدارة أو أنها غير صالحة. سجّل الدخول مرة أخرى.");
  }
  const hash = await sha256Hex(token);
  const row = await env.DB.prepare("SELECT expires_at FROM admin_sessions WHERE token_hash = ?")
    .bind(hash)
    .first();
  if (!row) {
    throw fail(401, "unauthorized", "انتهت جلسة الإدارة أو أنها غير صالحة. سجّل الدخول مرة أخرى.");
  }
  if (Number(row.expires_at) <= Date.now()) {
    await env.DB.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(hash).run();
    throw fail(401, "unauthorized", "انتهت جلسة الإدارة. سجّل الدخول مرة أخرى.");
  }
  return { token, hash };
}

async function verifyAdminPassword(env, candidate) {
  if (typeof env.ADMIN_PASSWORD !== "string" || !env.ADMIN_PASSWORD) return false;
  if (typeof candidate !== "string" || candidate.length === 0 || candidate.length > 128) return false;
  const [candidateHash, expectedHash] = await Promise.all([
    sha256Bytes(candidate),
    sha256Bytes(env.ADMIN_PASSWORD),
  ]);
  return safeEqual(candidateHash, expectedHash);
}

async function readJson(request, maxBytes = 16 * 1024) {
  const contentType = String(request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    throw fail(415, "unsupported_media_type", "نوع محتوى الطلب غير مدعوم.");
  }
  const text = await request.text();
  if (text.length > maxBytes) throw fail(413, "payload_too_large", "حجم الطلب أكبر من المسموح.");
  try {
    return text.trim() ? JSON.parse(text) : {};
  } catch {
    throw fail(400, "invalid_json", "تعذر قراءة الطلب؛ أعد المحاولة.");
  }
}

function cleanFilename(filename, extension) {
  let base = String(filename || "")
    .split(/[\\/]/)
    .pop()
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 180);
  if (!base) base = `شاهد-الشاشة${extension}`;
  return base;
}

function detectImage(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mime: "image/png", extension: ".png" };
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: "image/jpeg", extension: ".jpg" };
  }
  const ascii = (start, end) => String.fromCharCode(...buffer.slice(start, end));
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") {
    return { mime: "image/webp", extension: ".webp" };
  }
  return null;
}

function publicStudentsPayload() {
  return {
    school: studentsPayload.school,
    academicYear: studentsPayload.academicYear,
    grade: studentsPayload.grade,
    count: studentsPayload.count,
    classes: studentsPayload.classes,
    students,
  };
}

async function route(request, env) {
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method || "GET";

  if (pathname === "/api/health") {
    if (method !== "GET") throw fail(405, "method_not_allowed", "طريقة الطلب غير مدعومة.");
    await env.DB.prepare("SELECT 1 AS ok").first();
    return jsonResponse({ ok: true, service: "rashid-standard-exam-worker", time: new Date().toISOString() });
  }

  if (pathname === "/api/students") {
    if (method !== "GET") throw fail(405, "method_not_allowed", "طريقة الطلب غير مدعومة.");
    return jsonResponse(publicStudentsPayload());
  }

  if (pathname === "/api/submissions") {
    if (method !== "POST") throw fail(405, "method_not_allowed", "طريقة الطلب غير مدعومة.");
    const contentType = String(request.headers.get("Content-Type") || "").toLowerCase();
    if (!contentType.startsWith("multipart/form-data")) {
      throw fail(415, "unsupported_media_type", "يجب إرسال الشاهد بصيغة نموذج رفع ملفات.");
    }
    const declaredLength = Number(request.headers.get("Content-Length") || 0);
    if (declaredLength > MAX_UPLOAD_BYTES + 512 * 1024) {
      throw fail(413, "payload_too_large", "حجم صورة الشاهد أكبر من 10 ميجابايت.");
    }
    let form;
    try {
      form = await request.formData();
    } catch {
      throw fail(400, "invalid_request", "تعذر قراءة بيانات الرفع؛ أعد المحاولة.");
    }
    const studentId = String(form.get("studentId") || "").trim();
    if (!studentId) throw fail(400, "student_required", "اختر اسمك من القائمة أولًا.");
    if (String(form.get("acknowledgment") || "").toLowerCase() !== "true") {
      throw fail(400, "invalid_acknowledgment", "يجب تأكيد الإقرار بأنك أديت الاختبار قبل الإرسال.");
    }
    const student = studentById.get(studentId);
    if (!student) throw fail(404, "student_not_found", "الاسم المحدد غير موجود في قائمة الطلاب.");
    const evidence = form.get("evidence");
    if (!evidence || typeof evidence === "string" || typeof evidence.arrayBuffer !== "function") {
      throw fail(400, "evidence_required", "أرفق صورة شاشة تثبت أداء الاختبار.");
    }
    if (Number(evidence.size) > MAX_UPLOAD_BYTES) {
      throw fail(413, "payload_too_large", "حجم صورة الشاهد أكبر من 10 ميجابايت.");
    }
    if (Number(evidence.size) === 0) {
      throw fail(400, "evidence_required", "أرفق صورة شاشة تثبت أداء الاختبار.");
    }
    const bytes = new Uint8Array(await evidence.arrayBuffer());
    const imageType = detectImage(bytes);
    if (!imageType) {
      throw fail(415, "unsupported_image", "الملف المرفوع ليس صورة صالحة. أرفق لقطة شاشة بصيغة PNG أو JPG أو WebP.");
    }
    const existing = await env.DB.prepare("SELECT student_id FROM submissions WHERE student_id = ?")
      .bind(studentId)
      .first();
    if (existing) {
      throw fail(
        409,
        "already_submitted",
        "تم تسجيل إتمام الاختبار لهذا الاسم مسبقًا. راجع إدارة المدرسة إذا كان هناك خطأ في الشاهد.",
      );
    }
    const originalName = cleanFilename(evidence.name, imageType.extension);
    const storedKey = `submissions/${studentId}/${crypto.randomUUID()}${imageType.extension}`;
    const submittedAt = new Date().toISOString();
    const hash = await sha256Hex(bytes);
    await env.EVIDENCE.put(storedKey, bytes);
    try {
      await env.DB.prepare(
        `INSERT INTO submissions (student_id, submitted_at, original_name, stored_key, mime, size, sha256)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(studentId, submittedAt, originalName, storedKey, imageType.mime, bytes.byteLength, hash)
        .run();
    } catch (error) {
      await env.EVIDENCE.delete(storedKey).catch(() => {});
      if (/UNIQUE/i.test(String(error))) {
        throw fail(
          409,
          "already_submitted",
          "تم تسجيل إتمام الاختبار لهذا الاسم مسبقًا. راجع إدارة المدرسة إذا كان هناك خطأ في الشاهد.",
        );
      }
      throw error;
    }
    return jsonResponse(
      {
        ok: true,
        message: "تم توثيق إتمام الاختبار واستلام الشاهد بنجاح.",
        student: { id: student.id, name: student.name, className: student.className },
        submission: {
          studentId,
          submittedAt,
          originalName,
          mime: imageType.mime,
          size: bytes.byteLength,
          sha256: hash,
        },
      },
      { status: 201 },
    );
  }

  if (pathname === "/api/admin/login") {
    if (method !== "POST") throw fail(405, "method_not_allowed", "طريقة الطلب غير مدعومة.");
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const now = Date.now();
    const failure = await env.DB.prepare(
      "SELECT COUNT(*) AS count, MIN(attempted_at) AS oldest FROM login_attempts WHERE ip = ? AND attempted_at > ?",
    )
      .bind(ip, now - LOGIN_WINDOW_MS)
      .first();
    if (Number(failure?.count || 0) >= LOGIN_MAX_ATTEMPTS) {
      const retryAfter = Math.max(1, Math.ceil((Number(failure.oldest) + LOGIN_WINDOW_MS - now) / 1000));
      throw fail(
        429,
        "rate_limited",
        `تم إيقاف محاولات الدخول مؤقتًا. حاول مجددًا بعد ${Math.ceil(retryAfter / 60)} دقيقة.`,
        { "Retry-After": String(retryAfter) },
      );
    }
    const body = await readJson(request);
    if (typeof body.password !== "string" || body.password.length === 0 || body.password.length > 128) {
      throw fail(400, "password_required", "أدخل كلمة مرور الإدارة.");
    }
    if (!(await verifyAdminPassword(env, body.password))) {
      await env.DB.prepare("INSERT INTO login_attempts (ip, attempted_at) VALUES (?, ?)").bind(ip, now).run();
      await env.DB.prepare("DELETE FROM login_attempts WHERE attempted_at < ?").bind(now - LOGIN_WINDOW_MS).run();
      throw fail(401, "invalid_password", "كلمة المرور غير صحيحة.");
    }
    await env.DB.prepare("DELETE FROM login_attempts WHERE ip = ?").bind(ip).run();
    await env.DB.prepare("DELETE FROM admin_sessions WHERE expires_at <= ?").bind(now).run();
    const token = newSessionToken();
    const expiresAt = now + SESSION_TTL_MS;
    await env.DB.prepare("INSERT INTO admin_sessions (token_hash, expires_at, created_at) VALUES (?, ?, ?)")
      .bind(await sha256Hex(token), expiresAt, now)
      .run();
    return jsonResponse({ ok: true, token, expiresAt: new Date(expiresAt).toISOString() });
  }

  if (pathname === "/api/admin/logout") {
    if (method !== "POST") throw fail(405, "method_not_allowed", "طريقة الطلب غير مدعومة.");
    const token = bearerToken(request);
    if (token) {
      await env.DB.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
    }
    return jsonResponse({ ok: true });
  }

  if (pathname === "/api/admin/overview") {
    if (method !== "GET") throw fail(405, "method_not_allowed", "طريقة الطلب غير مدعومة.");
    await requireAdmin(request, env);
    const allSubmissions = await env.DB.prepare(
      "SELECT student_id, submitted_at, original_name, mime, size, sha256 FROM submissions",
    ).all();
    const byStudent = new Map((allSubmissions.results || []).map((row) => [row.student_id, row]));
    const groups = new Map();
    let completed = 0;
    const rows = students.map((student) => {
      if (!groups.has(student.classNumber)) {
        groups.set(student.classNumber, {
          classNumber: student.classNumber,
          className: `ثاني متوسط - ${student.classNumber}`,
          total: 0,
          completed: 0,
          pending: 0,
          rate: 0,
        });
      }
      const group = groups.get(student.classNumber);
      group.total += 1;
      const row = byStudent.get(student.id);
      if (row) completed += 1;
      return {
        id: student.id,
        name: student.name,
        className: student.className,
        classNumber: student.classNumber,
        submitted: Boolean(row),
        submission: row
          ? {
              submittedAt: row.submitted_at,
              originalName: row.original_name,
              mime: row.mime,
              size: Number(row.size),
              sha256: row.sha256,
            }
          : null,
      };
    });
    for (const row of rows) {
      if (row.submitted) groups.get(row.classNumber).completed += 1;
    }
    const byClass = Array.from(groups.values())
      .sort((a, b) => a.classNumber - b.classNumber)
      .map((group) => ({
        ...group,
        pending: group.total - group.completed,
        rate: group.total ? Math.round((group.completed / group.total) * 1000) / 10 : 0,
      }));
    const total = rows.length;
    return jsonResponse({
      generatedAt: new Date().toISOString(),
      stats: {
        total,
        completed,
        pending: total - completed,
        rate: total ? Math.round((completed / total) * 1000) / 10 : 0,
      },
      byClass,
      students: rows,
    });
  }

  const evidenceMatch = /^\/api\/admin\/submissions\/([A-Za-z0-9_-]+)\/evidence$/.exec(pathname);
  if (evidenceMatch) {
    if (method !== "GET") throw fail(405, "method_not_allowed", "طريقة الطلب غير مدعومة.");
    await requireAdmin(request, env);
    const studentId = decodeURIComponent(evidenceMatch[1]);
    const record = await env.DB.prepare(
      "SELECT student_id, stored_key, mime, original_name FROM submissions WHERE student_id = ?",
    )
      .bind(studentId)
      .first();
    if (!record) throw fail(404, "evidence_not_found", "لا يوجد شاهد مسجّل لهذا الطالب.");
    const bytes = await env.EVIDENCE.get(record.stored_key, "arrayBuffer");
    if (!bytes) throw fail(404, "evidence_missing", "ملف الشاهد غير موجود على الخادم.");
    const extension = record.mime === "image/png" ? ".png" : record.mime === "image/webp" ? ".webp" : ".jpg";
    const cors = corsFor(request, env);
    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": record.mime,
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": `inline; filename="evidence-${studentId}${extension}"; filename*=UTF-8''${encodeURIComponent(record.original_name)}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "X-Robots-Tag": "noindex, nofollow, noarchive",
        ...cors.headers,
      },
    });
  }

  const revokeMatch = /^\/api\/admin\/submissions\/([A-Za-z0-9_-]+)$/.exec(pathname);
  if (revokeMatch) {
    if (method !== "DELETE") throw fail(405, "method_not_allowed", "طريقة الطلب غير مدعومة.");
    await requireAdmin(request, env);
    const studentId = decodeURIComponent(revokeMatch[1]);
    const record = await env.DB.prepare("SELECT stored_key FROM submissions WHERE student_id = ?")
      .bind(studentId)
      .first();
    if (!record) throw fail(404, "evidence_not_found", "لا يوجد تسليم مسجّل لهذا الطالب.");
    await env.DB.prepare("DELETE FROM submissions WHERE student_id = ?").bind(studentId).run();
    await env.EVIDENCE.delete(record.stored_key).catch((error) => console.error("تعذر حذف الشاهد من KV", error));
    return jsonResponse({ ok: true, message: "تم إلغاء التسليم وإتاحة إعادة الإرسال للطالب." });
  }

  throw fail(404, "not_found", "المسار المطلوب غير موجود.");
}

export default {
  async fetch(request, env) {
    const cors = corsFor(request, env);
    if (!cors.allowed) {
      return jsonResponse(
        { error: "origin_not_allowed", message: "هذا المصدر غير مسموح له بالوصول إلى الخدمة." },
        { status: 403 },
      );
    }
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...cors.headers,
          "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Authorization, Content-Type",
          "Access-Control-Max-Age": "600",
        },
      });
    }
    try {
      const response = await route(request, env);
      if (Object.keys(cors.headers).length === 0) return response;
      const headers = new Headers(response.headers);
      for (const [name, value] of Object.entries(cors.headers)) headers.set(name, value);
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    } catch (error) {
      return errorResponse(error, cors.headers);
    }
  },
};
