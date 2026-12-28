import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import {
  jsonFetch,
  login,
  startTestServer,
  submissionForm,
} from "./helpers.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(ROOT);
const CHROME = process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const OUT = path.join(ROOT, "test-output");
fs.mkdirSync(OUT, { recursive: true });

const studentData = JSON.parse(fs.readFileSync("public/data/students.json", "utf8"));
const evidenceBytes = fs.readFileSync("tests/fixtures/evidence-sample.png");
const adminPassword = "545454";
const server = await startTestServer({ allowedOrigins: "*" });
const browser = await chromium.launch({ headless: true, executablePath: CHROME });
const runtimeErrors = [];
const consoleErrors = [];

function watch(page, label) {
  page.on("pageerror", (error) => runtimeErrors.push(`${label}: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(`${label}: ${message.text()}`);
  });
}

function step(message) {
  console.log(`\n• ${message}`);
}

async function waitForRowCount(page, count) {
  await page.waitForFunction(
    (expected) => document.querySelectorAll("#students-body tr").length === expected,
    count,
    { timeout: 10000 },
  );
}

try {
  step("الطالب: الواجهة الرئيسية ورابط المنصة");
  const studentContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: "ar-SA",
    timezoneId: "Asia/Riyadh",
    acceptDownloads: true,
  });
  const home = await studentContext.newPage();
  watch(home, "home");
  let response = await home.goto(`${server.baseUrl}/`, { waitUntil: "networkidle" });
  assert.equal(response.status(), 200);
  assert.match(await home.title(), /الاختبار المعياري/);
  const heroTitle = (await home.locator("#hero-title").innerText()).trim();
  assert.equal(heroTitle, "الاختبار المعياري");
  const heroSectionText = await home.locator(".hero").innerText();
  assert.ok(!heroSectionText.includes("بوابتك إلى التميّز"), "العنوان الفرعي القديم يجب أن يكون محذوفًا");
  assert.ok(!heroSectionText.includes("أدِّ الاختبار على المنصة الرسمية، ثم وثّق إنجازك برفع صورة الشاشة."), "النص التعريفي القديم يجب أن يكون محذوفًا");
  assert.ok(!heroSectionText.includes("لديّ شاهد — وثّق إتمامي"), "الزر الثانوي القديم يجب أن يكون محذوفًا");
  const docCta = home.locator("#doc-cta");
  assert.equal((await docCta.innerText()).trim(), "صور الشاشة ووثق دخولك للاختبار");
  assert.equal(await docCta.getAttribute("href"), "#submit");
  const docBox = await docCta.boundingBox();
  assert.ok(docBox && docBox.width >= 380 && docBox.height >= 70, "زر التوثيق يجب أن يكون كبيرًا");
  assert.ok(docBox.y > 0 && docBox.y + docBox.height < 1000, "زر التوثيق يجب أن يكون ظاهرًا أول الصفحة");
  assert.match(await docCta.evaluate((el) => getComputedStyle(el).animationName), /docCtaGlow/);
  assert.equal(await home.locator("#platform-link").getAttribute("href"), "https://ekhtibar.moe.gov.sa/");
  assert.equal(await home.locator("#platform-link").getAttribute("target"), "_blank");
  assert.match(await home.locator("#platform-link").getAttribute("rel"), /noopener/);
  const ctaBox = await home.locator("#platform-link").boundingBox();
  assert.ok(ctaBox && ctaBox.y > 0 && ctaBox.y + ctaBox.height < 1000, "زر المنصة يجب أن يكون ظاهرًا أول الصفحة");
  const ctaAnimation = await home.locator("#platform-link").evaluate((el) => getComputedStyle(el).animationName);
  assert.match(ctaAnimation, /ctaPulse/);
  const heroText = await home.locator("main").innerText();
  assert.match(heroText, /أهميته للطالب/);
  assert.match(heroText, /أهميته للمدرسة/);
  assert.match(heroText, /درجات في السلوك المتميز\s+بشكل تلقائي/);
  assert.match(heroText, /جوائز للطلاب الذين يحققون درجات عالية/);
  await home.waitForFunction(() => !document.querySelector("#class-select").disabled);
  assert.equal(await home.locator("#class-select option").count(), 10);
  await home.screenshot({ path: "test-output/final-home-desktop.png" });
  await docCta.click();
  await home.waitForFunction(() => location.hash === "#submit");
  assert.equal(await home.locator("#submit-title").isVisible(), true);

  step("الطالب: اختيار الاسم ورفع الشاهد والإقرار");
  await home.selectOption("#class-select", "1");
  assert.equal(await home.locator("#student-select").isDisabled(), false);
  assert.equal(await home.locator("#student-select option").count(), 28);
  assert.equal(await home.locator("#student-select option").nth(1).innerText(), "اسماعيل محمد سعد بلاج");
  await home.selectOption("#student-select", "S001");
  assert.equal(await home.locator("#selection-name").innerText(), "اسماعيل محمد سعد بلاج");
  assert.equal(await home.locator("#submit-btn").isDisabled(), true);

  await home.locator("#evidence-input").setInputFiles("tests/fixtures/evidence-sample.png");
  assert.equal(await home.locator("#file-preview").isVisible(), true);
  assert.equal(await home.locator("#file-name").innerText(), "evidence-sample.png");
  assert.match(await home.locator("#preview-image").getAttribute("src"), /^blob:/);
  assert.equal(await home.locator("#submit-btn").isDisabled(), true);
  await home.locator("#acknowledgment").check();
  assert.equal(await home.locator("#submit-btn").isDisabled(), false);
  await home.waitForTimeout(900);
  await home.screenshot({ path: "test-output/final-home-form-ready.png" });
  await home.locator("#submit-btn").click();
  await home.waitForSelector("#success-panel:not([hidden])", { timeout: 20000 });
  assert.match(await home.locator("#success-name").innerText(), /اسماعيل/);
  assert.equal(await home.locator("#success-student").innerText(), "اسماعيل محمد سعد بلاج");
  assert.equal(await home.locator("#success-class").innerText(), "ثاني متوسط - 1");
  assert.ok((await home.locator("#success-time").innerText()).length > 4);
  await home.waitForTimeout(800);
  await home.screenshot({ path: "test-output/final-home-success.png" });
  await home.locator("#reset-form").click();
  assert.equal(await home.locator("#form-panel").isVisible(), true);
  assert.equal(await home.locator("#class-select").inputValue(), "");
  assert.equal(await home.locator("#student-select").isDisabled(), true);
  assert.equal(await home.locator("#submit-btn").isDisabled(), true);

  await home.selectOption("#class-select", "2");
  assert.equal(await home.locator("#student-select option").count(), 29);
  await home.locator("#evidence-input").setInputFiles({
    name: "ملاحظات.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("ليس صورة"),
  });
  assert.equal(await home.locator("#file-error").isVisible(), true);
  assert.match(await home.locator("#file-error").innerText(), /غير مدعومة/);
  assert.equal(await home.locator("#preview-image").getAttribute("src"), null);
  assert.equal(await home.locator("#submit-btn").isDisabled(), true);
  await studentContext.close();

  step("تجهيز عيّنة اختبار: 45 طالبًا موثّقًا موزعين على الصفوف");
  let seedSession = await login(server.baseUrl);
  assert.equal(seedSession.status, 200);
  let token = seedSession.data.token;
  let overview = await jsonFetch(server.baseUrl, "/api/admin/overview", {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(overview.data.stats.completed, 1);
  const targetCompleted = { 1: 9, 2: 8, 3: 7, 4: 6, 5: 5, 6: 4, 7: 3, 8: 2, 9: 1 };
  const seededIds = new Set(["S001"]);
  const students = (await jsonFetch(server.baseUrl, "/api/students")).data.students;
  for (const [classNumber, target] of Object.entries(targetCompleted)) {
    const classStudents = students.filter((student) => student.classNumber === Number(classNumber));
    for (const student of classStudents.slice(0, target)) {
      if (seededIds.has(student.id)) continue;
      const submit = await jsonFetch(server.baseUrl, "/api/submissions", {
        method: "POST",
        body: submissionForm({ studentId: student.id, bytes: evidenceBytes, filename: "شاهد-عينة-تجريبية.png" }),
      });
      assert.equal(submit.status, 201, `فشل تجهيز ${student.id}: ${JSON.stringify(submit.data)}`);
      seededIds.add(student.id);
    }
  }
  assert.equal(seededIds.size, 45);
  await jsonFetch(server.baseUrl, "/api/admin/logout", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  console.log("  تم تجهيز 45 تسليمًا تجريبيًا.");

  step("الإدارة: الدخول والتحقق من كلمة المرور");
  const adminContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: "ar-SA",
    timezoneId: "Asia/Riyadh",
    acceptDownloads: true,
  });
  const admin = await adminContext.newPage();
  watch(admin, "admin");
  response = await admin.goto(`${server.baseUrl}/admin/`, { waitUntil: "networkidle" });
  assert.equal(response.status(), 200);
  assert.equal(await admin.locator("#login-screen").isVisible(), true);
  assert.equal(await admin.locator("#dashboard").isVisible(), false);
  await admin.screenshot({ path: "test-output/final-admin-login.png" });
  assert.ok(!(await admin.locator("body").innerText()).includes(adminPassword));
  await admin.fill("#admin-password", "111111");
  await admin.click("#login-btn");
  await admin.waitForSelector("#login-message:not([hidden])");
  assert.match(await admin.locator("#login-message").innerText(), /كلمة المرور غير صحيحة/);
  assert.equal(await admin.locator("#password-eye").getAttribute("href"), "../assets/img/icons.svg#icon-eye");
  await admin.fill("#admin-password", adminPassword);
  await admin.click("#login-btn");
  await admin.waitForSelector("#dash-content:not([hidden])", { timeout: 15000 });
  await admin.waitForTimeout(350);
  assert.equal(await admin.locator("#stat-total").innerText(), "236");
  assert.equal(await admin.locator("#stat-completed").innerText(), "45");
  assert.equal(await admin.locator("#stat-pending").innerText(), "191");
  assert.equal(await admin.locator("#stat-rate").innerText(), "19.1%");
  assert.match(await admin.locator("#donut").getAttribute("aria-label"), /19\.1%/);
  assert.equal(await admin.locator(".class-row").count(), 9);
  assert.match(await admin.locator(".class-row").nth(0).innerText(), /9 من 27/);
  assert.match(await admin.locator(".class-row").nth(0).innerText(), /33\.3%/);
  assert.equal(await admin.locator("#students-body tr").count(), 236);
  assert.equal(await admin.locator("#count-pending").innerText(), "191");
  await admin.screenshot({ path: "test-output/final-admin-dashboard.png" });
  console.log("  الإحصاءات: 236 إجمالي، 45 أدوا، 191 لم يختبروا، 19.1%.");

  step("الإدارة: البحث والتصفية والإحصاء حسب الصف");
  await admin.locator("#students").scrollIntoViewIfNeeded();
  await admin.waitForTimeout(250);
  await admin.screenshot({ path: "test-output/final-admin-students.png" });
  const ryanExpected = studentData.students.filter((student) => student.name.includes("ريان")).length;
  await admin.fill("#student-search", "ريان");
  await waitForRowCount(admin, ryanExpected);
  assert.ok(ryanExpected > 0);
  const ryanNames = await admin.locator("#students-body .student-cell strong").allInnerTexts();
  assert.ok(ryanNames.every((name) => name.includes("ريان")));
  await admin.fill("#student-search", "");
  await waitForRowCount(admin, 236);
  await admin.locator('#status-tabs button[data-status="completed"]').click();
  await waitForRowCount(admin, 45);
  assert.equal(await admin.locator("#count-completed").innerText(), "45");
  await admin.locator('#status-tabs button[data-status="pending"]').click();
  await waitForRowCount(admin, 191);
  await admin.selectOption("#filter-class", "1");
  await waitForRowCount(admin, 18);
  assert.equal(await admin.locator("#students-shown").innerText(), "18");
  const classPills = await admin.locator("#students-body .class-pill").allInnerTexts();
  assert.ok(classPills.every((text) => text === "ثاني متوسط - 1"));
  await admin.fill("#student-search", "لا يوجد طالب بهذا الاسم");
  await admin.waitForSelector("#empty-state:not([hidden])");
  assert.equal(await admin.locator("#students-table").isVisible(), false);
  await admin.click("#clear-filters");
  await waitForRowCount(admin, 236);
  assert.equal(await admin.locator("#student-search").inputValue(), "");
  assert.equal(await admin.locator("#students-table").isVisible(), true);

  step("الإدارة: معاينة الشاهد الخاص بالطالب");
  await admin.locator("#student-search").fill("اسماعيل محمد سعد بلاج");
  await waitForRowCount(admin, 1);
  await admin.locator('button[data-evidence-id="S001"]').click();
  await admin.waitForSelector("#evidence-modal:not([hidden])");
  await admin.waitForSelector("#evidence-image:not([hidden])", { timeout: 15000 });
  assert.equal(await admin.locator("#evidence-modal [role='dialog']").getAttribute("aria-modal"), "true");
  assert.equal(await admin.locator("#evidence-title").innerText(), "اسماعيل محمد سعد بلاج");
  assert.equal(await admin.locator("#evidence-meta").innerText(), "ثاني متوسط - 1");
  assert.equal(await admin.locator("#download-evidence").isDisabled(), false);
  const natural = await admin.locator("#evidence-image").evaluate((img) => ({ width: img.naturalWidth, height: img.naturalHeight }));
  assert.deepEqual(natural, { width: 1280, height: 800 });
  await admin.waitForTimeout(500);
  await admin.screenshot({ path: "test-output/final-admin-evidence.png" });
  await admin.keyboard.press("Escape");
  await admin.waitForSelector("#evidence-modal", { state: "hidden" });
  assert.equal(await admin.evaluate(() => document.activeElement?.dataset?.evidenceId), "S001");
  await admin.fill("#student-search", "");
  await waitForRowCount(admin, 236);

  step("الإدارة: إلغاء التسليم وإتاحة الإعادة");
  const revokeStudent = students.find((student) => student.id === "S002");
  await admin.fill("#student-search", revokeStudent.name);
  await waitForRowCount(admin, 1);
  await admin.locator('button[data-evidence-id="S002"]').click();
  await admin.waitForSelector("#evidence-image:not([hidden])", { timeout: 15000 });
  admin.once("dialog", async (dialog) => {
    assert.match(dialog.message(), /إلغاء تسليم شاهد/);
    await dialog.dismiss();
  });
  await admin.click("#revoke-btn");
  await admin.waitForTimeout(250);
  assert.equal(await admin.locator("#evidence-modal").isVisible(), true);
  assert.equal(await admin.locator("#stat-completed").innerText(), "45");
  admin.once("dialog", async (dialog) => {
    assert.match(dialog.message(), /إلغاء تسليم شاهد/);
    await dialog.accept();
  });
  await admin.click("#revoke-btn");
  await admin.waitForSelector("#evidence-modal", { state: "hidden" });
  await admin.waitForFunction(() => document.querySelector("#stat-completed")?.textContent === "44");
  assert.match(await admin.locator("#toast").innerText(), /إلغاء تسليم شاهد/);
  assert.match(await admin.locator("#students-body .status-pill").innerText(), /لم يختبر بعد/);
  assert.equal(await admin.locator('button[data-evidence-id="S002"]').count(), 0);

  seedSession = await login(server.baseUrl);
  assert.equal(seedSession.status, 200);
  token = seedSession.data.token;
  const restored = await jsonFetch(server.baseUrl, "/api/submissions", {
    method: "POST",
    body: submissionForm({ studentId: "S002", bytes: evidenceBytes, filename: "شاهد-بعد-الإعادة.png" }),
  });
  assert.equal(restored.status, 201);
  await jsonFetch(server.baseUrl, "/api/admin/logout", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  await admin.click("#refresh-btn");
  await admin.waitForFunction(() => document.querySelector("#stat-completed")?.textContent === "45", null, { timeout: 15000 });
  await admin.fill("#student-search", "");
  await waitForRowCount(admin, 236);

  step("الإدارة: التحديث اليدوي وتصدير CSV");
  seedSession = await login(server.baseUrl);
  assert.equal(seedSession.status, 200);
  token = seedSession.data.token;
  const pendingStudent = students.find((student) => !seededIds.has(student.id));
  const late = await jsonFetch(server.baseUrl, "/api/submissions", {
    method: "POST",
    body: submissionForm({ studentId: pendingStudent.id, bytes: evidenceBytes, filename: "شاهد-إضافي.png" }),
  });
  assert.equal(late.status, 201);
  await jsonFetch(server.baseUrl, "/api/admin/logout", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  await admin.click("#refresh-btn");
  await admin.waitForFunction(() => document.querySelector("#stat-completed")?.textContent === "46", null, { timeout: 15000 });
  assert.equal(await admin.locator("#stat-pending").innerText(), "190");
  assert.equal(await admin.locator("#stat-rate").innerText(), "19.5%");
  assert.match(await admin.locator("#toast").innerText(), /تم تحديث البيانات بنجاح/);
  const downloadPromise = admin.waitForEvent("download");
  await admin.click("#export-btn");
  const download = await downloadPromise;
  assert.match(download.suggestedFilename(), /^نتائج-الاختبار-المعياري-\d{4}-\d{2}-\d{2}\.csv$/);
  const downloadPath = await download.path();
  const csv = fs.readFileSync(downloadPath, "utf8");
  fs.writeFileSync("test-output/e2e-export.csv", csv, "utf8");
  assert.equal(csv.charCodeAt(0), 0xfeff);
  const csvLines = csv.trim().split(/\r?\n/);
  assert.equal(csvLines.length, 237);
  assert.match(csvLines[0], /اسم الطالب/);
  assert.match(csv, /اسماعيل محمد سعد بلاج/);
  assert.match(csv, /لم يختبر بعد/);
  assert.equal(csvLines.length, 237);

  step("الإدارة: استمرار الجلسة ثم تسجيل الخروج");
  await admin.reload({ waitUntil: "networkidle" });
  await admin.waitForSelector("#dash-content:not([hidden])", { timeout: 15000 });
  assert.equal(await admin.locator("#stat-completed").innerText(), "46");
  await admin.click("#logout-btn");
  await admin.waitForSelector("#login-screen:not([hidden])");
  assert.equal(await admin.evaluate(() => sessionStorage.getItem("rashid_exam_admin_token")), null);
  assert.match(await admin.locator("#login-message").innerText(), /تم تسجيل الخروج بنجاح/);
  await admin.reload({ waitUntil: "networkidle" });
  assert.equal(await admin.locator("#login-screen").isVisible(), true);
  assert.equal(await admin.locator("#dashboard").isVisible(), false);
  await adminContext.close();

  step("الجوال: الواجهة الرئيسية والنموذج ولوحة الإدارة");
  const mobileStudentContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    locale: "ar-SA",
    timezoneId: "Asia/Riyadh",
  });
  const mobileHome = await mobileStudentContext.newPage();
  watch(mobileHome, "mobile-home");
  await mobileHome.goto(`${server.baseUrl}/`, { waitUntil: "networkidle" });
  await mobileHome.waitForFunction(() => !document.querySelector("#class-select").disabled);
  const mobileHomeMetrics = await mobileHome.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  assert.ok(mobileHomeMetrics.scrollWidth <= mobileHomeMetrics.clientWidth, "لا يوجد تجاوز أفقي في الجوال");
  const mobileCtaBox = await mobileHome.locator("#platform-link").boundingBox();
  assert.ok(mobileCtaBox && visibleInViewportY(mobileCtaBox, 844), "زر المنصة ظاهر في أول شاشة الجوال");
  assert.equal((await mobileHome.locator("#doc-cta").innerText()).trim(), "صور الشاشة ووثق دخولك للاختبار");
  const mobileDocBox = await mobileHome.locator("#doc-cta").boundingBox();
  assert.ok(mobileDocBox && visibleInViewportY(mobileDocBox, 844), "زر التوثيق ظاهر في أول شاشة الجوال");
  await mobileHome.screenshot({ path: "test-output/final-mobile-home.png" });
  await mobileHome.evaluate(() => document.querySelector("#submit-title").scrollIntoView({ block: "start" }));
  await mobileHome.waitForTimeout(1000);
  await mobileHome.screenshot({ path: "test-output/final-mobile-submit.png" });
  await mobileStudentContext.close();

  const mobileAdminContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    locale: "ar-SA",
    timezoneId: "Asia/Riyadh",
  });
  const mobileAdmin = await mobileAdminContext.newPage();
  watch(mobileAdmin, "mobile-admin");
  await mobileAdmin.goto(`${server.baseUrl}/admin/`, { waitUntil: "networkidle" });
  await mobileAdmin.screenshot({ path: "test-output/final-mobile-admin-login.png" });
  const mobileLoginOverflow = await mobileAdmin.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(mobileLoginOverflow <= 1, "شاشة دخول الإدارة لا تتجاوز أفقيًا");
  await mobileAdmin.fill("#admin-password", adminPassword);
  await mobileAdmin.click("#login-btn");
  await mobileAdmin.waitForSelector("#dash-content:not([hidden])", { timeout: 15000 });
  await mobileAdmin.waitForTimeout(350);
  assert.equal(await mobileAdmin.locator("#stat-completed").innerText(), "46");
  const mobileAdminMetrics = await mobileAdmin.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  assert.ok(mobileAdminMetrics.scrollWidth <= mobileAdminMetrics.clientWidth, "لوحة الجوال لا تتجاوز أفقيًا");
  await mobileAdmin.screenshot({ path: "test-output/final-mobile-admin-dashboard.png" });
  await mobileAdmin.evaluate(() => document.querySelector("#students-title").scrollIntoView({ block: "start" }));
  await mobileAdmin.waitForTimeout(300);
  assert.equal(await mobileAdmin.locator("#students-body tr").first().evaluate((row) => getComputedStyle(row).display), "flex");
  await mobileAdmin.screenshot({ path: "test-output/final-mobile-admin-students.png" });
  const mobileModalTrigger = mobileAdmin.locator('button[data-evidence-id="S001"]');
  await mobileModalTrigger.scrollIntoViewIfNeeded();
  await mobileModalTrigger.click();
  await mobileAdmin.waitForSelector("#evidence-image:not([hidden])", { timeout: 15000 });
  await mobileAdmin.waitForTimeout(450);
  const modalMetrics = await mobileAdmin.evaluate(() => {
    const panel = document.querySelector(".modal-panel").getBoundingClientRect();
    return { left: panel.left, right: panel.right, width: innerWidth, scrollWidth: document.documentElement.scrollWidth };
  });
  assert.ok(modalMetrics.left >= 0 && modalMetrics.right <= modalMetrics.width + 1, "نافذة الشاهد مناسبة لعرض الجوال");
  await mobileAdmin.screenshot({ path: "test-output/final-mobile-admin-evidence.png" });
  await mobileAdmin.keyboard.press("Escape");
  await mobileAdmin.click("#mobile-logout");
  await mobileAdmin.waitForSelector("#login-screen:not([hidden])");
  await mobileAdminContext.close();
} finally {
  await browser.close();
  await server.close();
}

const unexpectedConsoleErrors = consoleErrors.filter((text) => !/status of 401/.test(text));
assert.deepEqual(runtimeErrors, [], `أخطاء JavaScript: ${runtimeErrors.join("\n")}`);
assert.deepEqual(unexpectedConsoleErrors, [], `أخطاء المتصفح: ${unexpectedConsoleErrors.join("\n")}`);
console.log(`\n✓ نجح اختبار المتصفح الشامل. لقطات الشاشة في ${path.relative(ROOT, OUT)}`);

function visibleInViewportY(box, height) {
  return box.y >= 0 && box.y + Math.min(box.height, 80) <= height;
}
