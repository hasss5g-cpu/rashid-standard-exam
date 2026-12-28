import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../server/app.js";

export const MINIMAL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z9d0AAAAASUVORK5CYII=",
  "base64",
);

export async function startTestServer(overrides = {}) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "rashid-exam-test-"));
  const app = createApp({
    dataDir,
    adminPassword: "545454",
    allowedOrigins: "*",
    ...overrides,
  });
  await new Promise((resolve, reject) => {
    app.server.once("error", reject);
    app.server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  let closed = false;
  return {
    app,
    baseUrl,
    dataDir,
    async close() {
      if (closed) return;
      closed = true;
      await new Promise((resolve) => {
        app.server.close(resolve);
        app.server.closeAllConnections?.();
      });
      app.store.close();
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}

export async function jsonFetch(baseUrl, pathname, options = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, options);
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { response, status: response.status, data };
}

export async function login(baseUrl, password = "545454") {
  return jsonFetch(baseUrl, "/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
}

export function submissionForm({
  studentId = "S001",
  acknowledgment = "true",
  bytes = MINIMAL_PNG,
  filename = "شاهد-الشاشة.png",
  mime = "image/png",
} = {}) {
  const form = new FormData();
  if (studentId !== undefined) form.append("studentId", studentId);
  if (acknowledgment !== undefined) form.append("acknowledgment", acknowledgment);
  if (bytes !== null) form.append("evidence", new Blob([bytes], { type: mime }), filename);
  return form;
}
