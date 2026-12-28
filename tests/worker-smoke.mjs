// فحص حي لخادم Cloudflare Worker المنشور. ينشئ تسليمًا تجريبيًا لطالب لم يسلّم بعد،
// ثم يعاين الشاهد ويحذفه ويعيد الطالب إلى حالته السابقة. لا يؤثر على التسليمات القائمة.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = String(process.env.WORKER_URL || "https://rashid-exam-api.bn-sport-alhasan.workers.dev").replace(/\/+$/, "");
const ORIGIN = process.env.EXAM_ORIGIN || "https://hasss5g-cpu.github.io";
const PASSWORD = process.env.ADMIN_PASSWORD || "545454";
const fixture = fs.readFileSync(path.join(ROOT, "tests", "fixtures", "evidence-sample.png"));
let token = null;
let target = null;
let submitted = false;

async function call(pathname, options = {}) {
  const response = await fetch(`${BASE}${pathname}`, { ...options, signal: AbortSignal.timeout(30000) });
  const text = await response.text();
  let body = text;
  try {
    body = JSON.parse(text);
  } catch {
    // يبقى النص كما هو عند الاستجابة غير JSON.
  }
  return { response, status: response.status, body };
}

try {
  let result = await call("/api/health", { headers: { Origin: ORIGIN } });
  assert.equal(result.status, 200);
  assert.equal(result.response.headers.get("access-control-allow-origin"), ORIGIN);
  assert.equal(result.body.ok, true);

  result = await call("/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: JSON.stringify({ password: PASSWORD }),
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  token = result.body.token;
  const auth = { Authorization: `Bearer ${token}`, Origin: ORIGIN };

  const before = await call("/api/admin/overview", { headers: auth });
  assert.equal(before.status, 200);
  assert.equal(before.body.stats.total, 236);
  target = before.body.students.find((student) => !student.submitted);
  assert.ok(target, "لا يوجد طالب غير مسلّم لإجراء الفحص الحي");
  const completedBefore = before.body.stats.completed;

  const form = new FormData();
  form.append("studentId", target.id);
  form.append("acknowledgment", "true");
  form.append("evidence", new Blob([fixture], { type: "image/png" }), "شاهد-فحص-حي.png");
  result = await call("/api/submissions", { method: "POST", headers: { Origin: ORIGIN }, body: form });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  submitted = true;
  assert.equal(result.body.student.id, target.id);

  const after = await call("/api/admin/overview", { headers: auth });
  assert.equal(after.body.stats.completed, completedBefore + 1);
  assert.equal(after.body.students.find((student) => student.id === target.id).submitted, true);

  const evidence = await fetch(`${BASE}/api/admin/submissions/${target.id}/evidence`, { headers: auth });
  assert.equal(evidence.status, 200);
  assert.equal(evidence.headers.get("content-type"), "image/png");
  assert.ok(Buffer.from(await evidence.arrayBuffer()).equals(fixture));

  const withoutToken = await fetch(`${BASE}/api/admin/submissions/${target.id}/evidence`);
  assert.equal(withoutToken.status, 401);

  result = await call(`/api/admin/submissions/${target.id}`, { method: "DELETE", headers: auth });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  submitted = false;

  const restored = await call("/api/admin/overview", { headers: auth });
  assert.equal(restored.body.stats.completed, completedBefore);
  const afterDelete = await fetch(`${BASE}/api/admin/submissions/${target.id}/evidence`, { headers: auth });
  assert.equal(afterDelete.status, 404);

  result = await call("/api/admin/logout", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
  assert.equal(result.status, 200);
  token = null;
  const revoked = await call("/api/admin/overview", { headers: auth });
  assert.equal(revoked.status, 401);

  console.log(`✓ فحص Cloudflare Worker الحي ناجح (${BASE}) — ${target.name}، ثم أُعيد إلى قائمة المنتظرين.`);
} catch (error) {
  console.error("فشل فحص Cloudflare Worker:", error.message);
  process.exitCode = 1;
} finally {
  if (token) {
    try {
      if (submitted && target) {
        await fetch(`${BASE}/api/admin/submissions/${target.id}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        });
      }
      await fetch(`${BASE}/api/admin/logout`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      // تنظيف أفضل جهد إن كانت الشبكة قد انقطعت.
    }
  }
}
