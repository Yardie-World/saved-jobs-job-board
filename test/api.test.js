import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server.js";

/** Start the app on an ephemeral port over a given saved-jobs file. */
async function listen(savedPath) {
  const server = createApp({ savedPath });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** Start the app with a throwaway saved-jobs file, then clean up. */
async function withApi(run, { initialSaved = [] } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "job-board-test-"));
  const savedPath = join(directory, "saved.json");
  await writeFile(savedPath, JSON.stringify(initialSaved), "utf8");

  const server = await listen(savedPath);
  try {
    return await run({ ...server, savedPath, directory });
  } finally {
    await server.close();
    await rm(directory, { recursive: true, force: true });
  }
}

async function call(baseUrl, path, options) {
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

function saveJob(baseUrl, jobId) {
  return call(baseUrl, "/api/saved", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jobId }),
  });
}

test("GET /api/jobs lists every job", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/api/jobs");

    assert.equal(response.status, 200);
    assert.equal(response.body.length, 8);
    assert.equal(response.body[0].id, "j1");
    assert.equal(response.body[0].title, "Data Analyst Intern");
  });
});

test("GET /api/jobs?q= searches the catalog", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/api/jobs?q=kosha");

    assert.equal(response.status, 200);
    assert.deepEqual(response.body.map((job) => job.id), ["j4"]);
  });
});

test("GET /api/saved starts empty", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/api/saved");

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, []);
  });
});

test("POST /api/saved saves a job and returns 201", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await saveJob(baseUrl, "j2");

    assert.equal(response.status, 201);
    assert.deepEqual(response.body, {
      saved: true,
      jobId: "j2",
      alreadySaved: false,
    });

    const list = await call(baseUrl, "/api/saved");
    assert.deepEqual(list.body.map((job) => job.id), ["j2"]);
    assert.equal(list.body[0].company, "Kite Learning");
  });
});

test("a jobId with surrounding spaces is trimmed", async () => {
  await withApi(async ({ baseUrl, savedPath }) => {
    const response = await saveJob(baseUrl, "  j2  ");

    assert.equal(response.status, 201);
    assert.equal(response.body.jobId, "j2");
    assert.deepEqual(JSON.parse(await readFile(savedPath, "utf8")), ["j2"]);
  });
});

test("a JSON content type with a charset is accepted", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/api/saved", {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ jobId: "j3" }),
    });

    assert.equal(response.status, 201);
  });
});

test("saved ids that are no longer in the catalog are ignored", async () => {
  await withApi(
    async ({ baseUrl }) => {
      const response = await call(baseUrl, "/api/saved");

      assert.equal(response.status, 200);
      assert.deepEqual(response.body.map((job) => job.id), ["j1"]);
    },
    { initialSaved: ["j1", "gone"] },
  );
});

test("saving the same job twice returns 200 and keeps one copy", async () => {
  await withApi(async ({ baseUrl }) => {
    const first = await saveJob(baseUrl, "j5");
    const second = await saveJob(baseUrl, "j5");

    assert.equal(first.status, 201);
    assert.equal(second.status, 200);
    assert.equal(second.body.alreadySaved, true);

    const list = await call(baseUrl, "/api/saved");
    assert.deepEqual(list.body.map((job) => job.id), ["j5"]);
  });
});

test("concurrent saves of one job keep one copy", async () => {
  await withApi(async ({ baseUrl }) => {
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => saveJob(baseUrl, "j3")),
    );

    assert.equal(responses.filter((r) => r.status === 201).length, 1);
    assert.equal(responses.filter((r) => r.status === 200).length, 4);

    const list = await call(baseUrl, "/api/saved");
    assert.deepEqual(list.body.map((job) => job.id), ["j3"]);
  });
});

test("saved jobs are listed in the order they were saved", async () => {
  await withApi(async ({ baseUrl }) => {
    await saveJob(baseUrl, "j6");
    await saveJob(baseUrl, "j2");
    await saveJob(baseUrl, "j8");

    const list = await call(baseUrl, "/api/saved");
    assert.deepEqual(list.body.map((job) => job.id), ["j6", "j2", "j8"]);
  });
});

