import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = path.join(ROOT, "public");
const problems = [];

function fail(message) {
  problems.push(message);
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

const files = walk(PUBLIC);
const htmlFiles = files.filter((file) => file.endsWith(".html"));
const cssFiles = files.filter((file) => file.endsWith(".css"));
const jsFiles = files.filter((file) => file.endsWith(".js"));
const data = JSON.parse(fs.readFileSync(path.join(PUBLIC, "data", "students.json"), "utf8"));

function relative(file) {
  return path.relative(ROOT, file).replaceAll("\\", "/");
}

function checkLocalRef(sourceFile, rawRef, context) {
  let ref = rawRef.trim();
  if (!ref || ref.startsWith("#") || /^(https?:|mailto:|tel:|data:|blob:|javascript:)/i.test(ref)) return;
  if (ref.startsWith("/")) {
    fail(`${relative(sourceFile)}: رابط يبدأ من جذر النطاق ولا يعمل على GitHub Pages للمشاريع: ${ref}`);
    return;
  }
  const hashIndex = ref.indexOf("#");
  const fragment = hashIndex >= 0 ? ref.slice(hashIndex + 1) : "";
  ref = hashIndex >= 0 ? ref.slice(0, hashIndex) : ref;
  ref = ref.split("?")[0];
  if (!ref) return;
  const target = path.resolve(path.dirname(sourceFile), decodeURIComponent(ref));
  if (!target.startsWith(PUBLIC + path.sep) && target !== PUBLIC) {
    fail(`${relative(sourceFile)}: مرجع يخرج من مجلد public: ${rawRef}`);
    return;
  }
  if (!fs.existsSync(target)) {
    fail(`${relative(sourceFile)}: المرجع غير موجود (${context}): ${rawRef}`);
    return;
  }
  if (!fragment) return;
  if (path.extname(target).toLowerCase() === ".svg" && fragment.startsWith("icon-")) {
    const icons = fs.readFileSync(target, "utf8");
    if (!icons.includes(`id="${fragment}"`)) {
      fail(`${relative(sourceFile)}: الأيقونة غير معرّفة في ${path.basename(target)}: ${fragment}`);
    }
  }
}

// البيانات الأساسية
assert.equal(data.count, 236, "عدد الطلاب يجب أن يكون 236");
assert.equal(data.students.length, 236, "طول قائمة الطلاب لا يطابق count");
assert.deepEqual(data.classes, [1, 2, 3, 4, 5, 6, 7, 8, 9], "الصفوف يجب أن تكون 1–9");
const ids = new Set(data.students.map((student) => student.id));
const names = new Set(data.students.map((student) => student.name));
assert.equal(ids.size, 236, "معرّفات الطلاب يجب أن تكون فريدة");
assert.equal(names.size, 236, "أسماء الطلاب يجب أن تكون فريدة");
for (const student of data.students) {
  assert.ok(student.name.trim().length > 5, `اسم غير مكتمل: ${student.id}`);
  assert.ok(Number.isInteger(student.classNumber) && student.classNumber >= 1 && student.classNumber <= 9);
  assert.equal(student.className, `ثاني متوسط - ${student.classNumber}`);
}

// ملفات الروابط والأصول داخل HTML
for (const file of htmlFiles) {
  const html = fs.readFileSync(file, "utf8");
  if (!/<html[^>]+lang="ar"[^>]+dir="rtl"/.test(html)) fail(`${relative(file)}: يجب أن تكون الصفحة عربية وRTL`);
  if (html.includes("545454")) fail(`${relative(file)}: لا يجوز أن تظهر كلمة المرور في الواجهة`);
  if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)) fail(`${relative(file)}: توجد تعليمة JavaScript داخلية تخالف سياسة CSP`);
  if (/\son[a-z]+\s*=\s*["']/i.test(html)) fail(`${relative(file)}: توجد معالجات أحداث داخلية تخالف سياسة CSP`);
  for (const match of html.matchAll(/\b(?:href|src)="([^"]+)"/g)) {
    checkLocalRef(file, match[1], "href/src");
  }
  for (const match of html.matchAll(new RegExp("<a\\b[^>]*target=\"_blank\"[^>]*>", "g"))) {
    if (!/rel="[^"]*noopener/.test(match[0])) {
      fail(`${relative(file)}: رابط target=_blank بدون rel=noopener: ${match[0].slice(0, 110)}`);
    }
  }
}

// مراجع الخطوط والصور داخل CSS
for (const file of cssFiles) {
  const css = fs.readFileSync(file, "utf8");
  if (/text-align\s*:\s*justify/i.test(css)) fail(`${relative(file)}: المحاذاة justify ممنوعة وفق تفضيلات المستخدم`);
  for (const match of css.matchAll(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/g)) {
    checkLocalRef(file, match[2], "CSS url");
  }
}

// صحة صياغة ملفات JavaScript التي تعمل في المتصفح
for (const file of jsFiles) {
  try {
    new vm.Script(fs.readFileSync(file, "utf8"), { filename: relative(file) });
  } catch (error) {
    fail(`${relative(file)}: خطأ في صياغة JavaScript: ${error.message}`);
  }
  if (fs.readFileSync(file, "utf8").includes("545454")) {
    fail(`${relative(file)}: لا يجوز تضمين كلمة المرور في واجهة العميل`);
  }
}

// الأيقونات الديناميكية في لوحة الإدارة
const iconsSvg = fs.readFileSync(path.join(PUBLIC, "assets", "img", "icons.svg"), "utf8");
const dynamicIconNames = new Set([
  "check-circle",
  "clock",
  "eye",
  "eye-off",
  ...Array.from(
    fs.readFileSync(path.join(PUBLIC, "assets", "js", "admin.js"), "utf8").matchAll(/icon\("([a-z-]+)"\)/g),
    (match) => match[1],
  ),
]);
for (const name of dynamicIconNames) {
  if (!iconsSvg.includes(`id="icon-${name}"`)) fail(`أيقونة ديناميكية غير معرّفة: icon-${name}`);
}

// الأصول الحرجة
for (const asset of [
  "index.html",
  "404.html",
  "robots.txt",
  "admin/index.html",
  "assets/css/fonts.css",
  "assets/css/main.css",
  "assets/css/admin.css",
  "assets/js/config.js",
  "assets/js/app.js",
  "assets/js/admin.js",
  "assets/img/emblem.svg",
  "assets/img/icons.svg",
  "assets/img/og-card.png",
  "assets/img/apple-touch-icon.png",
  "assets/fonts/plex-arabic-400-arabic.woff2",
  "assets/fonts/tajawal-800-arabic.woff2",
  "data/students.json",
]) {
  if (!fs.existsSync(path.join(PUBLIC, asset))) fail(`أصل مفقود: public/${asset}`);
}

if (problems.length) {
  console.error("فشل فحص الجودة:");
  for (const problem of problems) console.error(" -", problem);
  process.exit(1);
}

const byClass = Map.groupBy(data.students, (student) => student.classNumber);
console.log("✓ فحص الجودة ناجح");
console.log(`  الطلاب: ${data.students.length} في ${byClass.size} صفوف`);
console.log(`  الصفحات: ${htmlFiles.length} | ملفات CSS: ${cssFiles.length} | ملفات JS: ${jsFiles.length}`);
console.log("  جميع المراجع المحلية والأيقونات والخطوط موجودة، ولا توجد مخالفات CSP أو محاذاة justify.");
