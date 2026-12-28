import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { jsonFetch, login, startTestServer, submissionForm } from "./helpers.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(ROOT);
const CHROME = process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const axeSource = fs.readFileSync("node_modules/axe-core/axe.min.js", "utf8");
const evidence = fs.readFileSync("tests/fixtures/evidence-sample.png");
const server = await startTestServer({ allowedOrigins: "*" });
const browser = await chromium.launch({ headless: true, executablePath: CHROME });
const pageErrors = [];
let checks = 0;

async function audit(page, label) {
  await page.evaluate(axeSource);
  const result = await page.evaluate(async () => await axe.run(document, { resultTypes: ["violations"] }));
  assert.equal(
    result.violations.length,
    0,
    `${label}: ${result.violations.map((item) => `${item.id} (${item.nodes.length})`).join(", ")}`,
  );
  checks += 1;
  console.log(`  ✓ ${label}`);
}

try {
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "ar-SA" });
  const page = await desktop.newPage();
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(`${server.baseUrl}/`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.querySelectorAll(".reveal").forEach((node) => node.classList.add("is-visible")));
  await page.waitForTimeout(850);
  await audit(page, "الصفحة الرئيسية — حاسوب");
  await page.goto(`${server.baseUrl}/admin/`, { waitUntil: "networkidle" });
  await audit(page, "تسجيل دخول الإدارة — حاسوب");
  await page.fill("#admin-password", "545454");
  await page.click("#login-btn");
  await page.waitForSelector("#dash-content:not([hidden])");
  await audit(page, "لوحة المتابعة فارغة — حاسوب");

  const seedToken = (await login(server.baseUrl)).data.token;
  const submitted = await jsonFetch(server.baseUrl, "/api/submissions", {
    method: "POST",
    body: submissionForm({ studentId: "S001", bytes: evidence }),
  });
  assert.equal(submitted.status, 201);
  await jsonFetch(server.baseUrl, "/api/admin/logout", {
    method: "POST",
    headers: { Authorization: `Bearer ${seedToken}` },
  });
  await page.click("#refresh-btn");
  await page.waitForFunction(() => document.querySelector("#stat-completed")?.textContent === "1");
  await page.waitForTimeout(200);
  await audit(page, "لوحة المتابعة مع بيانات — حاسوب");
  await page.locator('button[data-evidence-id="S001"]').click();
  await page.waitForSelector("#evidence-image:not([hidden])");
  await page.waitForTimeout(400);
  await audit(page, "نافذة معاينة الشاهد — حاسوب");
  await desktop.close();

  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    locale: "ar-SA",
  });
  const mobilePage = await mobile.newPage();
  mobilePage.on("pageerror", (error) => pageErrors.push(error.message));
  await mobilePage.goto(`${server.baseUrl}/`, { waitUntil: "networkidle" });
  await mobilePage.evaluate(() => document.querySelectorAll(".reveal").forEach((node) => node.classList.add("is-visible")));
  await mobilePage.waitForTimeout(850);
  await audit(mobilePage, "الصفحة الرئيسية — جوال");
  await mobilePage.goto(`${server.baseUrl}/admin/`, { waitUntil: "networkidle" });
  await audit(mobilePage, "تسجيل دخول الإدارة — جوال");
  await mobilePage.fill("#admin-password", "545454");
  await mobilePage.click("#login-btn");
  await mobilePage.waitForSelector("#dash-content:not([hidden])");
  await mobilePage.waitForTimeout(250);
  await audit(mobilePage, "لوحة المتابعة — جوال");
  await mobilePage.locator('button[data-evidence-id="S001"]').click();
  await mobilePage.waitForSelector("#evidence-image:not([hidden])");
  await mobilePage.waitForTimeout(400);
  await audit(mobilePage, "نافذة معاينة الشاهد — جوال");
  await mobile.close();
} finally {
  await browser.close();
  await server.close();
}

assert.deepEqual(pageErrors, []);
console.log(`\n✓ نجح التدقيق الآلي للوصول: ${checks} حالات دون مخالفات axe.`);