test("an unknown job id is rejected with 404 and a clear message", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await saveJob(baseUrl, "j999");

    assert.equal(response.status, 404);
    assert.match(response.body.error, /Unknown job id: j999/);

    const list = await call(baseUrl, "/api/saved");
    assert.deepEqual(list.body, []);
  });
});

test("a missing jobId is rejected with 400", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/api/saved", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });

    assert.equal(response.status, 400);
    assert.match(response.body.error, /jobId/);
  });
});

test("a non-string jobId is rejected with 400", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/api/saved", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jobId: 42 }),
    });

    assert.equal(response.status, 400);
  });
});

test("an empty request body is rejected with 400", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/api/saved", {
      method: "POST",
      headers: { "content-type": "application/json" },
    });

    assert.equal(response.status, 400);
    assert.match(response.body.error, /empty/);
  });
});

test("malformed JSON is rejected with 400", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/api/saved", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });

    assert.equal(response.status, 400);
    assert.match(response.body.error, /valid JSON/);
  });
});

test("a non-JSON content type is rejected with 415", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/api/saved", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ jobId: "j2" }),
    });

    assert.equal(response.status, 415);
    assert.match(response.body.error, /application\/json/);
  });
});

test("an oversized request body is rejected with 413", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/api/saved", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jobId: "j2", padding: "x".repeat(70 * 1024) }),
    });

    assert.equal(response.status, 413);
    assert.match(response.body.error, /too large/);
  });
});

test("DELETE /api/saved/:jobId removes a saved job", async () => {
  await withApi(async ({ baseUrl }) => {
    await saveJob(baseUrl, "j4");

    const response = await call(baseUrl, "/api/saved/j4", { method: "DELETE" });
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { removed: true, jobId: "j4" });

    const list = await call(baseUrl, "/api/saved");
    assert.deepEqual(list.body, []);
  });
});

test("deleting a job that was not saved reports removed: false", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/api/saved/j7", { method: "DELETE" });

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { removed: false, jobId: "j7" });
  });
});

test("deleting an unknown job id is rejected with 404", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/api/saved/nope", { method: "DELETE" });

    assert.equal(response.status, 404);
    assert.match(response.body.error, /Unknown job id: nope/);
  });
});

test("saved jobs survive a server restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "job-board-restart-"));
  const savedPath = join(directory, "saved.json");
  await writeFile(savedPath, "[]", "utf8");

  try {
    const first = await listen(savedPath);
    try {
      const saved = await saveJob(first.baseUrl, "j6");
      assert.equal(saved.status, 201);
    } finally {
      await first.close();
    }

    const second = await listen(savedPath);
    try {
      const list = await call(second.baseUrl, "/api/saved");
      assert.equal(list.status, 200);
      assert.deepEqual(list.body.map((job) => job.id), ["j6"]);
    } finally {
      await second.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("an unknown API route returns 404", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/api/nope");

    assert.equal(response.status, 404);
    assert.match(response.body.error, /Not found/);
  });
});

test("a wrong method returns 405 with an Allow header", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/api/saved", { method: "PUT" });

    assert.equal(response.status, 405);
    assert.equal(response.headers.get("allow"), "GET, POST");
  });
});

test("GET / serves the page", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await fetch(`${baseUrl}/`);

    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/html/);
    assert.match(await response.text(), /id="saved"/);
  });
});

test("GET /app.js serves the page script", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await fetch(`${baseUrl}/app.js`);

    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/javascript/);
  });
});

test("other files are not served", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/server.js");

    assert.equal(response.status, 404);
  });
});

test("a corrupt saved-jobs file returns 500 without crashing", async () => {
  const directory = await mkdtemp(join(tmpdir(), "job-board-corrupt-"));
  const savedPath = join(directory, "saved.json");
  await writeFile(savedPath, "{oops", "utf8");

  try {
    const server = await listen(savedPath);
    try {
      const saved = await call(server.baseUrl, "/api/saved");
      assert.equal(saved.status, 500);
      assert.match(saved.body.error, /Could not read saved jobs/);

      const save = await saveJob(server.baseUrl, "j2");
      assert.equal(save.status, 500);

      const jobs = await call(server.baseUrl, "/api/jobs");
      assert.equal(jobs.status, 200);
    } finally {
      await server.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
