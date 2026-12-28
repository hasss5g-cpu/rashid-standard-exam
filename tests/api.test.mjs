import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { PROJECT_ROOT } from "../server/db.js";
import { jsonFetch, login, MINIMAL_PNG as PNG_1X1, startTestServer, submissionForm } from "./helpers.mjs";

test("بوابة الاختبار: الواجهة وواجهة API", async (t) => {
  const server = await startTestServer({
    allowedOrigins: "https://allowed.example",
    loginLimiterOptions: { windowMs: 60_000, maxAttempts: 3 },
  });
  let token = null;

  try {
    await t.test("الملفات العامة سليمة ولا تسرّب كلمة مرور الإدارة", async () => {
      const home = await fetch(`${server.baseUrl}/`);
      assert.equal(home.status, 200);
      const html = await home.text();
      assert.match(html, /الاختبار المعياري/);
      assert.match(html, /https:\/\/ekhtibar\.moe\.gov\.sa\//);
      assert.ok(home.headers.get("content-security-policy")?.includes("default-src 'self'"));
      assert.equal(home.headers.get("x-content-type-options"), "nosniff");

      const adminPage = await fetch(`${server.baseUrl}/admin/`);
      assert.equal(adminPage.status, 200);
      const adminHtml = await adminPage.text();
      assert.match(adminHtml, /لوحة المتابعة/);

      const redirect = await fetch(`${server.baseUrl}/admin`, { redirect: "manual" });
      assert.equal(redirect.status, 301);
      assert.equal(redirect.headers.get("location"), "/admin/");

      const publicJs = fs.readFileSync(path.join(PROJECT_ROOT, "public", "assets", "js", "admin.js"), "utf8");
      const configJs = fs.readFileSync(path.join(PROJECT_ROOT, "public", "assets", "js", "config.js"), "utf8");
      assert.ok(!adminHtml.includes("545454"));
      assert.ok(!publicJs.includes("545454"));
      assert.ok(!configJs.includes("545454"));
    });

    await t.test("قائمة الطلاب تطابق المصدر: 236 طالبًا و9 صفوف", async () => {
      const result = await jsonFetch(server.baseUrl, "/api/students");
      assert.equal(result.status, 200);
      assert.equal(result.data.count, 236);
      assert.equal(result.data.students.length, 236);
      assert.deepEqual(result.data.classes, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
      const ids = new Set(result.data.students.map((student) => student.id));
      assert.equal(ids.size, 236);
      assert.equal(result.data.students.filter((student) => student.classNumber === 1).length, 27);
      assert.equal(result.data.students.filter((student) => student.classNumber === 4).length, 29);
      assert.equal(result.data.students[0].name, "اسماعيل محمد سعد بلاج");
      assert.ok(!JSON.stringify(result.data.students[0]).includes("submitted"));
      assert.ok(!JSON.stringify(result.data).includes("submission"));
    });

    await t.test("CORS يسمح بالمصدر المحدد ويرفض غيره", async () => {
      const allowed = await fetch(`${server.baseUrl}/api/health`, {
        headers: { Origin: "https://allowed.example" },
      });
      assert.equal(allowed.status, 200);
      assert.equal(allowed.headers.get("access-control-allow-origin"), "https://allowed.example");

      const denied = await jsonFetch(server.baseUrl, "/api/health", {
        headers: { Origin: "https://evil.example" },
      });
      assert.equal(denied.status, 403);
      assert.equal(denied.data.error, "origin_not_allowed");
      assert.equal(denied.response.headers.get("access-control-allow-origin"), null);

      const preflight = await fetch(`${server.baseUrl}/api/admin/login`, {
        method: "OPTIONS",
        headers: {
          Origin: "https://allowed.example",
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "content-type, authorization",
        },
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get("access-control-allow-origin"), "https://allowed.example");
      assert.match(preflight.headers.get("access-control-allow-headers") || "", /Authorization/i);
    });

    await t.test("لوحة الإدارة محمية ولا يمكن الوصول للإحصاءات دون جلسة", async () => {
      const noAuth = await jsonFetch(server.baseUrl, "/api/admin/overview");
      assert.equal(noAuth.status, 401);
      assert.equal(noAuth.data.error, "unauthorized");
      const badToken = await jsonFetch(server.baseUrl, "/api/admin/overview", {
        headers: { Authorization: "Bearer not-a-real-token" },
      });
      assert.equal(badToken.status, 401);

      const wrong = await login(server.baseUrl, "000000");
      assert.equal(wrong.status, 401);
      assert.equal(wrong.data.error, "invalid_password");

      const ok = await login(server.baseUrl);
      assert.equal(ok.status, 200);
      assert.equal(typeof ok.data.token, "string");
      assert.ok(ok.data.token.length >= 40);
      assert.equal(ok.response.headers.get("set-cookie"), null);
      token = ok.data.token;

      const overview = await jsonFetch(server.baseUrl, "/api/admin/overview", {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(overview.status, 200);
      assert.deepEqual(overview.data.stats, { total: 236, completed: 0, pending: 236, rate: 0 });
      assert.equal(overview.data.byClass.length, 9);
      assert.equal(overview.data.students.length, 236);
      assert.ok(overview.data.students.every((student) => student.submitted === false));
    });

    await t.test("التحقق من حقول التسليم والصورة", async () => {
      const base = server.baseUrl;
      let result = await jsonFetch(base, "/api/submissions", {
        method: "POST",
        body: submissionForm({ acknowledgment: "false", bytes: PNG_1X1 }),
      });
      assert.equal(result.status, 400);
      assert.equal(result.data.error, "invalid_acknowledgment");

      result = await jsonFetch(base, "/api/submissions", {
        method: "POST",
        body: submissionForm({ bytes: null }),
      });
      assert.equal(result.status, 400);
      assert.equal(result.data.error, "evidence_required");

      result = await jsonFetch(base, "/api/submissions", {
        method: "POST",
        body: submissionForm({ studentId: "S999", bytes: PNG_1X1 }),
      });
      assert.equal(result.status, 404);
      assert.equal(result.data.error, "student_not_found");

      result = await jsonFetch(base, "/api/submissions", {
        method: "POST",
        body: submissionForm({
          bytes: Buffer.from("هذا ليس ملف صورة حقيقيًا"),
          filename: "fake.png",
          mime: "image/png",
        }),
      });
      assert.equal(result.status, 415);
      assert.equal(result.data.error, "unsupported_image");

      const oversized = Buffer.alloc(10 * 1024 * 1024 + 600 * 1024, 0);
      PNG_1X1.copy(oversized, 0, 0, 8);
      result = await jsonFetch(base, "/api/submissions", {
        method: "POST",
        body: submissionForm({ bytes: oversized, filename: "huge.png" }),
      });
      assert.equal(result.status, 413);
      assert.equal(result.data.error, "payload_too_large");
    });

    await t.test("تسليم الشاهد يحفظ الصورة ويحدّث الإحصاءات", async () => {
      const response = await jsonFetch(server.baseUrl, "/api/submissions", {
        method: "POST",
        body: submissionForm({ filename: "../../شاهد الشاشة.png" }),
      });
      assert.equal(response.status, 201);
      assert.equal(response.data.student.id, "S001");
      assert.equal(response.data.submission.mime, "image/png");
      assert.equal(response.data.submission.size, PNG_1X1.length);
      assert.equal(response.data.submission.originalName, "شاهد الشاشة.png");
      assert.match(response.data.submission.submittedAt, /^\d{4}-\d{2}-\d{2}T/);

      const duplicate = await jsonFetch(server.baseUrl, "/api/submissions", {
        method: "POST",
        body: submissionForm(),
      });
      assert.equal(duplicate.status, 409);
      assert.equal(duplicate.data.error, "already_submitted");
      assert.equal(fs.readdirSync(path.join(server.dataDir, "uploads")).length, 1);

      const overview = await jsonFetch(server.baseUrl, "/api/admin/overview", {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.deepEqual(overview.data.stats, { total: 236, completed: 1, pending: 235, rate: 0.4 });
      const classOne = overview.data.byClass.find((item) => item.classNumber === 1);
      assert.deepEqual(classOne, {
        classNumber: 1,
        className: "ثاني متوسط - 1",
        total: 27,
        completed: 1,
        pending: 26,
        rate: 3.7,
      });
      assert.equal(overview.data.students[0].submitted, true);
      assert.equal(overview.data.students[0].submission.originalName, "شاهد الشاشة.png");
      assert.ok(!("storedName" in overview.data.students[0].submission));

      const publicList = await jsonFetch(server.baseUrl, "/api/students");
      assert.ok(!JSON.stringify(publicList.data).includes("شاهد الشاشة"));
      assert.ok(!JSON.stringify(publicList.data).includes("submitted"));
    });

    await t.test("الشاهد لا يُعرض إلا لجلسة إدارة صالحة", async () => {
      const base = server.baseUrl;
      const unauthorized = await fetch(`${base}/api/admin/submissions/S001/evidence`);
      assert.equal(unauthorized.status, 401);
      const fake = await fetch(`${base}/api/admin/submissions/S001/evidence`, {
        headers: { Authorization: "Bearer fake" },
      });
      assert.equal(fake.status, 401);

      const evidence = await fetch(`${base}/api/admin/submissions/S001/evidence`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(evidence.status, 200);
      assert.equal(evidence.headers.get("content-type"), "image/png");
      assert.match(evidence.headers.get("cache-control") || "", /no-store/);
      assert.equal(evidence.headers.get("x-content-type-options"), "nosniff");
      assert.match(evidence.headers.get("content-disposition") || "", /^inline;/);
      assert.deepEqual(Buffer.from(await evidence.arrayBuffer()), PNG_1X1);

      const missing = await fetch(`${base}/api/admin/submissions/S002/evidence`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(missing.status, 404);
    });

    await t.test("إلغاء التسليم يعيد الطالب إلى قائمة المنتظرين ويتيح الإعادة", async () => {
      const base = server.baseUrl;
      const unauthorized = await jsonFetch(base, "/api/admin/submissions/S001", { method: "DELETE" });
      assert.equal(unauthorized.status, 401);
      const revoked = await jsonFetch(base, "/api/admin/submissions/S001", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(revoked.status, 200);
      assert.equal(revoked.data.ok, true);
      assert.equal(fs.readdirSync(path.join(server.dataDir, "uploads")).length, 0);

      const overview = await jsonFetch(base, "/api/admin/overview", {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.deepEqual(overview.data.stats, { total: 236, completed: 0, pending: 236, rate: 0 });
      const evidence = await fetch(`${base}/api/admin/submissions/S001/evidence`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(evidence.status, 404);

      const again = await jsonFetch(base, "/api/submissions", {
        method: "POST",
        body: submissionForm(),
      });
      assert.equal(again.status, 201);
    });

    await t.test("تسجيل الخروج يبطل الجلسة", async () => {
      const base = server.baseUrl;
      const logout = await jsonFetch(base, "/api/admin/logout", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(logout.status, 200);
      const after = await jsonFetch(base, "/api/admin/overview", {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(after.status, 401);
    });

    await t.test("تقييد محاولات الدخول بعد تكرار كلمة المرور الخاطئة", async () => {
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const bad = await login(server.baseUrl, "999999");
        assert.equal(bad.status, 401, `المحاولة ${attempt}`);
      }
      const blocked = await login(server.baseUrl);
      assert.equal(blocked.status, 429);
      assert.equal(blocked.data.error, "rate_limited");
      assert.ok(Number(blocked.response.headers.get("retry-after")) > 0);
    });

    await t.test("مسارات غير موجودة ومحاولات اجتياز المسار تُرفض", async () => {
      const apiUnknown = await jsonFetch(server.baseUrl, "/api/unknown");
      assert.equal(apiUnknown.status, 404);
      assert.equal(apiUnknown.data.error, "not_found");
      const pathEscape = await fetch(`${server.baseUrl}/%2e%2e/package.json`);
      assert.equal(pathEscape.status, 404);
      const missing = await fetch(`${server.baseUrl}/assets/nope.js`);
      assert.equal(missing.status, 404);
    });
  } finally {
    await server.close();
  }
});
