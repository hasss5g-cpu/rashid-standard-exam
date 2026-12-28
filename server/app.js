import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import Busboy from "busboy";
import { PROJECT_ROOT, openStore, sha256Hex } from "./db.js";

const PUBLIC_DIR = path.join(PROJECT_ROOT, "public");
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_JSON_BYTES = 16 * 1024;

const STATIC_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

function apiError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  error.expose = true;
  return error;
}

function sendJson(res, status, body, extraHeaders = {}) {
  if (res.writableEnded) return;
  const payload = Buffer.from(JSON.stringify(body), "utf8");
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": payload.length,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  });
  res.end(payload);
}

function baseSecurityHeaders() {
  return {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
  };
}

function readJsonBody(req, limit = MAX_JSON_BYTES) {
  return new Promise((resolve, reject) => {
    const type = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (type !== "application/json") {
      req.resume();
      reject(apiError(415, "unsupported_media_type", "نوع محتوى الطلب غير مدعوم."));
      return;
    }
    const chunks = [];
    let total = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > limit) {
        tooLarge = true;
        chunks.length = 0;
      } else if (!tooLarge) {
        chunks.push(chunk);
      }
    });
    req.on("end", () => {
      if (tooLarge) {
        reject(apiError(413, "payload_too_large", "حجم الطلب أكبر من المسموح."));
        return;
      }
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(apiError(400, "invalid_json", "تعذر قراءة الطلب؛ أعد المحاولة."));
      }
    });
    req.on("error", () => reject(apiError(400, "bad_request", "انقطع الاتصال أثناء إرسال الطلب.")));
  });
}

function parseMultipart(req) {
  return new Promise((resolve, reject) => {
    let busboy;
    try {
      busboy = Busboy({
        headers: req.headers,
        defParamCharset: "utf8",
        limits: {
          fileSize: MAX_UPLOAD_BYTES,
          files: 1,
          fields: 6,
          fieldSize: 4096,
          parts: 8,
        },
      });
    } catch {
      req.resume();
      reject(apiError(400, "invalid_request", "طلب الرفع غير صالح."));
      return;
    }

    const fields = {};
    let evidence = null;
    let sawEvidence = false;
    let fileTooLarge = false;
    let tooManyParts = false;
    let unexpectedFile = false;
    let failed = false;

    busboy.on("field", (name, value, info) => {
      if (info.nameTruncated || info.valueTruncated) return;
      if (name === "studentId" || name === "acknowledgment") fields[name] = value;
    });

    busboy.on("file", (name, stream, info) => {
      if (name !== "evidence" || sawEvidence) {
        if (name !== "evidence") unexpectedFile = true;
        stream.resume();
        return;
      }
      sawEvidence = true;
      const chunks = [];
      let size = 0;
      stream.on("data", (chunk) => {
        if (fileTooLarge) return;
        size += chunk.length;
        chunks.push(chunk);
      });
      stream.on("limit", () => {
        fileTooLarge = true;
        chunks.length = 0;
      });
      stream.on("error", () => {
        failed = true;
        reject(apiError(400, "upload_failed", "تعذر استلام الصورة؛ أعد المحاولة."));
      });
      stream.on("end", () => {
        if (!fileTooLarge) {
          evidence = {
            filename: info.filename || "",
            declaredMime: info.mimeType || "",
            buffer: Buffer.concat(chunks),
            size,
          };
        }
      });
    });

    busboy.on("filesLimit", () => {
      tooManyParts = true;
    });
    busboy.on("fieldsLimit", () => {
      tooManyParts = true;
    });
    busboy.on("partsLimit", () => {
      tooManyParts = true;
    });
    busboy.on("error", () => {
      if (failed) return;
      failed = true;
      reject(apiError(400, "invalid_request", "تعذر قراءة بيانات الرفع؛ أعد المحاولة."));
    });
    busboy.on("close", () => {
      if (failed) return;
      if (fileTooLarge) {
        reject(apiError(413, "payload_too_large", "حجم صورة الشاهد أكبر من 10 ميجابايت."));
      } else if (tooManyParts || unexpectedFile) {
        reject(apiError(400, "invalid_request", "طلب الرفع يحتوي على حقول غير متوقعة."));
      } else if (!evidence || evidence.size === 0) {
        reject(apiError(400, "evidence_required", "أرفق صورة شاشة تثبت أداء الاختبار."));
      } else {
        resolve({ fields, evidence });
      }
    });
    req.on("aborted", () => {
      if (failed) return;
      failed = true;
      reject(apiError(400, "bad_request", "انقطع الاتصال قبل اكتمال الرفع."));
    });
    req.pipe(busboy);
  });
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
  if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") {
    return { mime: "image/webp", extension: ".webp" };
  }
  return null;
}

