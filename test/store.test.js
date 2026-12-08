import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, test } from "node:test";

import { SavedJobsStore } from "../lib/store.js";

const directories = [];

async function newStoreFile(initialContents = null) {
  const directory = await mkdtemp(join(tmpdir(), "job-board-store-"));
  directories.push(directory);
  const file = join(directory, "saved.json");
  if (initialContents !== null) {
    await writeFile(file, initialContents, "utf8");
  }
  return file;
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

test("starts empty when the file does not exist", async () => {
  const file = await newStoreFile();
  const store = await new SavedJobsStore(file).load();

  assert.deepEqual(store.list(), []);
  assert.equal(store.has("job-1"), false);
});

test("saving the same job twice keeps one copy", async () => {
  const file = await newStoreFile();
  const store = await new SavedJobsStore(file).load();

  assert.equal(await store.add("job-2"), true);
  assert.equal(await store.add("job-2"), false);
  assert.deepEqual(store.list(), ["job-2"]);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), ["job-2"]);
});

test("saved ids survive a reload", async () => {
  const file = await newStoreFile();
  const first = await new SavedJobsStore(file).load();
  await first.add("job-1");
  await first.add("job-4");

  const second = await new SavedJobsStore(file).load();
  assert.deepEqual(second.list(), ["job-1", "job-4"]);
});

test("removal persists and reports whether anything changed", async () => {
  const file = await newStoreFile(JSON.stringify(["job-1", "job-3"]));
  const store = await new SavedJobsStore(file).load();

  assert.equal(await store.remove("job-1"), true);
  assert.equal(await store.remove("job-1"), false);
  assert.deepEqual(store.list(), ["job-3"]);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), ["job-3"]);
});

test("concurrent saves of one id do not duplicate it", async () => {
  const file = await newStoreFile();
  const store = await new SavedJobsStore(file).load();

  const results = await Promise.all([
    store.add("job-5"),
    store.add("job-5"),
    store.add("job-5"),
  ]);

  assert.equal(results.filter(Boolean).length, 1);
  assert.deepEqual(store.list(), ["job-5"]);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), ["job-5"]);
});

test("leaves no temporary files behind", async () => {
  const file = await newStoreFile();
  const store = await new SavedJobsStore(file).load();

  await store.add("job-6");
  await store.remove("job-6");

  const entries = await readdir(dirname(file));
  assert.deepEqual(entries.filter((name) => name.endsWith(".tmp")), []);
});

test("rejects a corrupt saved-jobs file with a clear message", async () => {
  const file = await newStoreFile("{not json");
  await assert.rejects(
    () => new SavedJobsStore(file).load(),
    /Saved jobs file is not valid JSON/,
  );
});

test("rejects a saved-jobs file that is not an array", async () => {
  const file = await newStoreFile(JSON.stringify({ saved: ["job-1"] }));
  await assert.rejects(
    () => new SavedJobsStore(file).load(),
    /must contain a JSON array/,
  );
});

test("ignores duplicate and non-string entries when loading", async () => {
  const file = await newStoreFile(
    JSON.stringify(["job-1", "job-1", 42, null, "", "job-2"]),
  );
  const store = await new SavedJobsStore(file).load();

  assert.deepEqual(store.list(), ["job-1", "job-2"]);
});
