import fs from "node:fs";
import path from "node:path";
import { createApp } from "./app.js";
import { PROJECT_ROOT } from "./db.js";

const envPath = path.join(PROJECT_ROOT, ".env");
if (fs.existsSync(envPath)) {
  try {
    process.loadEnvFile(envPath);
  } catch (error) {
    console.warn("تعذر قراءة ملف .env:", error.message);
  }
}

const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || "127.0.0.1";
const dataDir = path.resolve(PROJECT_ROOT, process.env.DATA_DIR || "data");

let app;
try {
  app = createApp({ dataDir });
} catch (error) {
  console.error("تعذر تشغيل الخادم:", error.message);
  process.exit(1);
}

app.server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`المنفذ ${port} مستخدم بالفعل. أوقف الخادم الآخر أو غيّر PORT في ملف .env.`);
  } else {
    console.error("خطأ في الخادم:", error);
  }
  process.exit(1);
});

app.server.listen(port, host, () => {
  const shownHost = host === "0.0.0.0" || host === "::" ? "localhost" : host;
  console.log(`بوابة الاختبار المعياري تعمل الآن على: http://${shownHost}:${port}`);
  console.log(`لوحة الإدارة: http://${shownHost}:${port}/admin/`);
  console.log(`قاعدة البيانات: ${dataDir}`);
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\nإيقاف الخادم (${signal})…`);
  app.server.close(() => {
    try {
      app.store.close();
    } catch {
      // قد تكون القاعدة أُغلقت.
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