function sanitizeFilename(filename, extension) {
  let base = String(filename || "")
    .split(/[\\/]/)
    .pop()
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 180);
  if (!base) base = `شاهد-الشاشة${extension}`;
  return base;
}

function createLoginLimiter({ windowMs = 10 * 60 * 1000, maxAttempts = 6 } = {}) {
  const failures = new Map();
  function liveAttempts(key, now) {
    const entries = (failures.get(key) || []).filter((at) => at > now - windowMs);
    if (entries.length) failures.set(key, entries);
    else failures.delete(key);
    return entries;
  }
  return {
    check(key) {
      const now = Date.now();
      const entries = liveAttempts(key, now);
      if (entries.length >= maxAttempts) {
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((entries[0] + windowMs - now) / 1000)) };
      }
      return { allowed: true, remaining: maxAttempts - entries.length };
    },
    fail(key) {
      const now = Date.now();
      const entries = liveAttempts(key, now);
      entries.push(now);
      failures.set(key, entries);
      return Math.max(0, maxAttempts - entries.length);
    },
    reset(key) {
      failures.delete(key);
    },
  };
}

function bearerToken(req) {
  const header = String(req.headers.authorization || "");
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : null;
}

function clientIp(req, trustProxy) {
  if (trustProxy) {
    const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    if (forwarded) return forwarded;
  }
  return req.socket.remoteAddress || "unknown";
}

