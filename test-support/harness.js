import http from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createApp } from "../lib/app.js";
import { SavedJobsStore } from "../lib/store.js";

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
export const publicDir = join(projectRoot, "public");
export const jobs = JSON.parse(
  await readFile(join(projectRoot, "data", "jobs.json"), "utf8"),
);

/**
 * Start a throwaway server with its own saved-jobs file, run the callback, then
 * shut everything down.
 */
export async function withApi(run, { initialSaved = [] } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "job-board-test-"));
  const dataFile = join(directory, "saved.json");
  await writeFile(dataFile, JSON.stringify(initialSaved), "utf8");

  const store = await new SavedJobsStore(dataFile).load();
  const server = http.createServer(createApp({ store, jobs, publicDir }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    return await run({ baseUrl, dataFile, store, directory });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
}

/** Start a second server over an existing data file, to simulate a reload. */
export async function withReloadedApi(dataFile, run) {
  const store = await new SavedJobsStore(dataFile).load();
  const server = http.createServer(createApp({ store, jobs, publicDir }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    return await run({ baseUrl, store });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

/** Fetch a URL and return the status, parsed body and headers. */
export async function call(baseUrl, path, options = {}) {
  const response = await fetch(baseUrl + path, options);
  const text = await response.text();

  let body = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }

  return { status: response.status, body, headers: response.headers };
}

export function postJson(baseUrl, path, value) {
  return call(baseUrl, path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value),
  });
}
