// ينشر ملفات المشروع إلى مستودع GitHub عبر Git Data API دون الحاجة إلى Git CLI.
// الاستخدام (محليًا أو من سير نشر):
//   GITHUB_TOKEN=... GITHUB_REPOSITORY=hasss5g-cpu/rashid-standard-exam node scripts/publish-github.mjs
// المتغير الاختياري ENABLE_PAGES=1 يفعّل GitHub Pages بمصدر GitHub Actions.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKEN = process.env.GITHUB_TOKEN;
const REPO = process.env.GITHUB_REPOSITORY || "hasss5g-cpu/rashid-standard-exam";
const API = "https://api.github.com";

if (!TOKEN) {
  console.error("GITHUB_TOKEN مطلوب (سيُبقي في الذاكرة ولا يُكتب في المستودع).");
  process.exit(1);
}

const INCLUDE = [
  ".env.example",
  ".dockerignore",
  ".gitignore",
  ".github",
  "Dockerfile",
  "package.json",
  "pnpm-lock.yaml",
  "README.md",
  "THIRD-PARTY.md",
  "wrangler.toml",
  "public",
  "scripts",
  "server",
  "tests",
  "worker",
];
// ملاحظة: لا نمنع اسم data داخل public؛ لأنه يحتوي قائمة الطلاب المنشورة.
// البيانات الخاصة في data/ بجذر المشروع غير مشمولة أصلًا في INCLUDE.
const BLOCKED = new Set(["node_modules", "test-output", ".tmp", ".env", ".git", "__pycache__"]);