export function createApp({
  dataDir,
  seedPath,
  adminPassword,
  allowedOrigins = process.env.ALLOWED_ORIGINS || "",
  trustProxy = process.env.TRUST_PROXY === "1",
  loginLimiterOptions,
} = {}) {
  const store = openStore({ dataDir, seedPath, adminPassword });
  const origins = Array.isArray(allowedOrigins)
    ? allowedOrigins
    : String(allowedOrigins)
        .split(",")
        .map((value) => value.trim().replace(/\/$/, ""))
        .filter(Boolean);
  const allowAnyOrigin = origins.includes("*");
  const loginLimiter = createLoginLimiter(loginLimiterOptions);

  function originAllowed(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    if (allowAnyOrigin) return true;
    const normalized = origin.replace(/\/$/, "");
    if (origins.includes(normalized)) return true;
    const protoHeader = trustProxy ? String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() : "";
    const proto = protoHeader || (req.socket.encrypted ? "https" : "http");
    return normalized === `${proto}://${req.headers.host}`;
  }

  function setCors(req, res) {
    const origin = req.headers.origin;
    if (origin && originAllowed(req)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
    }
  }

  async function requireAdmin(req) {
    const token = bearerToken(req);
    if (!token || !store.verifySession(token)) {
      throw apiError(401, "unauthorized", "انتهت جلسة الإدارة أو أنها غير صالحة. سجّل الدخول مرة أخرى.");
    }
    return token;
  }

  async function handleApi(req, res, url) {
    setCors(req, res);
    res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
    if (!originAllowed(req)) {
      req.resume();
      throw apiError(403, "origin_not_allowed", "هذا المصدر غير مسموح له بالوصول إلى الخدمة.");
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Max-Age": "600",
      });
      res.end();
      return;
    }

    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    const method = req.method || "GET";

    if (pathname === "/api/health") {
      if (method !== "GET") throw apiError(405, "method_not_allowed", "طريقة الطلب غير مدعومة.");
      sendJson(res, 200, {
        ok: true,
        service: "rashid-standard-exam",
        time: new Date().toISOString(),
      });
      return;
    }

    if (pathname === "/api/students") {
      if (method !== "GET") throw apiError(405, "method_not_allowed", "طريقة الطلب غير مدعومة.");
      sendJson(res, 200, store.getPublicData());
      return;
    }

    if (pathname === "/api/submissions") {
      if (method !== "POST") throw apiError(405, "method_not_allowed", "طريقة الطلب غير مدعومة.");
      const contentType = String(req.headers["content-type"] || "").toLowerCase();
      if (!contentType.startsWith("multipart/form-data")) {
        req.resume();
        throw apiError(415, "unsupported_media_type", "يجب إرسال الشاهد بصيغة نموذج رفع ملفات.");
      }
      const declaredLength = Number(req.headers["content-length"] || 0);
      if (declaredLength > MAX_UPLOAD_BYTES + 512 * 1024) {
        req.resume();
        throw apiError(413, "payload_too_large", "حجم صورة الشاهد أكبر من 10 ميجابايت.");
      }
      const { fields, evidence } = await parseMultipart(req);
      const studentId = String(fields.studentId || "").trim();
      if (!studentId) throw apiError(400, "student_required", "اختر اسمك من القائمة أولًا.");
      if (String(fields.acknowledgment || "").toLowerCase() !== "true") {
        throw apiError(400, "invalid_acknowledgment", "يجب تأكيد الإقرار بأنك أديت الاختبار قبل الإرسال.");
      }
      const student = store.findStudent(studentId);
      if (!student) throw apiError(404, "student_not_found", "الاسم المحدد غير موجود في قائمة الطلاب.");
      const imageType = detectImage(evidence.buffer);
      if (!imageType) {
        throw apiError(415, "unsupported_image", "الملف المرفوع ليس صورة صالحة. أرفق لقطة شاشة بصيغة PNG أو JPG أو WebP.");
      }
      const originalName = sanitizeFilename(evidence.filename, imageType.extension);
      const result = store.createSubmission({
        studentId,
        originalName,
        mime: imageType.mime,
        extension: imageType.extension,
        buffer: evidence.buffer,
        sha256: sha256Hex(evidence.buffer),
      });
      if (!result.ok && result.reason === "already_submitted") {
        throw apiError(
          409,
          "already_submitted",
          "تم تسجيل إتمام الاختبار لهذا الاسم مسبقًا. راجع إدارة المدرسة إذا كان هناك خطأ في الشاهد.",
        );
      }
      sendJson(res, 201, {
        ok: true,
        message: "تم توثيق إتمام الاختبار واستلام الشاهد بنجاح.",
        student,
        submission: result.submission,
      });
      return;
    }

    if (pathname === "/api/admin/login") {
      if (method !== "POST") throw apiError(405, "method_not_allowed", "طريقة الطلب غير مدعومة.");
      const ip = clientIp(req, trustProxy);
      const limit = loginLimiter.check(ip);
      if (!limit.allowed) {
        req.resume();
        res.setHeader("Retry-After", String(limit.retryAfterSeconds));
        throw apiError(
          429,
          "rate_limited",
          `تم إيقاف محاولات الدخول مؤقتًا. حاول مجددًا بعد ${Math.ceil(limit.retryAfterSeconds / 60)} دقيقة.`,
        );
      }
      const body = await readJsonBody(req);
      if (typeof body.password !== "string" || body.password.length === 0 || body.password.length > 128) {
        throw apiError(400, "password_required", "أدخل كلمة مرور الإدارة.");
      }
      if (!store.verifyAdminPassword(body.password)) {
        loginLimiter.fail(ip);
        throw apiError(401, "invalid_password", "كلمة المرور غير صحيحة.");
      }
      loginLimiter.reset(ip);
      const session = store.createSession();
      sendJson(res, 200, { ok: true, ...session });
      return;
    }

    if (pathname === "/api/admin/logout") {
      if (method !== "POST") throw apiError(405, "method_not_allowed", "طريقة الطلب غير مدعومة.");
      const token = bearerToken(req);
      if (token) store.revokeSession(token);
      req.resume();
      sendJson(res, 200, { ok: true });
      return;
    }

    if (pathname === "/api/admin/overview") {
      if (method !== "GET") throw apiError(405, "method_not_allowed", "طريقة الطلب غير مدعومة.");
      await requireAdmin(req);
      sendJson(res, 200, store.getOverview());
      return;
    }

    const evidenceMatch = /^\/api\/admin\/submissions\/([A-Za-z0-9_-]+)\/evidence$/.exec(pathname);
    if (evidenceMatch) {
      if (method !== "GET") throw apiError(405, "method_not_allowed", "طريقة الطلب غير مدعومة.");
      await requireAdmin(req);
      const record = store.getEvidenceRecord(decodeURIComponent(evidenceMatch[1]));
      if (!record) throw apiError(404, "evidence_not_found", "لا يوجد شاهد مسجّل لهذا الطالب.");
      let bytes;
      try {
        bytes = fs.readFileSync(path.join(store.uploadsDir, path.basename(record.storedName)));
      } catch (error) {
        if (error.code === "ENOENT") {
          throw apiError(404, "evidence_missing", "ملف الشاهد غير موجود على الخادم.");
        }
        throw error;
      }
      const ext = record.mime === "image/png" ? ".png" : record.mime === "image/webp" ? ".webp" : ".jpg";
      const fallbackName = `evidence-${record.studentId}${ext}`;
      res.writeHead(200, {
        "Content-Type": record.mime,
        "Content-Length": bytes.length,
        "Content-Disposition": `inline; filename="${fallbackName}"; filename*=UTF-8''${encodeURIComponent(record.originalName)}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      });
      res.end(bytes);
      return;
    }

    const revokeMatch = /^\/api\/admin\/submissions\/([A-Za-z0-9_-]+)$/.exec(pathname);
    if (revokeMatch) {
      if (method !== "DELETE") throw apiError(405, "method_not_allowed", "طريقة الطلب غير مدعومة.");
      await requireAdmin(req);
      const result = store.revokeSubmission(decodeURIComponent(revokeMatch[1]));
      if (!result.ok) throw apiError(404, "evidence_not_found", "لا يوجد تسليم مسجّل لهذا الطالب.");
      sendJson(res, 200, { ok: true, message: "تم إلغاء التسليم وإتاحة إعادة الإرسال للطالب." });
      return;
    }

    throw apiError(404, "not_found", "المسار المطلوب غير موجود.");
  }

  function serveStatic(req, res, url) {
    const method = req.method || "GET";
    if (method !== "GET" && method !== "HEAD") {
      res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8", Allow: "GET, HEAD" });
      res.end("طريقة الطلب غير مدعومة");
      return;
    }
    let decoded;
    try {
      decoded = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("رابط غير صالح");
      return;
    }
    if (decoded === "/admin") {
      res.writeHead(301, { Location: "/admin/" });
      res.end();
      return;
    }
    let relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
    if (relative.endsWith("/")) relative += "index.html";
    if (relative.split(/[\\/]/).some((part) => part.startsWith("."))) {
      sendStaticNotFound(res);
      return;
    }
    const candidate = path.resolve(PUBLIC_DIR, relative);
    if (candidate !== PUBLIC_DIR && !candidate.startsWith(PUBLIC_DIR + path.sep)) {
      sendStaticNotFound(res);
      return;
    }
    let stat;
    try {
      stat = fs.statSync(candidate);
    } catch {
      sendStaticNotFound(res);
      return;
    }
    if (!stat.isFile()) {
      sendStaticNotFound(res);
      return;
    }
    const extension = path.extname(candidate).toLowerCase();
    const type = STATIC_TYPES[extension] || "application/octet-stream";
    const headers = {
      ...baseSecurityHeaders(),
      "Content-Type": type,
      "Content-Length": stat.size,
      "Cache-Control": "no-cache",
    };
    if (extension === ".html") {
      headers["Content-Security-Policy"] =
        "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; img-src 'self' data: blob:; font-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self' https: http://127.0.0.1:* http://localhost:*; object-src 'none'; manifest-src 'self'";
    }
    res.writeHead(200, headers);
    if (method === "HEAD") {
      res.end();
    } else {
      res.end(fs.readFileSync(candidate));
    }
  }

  function sendStaticNotFound(res) {
    const notFoundPath = path.join(PUBLIC_DIR, "404.html");
    if (fs.existsSync(notFoundPath)) {
      const payload = fs.readFileSync(notFoundPath);
      res.writeHead(404, {
        ...baseSecurityHeaders(),
        "Content-Type": "text/html; charset=utf-8",
        "Content-Length": payload.length,
        "Cache-Control": "no-cache",
      });
      res.end(payload);
    } else {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("الصفحة غير موجودة");
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      let url;
      try {
        url = new URL(req.url || "/", "http://localhost");
      } catch {
        throw apiError(400, "bad_request", "طلب غير صالح.");
      }
      if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
        await handleApi(req, res, url);
      } else {
        serveStatic(req, res, url);
      }
    } catch (error) {
      if (!error.expose) console.error("خطأ في الخادم:", error);
      if (res.writableEnded) return;
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const status = Number(error.status) || 500;
      const code = error.code || "internal_error";
      const message = error.expose ? error.message : "حدث خطأ غير متوقع في الخادم. حاول مرة أخرى.";
      try {
        sendJson(res, status, { error: code, message });
      } catch {
        res.destroy();
      }
    }
  });

  return {
    server,
    store,
    close() {
      store.close();
      server.close();
    },
  };
}
