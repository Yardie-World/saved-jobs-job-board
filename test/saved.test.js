import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SavedJobs } from "../lib/saved.js";

async function withFile(run, { contents = null } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "saved-jobs-test-"));
  const file = join(directory, "saved.json");
  if (contents !== null) {
    await writeFile(file, contents, "utf8");
  }
  try {
    return await run({ file, directory });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const readIds = async (file) => JSON.parse(await readFile(file, "utf8"));

test("a missing file starts empty and is created on the first save", async () => {
  await withFile(async ({ file }) => {
    const store = await new SavedJobs(file).load();
    assert.deepEqual(store.list(), []);

    assert.equal(await store.add("j2"), true);
    assert.deepEqual(await readIds(file), ["j2"]);
  });
});

test("saving the same job twice keeps one copy", async () => {
  await withFile(async ({ file }) => {
    const store = await new SavedJobs(file).load();

    assert.equal(await store.add("j2"), true);
    assert.equal(await store.add("j2"), false);
    assert.deepEqual(store.list(), ["j2"]);
    assert.deepEqual(await readIds(file), ["j2"]);
  });
});

test("saved ids survive a reload", async () => {
  await withFile(async ({ file }) => {
    const first = await new SavedJobs(file).load();
    await first.add("j1");
    await first.add("j5");

    const second = await new SavedJobs(file).load();
    assert.deepEqual(second.list(), ["j1", "j5"]);
  });
});

test("remove reports whether anything changed and persists", async () => {
  await withFile(async ({ file }) => {
    const store = await new SavedJobs(file).load();
    await store.add("j3");

    assert.equal(await store.remove("j3"), true);
    assert.equal(await store.remove("j3"), false);
    assert.deepEqual(store.list(), []);
    assert.deepEqual(await readIds(file), []);
  });
});

test("concurrent saves of one id do not duplicate it", async () => {
  await withFile(async ({ file }) => {
    const store = await new SavedJobs(file).load();

    const results = await Promise.all(
      Array.from({ length: 5 }, () => store.add("j4")),
    );

    assert.equal(results.filter(Boolean).length, 1);
    assert.deepEqual(store.list(), ["j4"]);
    assert.deepEqual(await readIds(file), ["j4"]);
  });
});

test("keeps the order jobs were first saved in", async () => {
  await withFile(async ({ file }) => {
    const store = await new SavedJobs(file).load();
    await store.add("j6");
    await store.add("j1");
    await store.add("j4");

    assert.deepEqual(store.list(), ["j6", "j1", "j4"]);
    assert.deepEqual(await readIds(file), ["j6", "j1", "j4"]);
  });
});

test("leaves no temporary files behind", async () => {
  await withFile(async ({ file }) => {
    const store = await new SavedJobs(file).load();
    await Promise.all([store.add("j1"), store.add("j2"), store.remove("j1")]);

    const entries = await readdir(dirname(file));
    assert.deepEqual(entries, ["saved.json"]);
  });
});

test("rejects a corrupt saved-jobs file with a clear message", async () => {
  await withFile(
    async ({ file }) => {
      await assert.rejects(new SavedJobs(file).load(), /not valid JSON/);
    },
    { contents: "{oops" },
  );
});

test("rejects a saved-jobs file that is not an array", async () => {
  await withFile(
    async ({ file }) => {
      await assert.rejects(new SavedJobs(file).load(), /JSON array/);
    },
    { contents: '{"ids":["j2"]}' },
  );
});

test("ignores duplicate and non-string entries when loading", async () => {
  await withFile(
    async ({ file }) => {
      const store = await new SavedJobs(file).load();
      assert.deepEqual(store.list(), ["j2", "j4"]);
    },
    { contents: JSON.stringify(["j2", "j4", "j2", 7, null, ""]) },
  );
});