function collect(absPath, relativePath) {
  const stat = fs.statSync(absPath);
  if (stat.isFile()) {
    if (!BLOCKED.has(path.basename(absPath))) return [{ abs: absPath, path: relativePath.replaceAll("\\", "/") }];
    return [];
  }
  const out = [];
  for (const entry of fs.readdirSync(absPath, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (BLOCKED.has(entry.name)) continue;
    out.push(...collect(path.join(absPath, entry.name), path.posix.join(relativePath, entry.name)));
  }
  return out;
}

const files = INCLUDE.flatMap((item) => collect(path.join(ROOT, item), item)).sort((a, b) => a.path.localeCompare(b.path));
if (!files.some((file) => file.path === "public/index.html")) {
  console.error("لم يُعثر على ملفات المشروع المتوقعة.");
  process.exit(1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function gh(method, endpoint, body, { allowNotFound = false, allowEmpty = false } = {}) {
  const requestBody = body === undefined ? undefined : JSON.stringify(body);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await fetch(`${API}${endpoint}`, {
      method,
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "rashid-standard-exam-deploy",
        ...(requestBody ? { "Content-Type": "application/json" } : {}),
      },
      body: requestBody,
    });
    const text = await response.text();
    let payload = null;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch {
      payload = text;
    }
    if (response.ok) return payload;
    const message = typeof payload === "object" && payload ? payload.message || "" : String(payload || "");
    if (allowNotFound && response.status === 404) return null;
    if (allowEmpty && response.status === 409 && /empty/i.test(message)) return null;
    if ((response.status === 403 || response.status === 429) && attempt < 3 || response.status >= 500 && attempt < 3) {
      const wait = Number(response.headers.get("retry-after") || 0) * 1000 || 1500 * 2 ** attempt;
      console.warn(`إعادة المحاولة بعد ${Math.round(wait / 1000)} ث (${method} ${endpoint} → ${response.status})`);
      await sleep(Math.min(wait, 15000));
      continue;
    }
    const error = new Error(`${method} ${endpoint} → ${response.status}: ${message.slice(0, 300)}`);
    error.status = response.status;
    throw error;
  }
  throw new Error(`فشل الطلب: ${method} ${endpoint}`);
}

const [owner, name] = REPO.split("/");
const repo = await gh("GET", `/repos/${REPO}`);
const user = await gh("GET", "/user");
if (!repo.default_branch) throw new Error("لم يُحدد الفرع الافتراضي للمستودع.");
let headRef = await gh("GET", `/repos/${REPO}/git/ref/heads/${repo.default_branch}`, undefined, { allowNotFound: true, allowEmpty: true });
if (!headRef) {
  // واجهة Git Data API ترفض إنشاء Blobs في مستودع فارغ تمامًا؛ نهيّئ أول Commit عبر Contents API.
  const seed = fs.readFileSync(path.join(ROOT, ".gitignore")).toString("base64");
  await gh("PUT", `/repos/${REPO}/contents/.gitignore`, {
    message: "تهيئة المستودع لنشر بوابة الاختبار المعياري",
    content: seed,
    branch: repo.default_branch,
  });
  headRef = await gh("GET", `/repos/${REPO}/git/ref/heads/${repo.default_branch}`, undefined, { allowEmpty: true });
  console.log("تمت تهيئة المستودع الفارغ بأول Commit.");
}
let parentSha = headRef?.object?.sha || null;
const sameTree = headRef && headRef.object ? await gh("GET", `/repos/${REPO}/git/commits/${headRef.object.sha}`) : null;
if (sameTree) {
  // لا يهم إن كان الملف السابق غير مطابق؛ نرفع الشجرة دائمًا لضمان المزامنة.
}

console.log(`المستودع: ${REPO} (${repo.private ? "خاص" : "عام"}) — ${files.length} ملفًا`);
console.log(parentSha ? `آخر Commit: ${parentSha.slice(0, 10)}` : "المستودع فارغ؛ سيُنشأ أول Commit.");

const blobShas = new Array(files.length);
let next = 0;
async function blobWorker() {
  while (next < files.length) {
    const index = next;
    next += 1;
    const content = fs.readFileSync(files[index].abs).toString("base64");
    const blob = await gh("POST", `/repos/${REPO}/git/blobs`, { content, encoding: "base64" });
    blobShas[index] = blob.sha;
    process.stdout.write(`\rرفع الملفات: ${blobShas.filter(Boolean).length}/${files.length}`);
  }
}
await Promise.all(Array.from({ length: 4 }, blobWorker));
process.stdout.write("\n");

const tree = await gh("POST", `/repos/${REPO}/git/trees`, {
  tree: files.map((file, index) => ({
    path: file.path,
    mode: "100644",
    type: "blob",
    sha: blobShas[index],
  })),
});

const signature = {
  name: user.name || user.login,
  email: user.id ? `${user.id}+${user.login}@users.noreply.github.com` : user.login,
};
const commit = await gh("POST", `/repos/${REPO}/git/commits`, {
  message: process.env.GITHUB_MESSAGE || "نشر بوابة الاختبار المعياري — مدرسة محمد الراشد المتوسطة",
  tree: tree.sha,
  parents: parentSha ? [parentSha] : [],
  author: signature,
  committer: signature,
});

if (headRef) {
  await gh("PATCH", `/repos/${REPO}/git/refs/heads/${repo.default_branch}`, { sha: commit.sha, force: false });
} else {
  await gh("POST", `/repos/${REPO}/git/refs`, { ref: `refs/heads/${repo.default_branch}`, sha: commit.sha });
}
console.log(`تم رفع Commit: ${commit.sha}`);
console.log(`الصفحة: https://github.com/${REPO}`);

if (process.env.ENABLE_PAGES === "1") {
  let pages = null;
  try {
    pages = await gh("GET", `/repos/${REPO}/pages`, undefined, { allowNotFound: true });
  } catch (error) {
    console.warn("تعذر قراءة إعداد Pages:", error.message);
  }
  if (!pages) {
    try {
      pages = await gh("POST", `/repos/${REPO}/pages`, { build_type: "workflow" });
      console.log("تم تفعيل GitHub Pages بمصدر GitHub Actions.");
    } catch (error) {
      console.warn("تعذر تفعيل Pages تلقائيًا:", error.message);
    }
  } else {
    console.log("GitHub Pages مفعّل بالفعل:", pages.html_url || pages.build_type || "");
  }
  if (pages) console.log("رابط Pages:", pages.html_url || `https://${owner}.github.io/${name}/`);
}
