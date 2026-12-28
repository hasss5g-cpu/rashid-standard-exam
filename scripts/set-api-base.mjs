// يضبط عنوان خدمة الـ API في نسخة النشر فقط (تستخدمه GitHub Actions).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const value = String(process.argv[2] || process.env.EXAM_API_BASE || "").trim().replace(/\/+$/, "");

if (!/^https:\/\/[^\s/]+(?:\/[^\s]*)?$/.test(value)) {
  console.error("EXAM_API_BASE يجب أن يكون عنوان HTTPS صالحًا، مثل https://exam-api.example.com");
  process.exit(1);
}
if (value === "https://") {
  console.error("عنوان خدمة التوثيق غير مكتمل.");
  process.exit(1);
}

const configPath = path.join(root, "public", "assets", "js", "config.js");
const before = fs.readFileSync(configPath, "utf8");
const after = before.replace(/apiBase:\s*"(?:[^"\\]|\\.)*"/, `apiBase: ${JSON.stringify(value)}`);

if (!after.includes(`apiBase: ${JSON.stringify(value)}`)) {
  console.error("تعذر العثور على إعداد apiBase في public/assets/js/config.js");
  process.exit(1);
}

fs.writeFileSync(configPath, after, "utf8");
console.log(`تم ضبط apiBase على ${value}`);
