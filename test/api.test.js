import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import {
  call,
  jobs,
  postJson,
  withApi,
  withReloadedApi,
} from "../test-support/harness.js";

test("GET /api/jobs returns the catalog", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/api/jobs");

    assert.equal(response.status, 200);
    assert.ok(Array.isArray(response.body));
    assert.equal(response.body.length, jobs.length);

    const first = response.body[0];
    assert.equal(typeof first.id, "string");
    assert.equal(typeof first.title, "string");
    assert.equal(typeof first.company, "string");
  });
});

test("GET /api/saved starts with an empty list", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/api/saved");

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, []);
  });
});

test("POST /api/saved saves a job and GET /api/saved returns it", async () => {
  await withApi(async ({ baseUrl }) => {
    const saved = await postJson(baseUrl, "/api/saved", { jobId: "job-3" });

    assert.equal(saved.status, 201);
    assert.deepEqual(saved.body, {
      saved: true,
      jobId: "job-3",
      alreadySaved: false,
    });

    const list = await call(baseUrl, "/api/saved");
    assert.equal(list.status, 200);
    assert.deepEqual(
      list.body.map((job) => job.id),
      ["job-3"],
    );
    assert.equal(list.body[0].title, jobs.find((job) => job.id === "job-3").title);
  });
});

test("saving the same job twice keeps one copy", async () => {
  await withApi(async ({ baseUrl }) => {
    const first = await postJson(baseUrl, "/api/saved", { jobId: "job-2" });
    const second = await postJson(baseUrl, "/api/saved", { jobId: "job-2" });

    assert.equal(first.status, 201);
    assert.equal(first.body.alreadySaved, false);
    assert.equal(second.status, 200);
    assert.equal(second.body.alreadySaved, true);

    const list = await call(baseUrl, "/api/saved");
    assert.equal(list.body.length, 1);
    assert.equal(list.body[0].id, "job-2");
  });
});

test("concurrent saves of the same job keep one copy", async () => {
  await withApi(async ({ baseUrl }) => {
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        postJson(baseUrl, "/api/saved", { jobId: "job-1" }),
      ),
    );

    const statuses = responses.map((response) => response.status).sort();
    assert.deepEqual(statuses, [200, 200, 200, 200, 201]);

    const list = await call(baseUrl, "/api/saved");
    assert.deepEqual(
      list.body.map((job) => job.id),
      ["job-1"],
    );
  });
});

test("saved jobs keep the order they were saved in", async () => {
  await withApi(async ({ baseUrl }) => {
    await postJson(baseUrl, "/api/saved", { jobId: "job-5" });
    await postJson(baseUrl, "/api/saved", { jobId: "job-2" });
    await postJson(baseUrl, "/api/saved", { jobId: "job-7" });

    const list = await call(baseUrl, "/api/saved");
    assert.deepEqual(
      list.body.map((job) => job.id),
      ["job-5", "job-2", "job-7"],
    );
  });
});

test("an unknown job id gives a clear 404 and does not crash the server", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await postJson(baseUrl, "/api/saved", { jobId: "job-999" });

    assert.equal(response.status, 404);
    assert.match(response.body.error, /Unknown job id: job-999/);

    const health = await call(baseUrl, "/api/jobs");
    assert.equal(health.status, 200);
  });
});

test("invalid request bodies are rejected with 400", async () => {
  await withApi(async ({ baseUrl }) => {
    const missing = await postJson(baseUrl, "/api/saved", {});
    assert.equal(missing.status, 400);
    assert.match(missing.body.error, /jobId/);

    const wrongType = await postJson(baseUrl, "/api/saved", { jobId: 42 });
    assert.equal(wrongType.status, 400);

    const blank = await postJson(baseUrl, "/api/saved", { jobId: "   " });
    assert.equal(blank.status, 400);

    const malformed = await call(baseUrl, "/api/saved", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{oops",
    });
    assert.equal(malformed.status, 400);
    assert.match(malformed.body.error, /valid JSON/);
  });
});

test("an empty request body is rejected with 400", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/api/saved", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });

    assert.equal(response.status, 400);
    assert.match(response.body.error, /empty/);
  });
});

test("an oversized request body is rejected with 413", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/api/saved", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jobId: "job-1",
        padding: "x".repeat(70 * 1024),
      }),
    });

    assert.equal(response.status, 413);
    assert.match(response.body.error, /too large/);
  });
});

test("a non-JSON content type is rejected with 415", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/api/saved", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: '{"jobId":"job-1"}',
    });

    assert.equal(response.status, 415);
  });
});

test("DELETE /api/saved/:jobId removes a saved job", async () => {
  await withApi(async ({ baseUrl }) => {
    await postJson(baseUrl, "/api/saved", { jobId: "job-4" });

    const removed = await call(baseUrl, "/api/saved/job-4", { method: "DELETE" });
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body, { removed: true, jobId: "job-4" });

    const list = await call(baseUrl, "/api/saved");
    assert.deepEqual(list.body, []);
  });
});

test("removing a job that is not saved is harmless", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/api/saved/job-6", { method: "DELETE" });

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { removed: false, jobId: "job-6" });
  });
});

test("deleting an unknown job id gives a clear 404", async () => {
  await withApi(async ({ baseUrl }) => {
    const response = await call(baseUrl, "/api/saved/not-a-job", {
      method: "DELETE",
    });

    assert.equal(response.status, 404);
    assert.match(response.body.error, /Unknown job id: not-a-job/);
  });
});

test("saved jobs survive a server reload", async () => {
  await withApi(async ({ baseUrl, dataFile }) => {
    await postJson(baseUrl, "/api/saved", { jobId: "job-8" });

    assert.deepEqual(JSON.parse(await readFile(dataFile, "utf8")), ["job-8"]);

    await withReloadedApi(dataFile, async ({ baseUrl: reloadedUrl }) => {
      const list = await call(reloadedUrl, "/api/saved");
      assert.deepEqual(
        list.body.map((job) => job.id),
        ["job-8"],
      );
    });
  });
});

test("unknown API routes and wrong methods return JSON errors", async () => {
  await withApi(async ({ baseUrl }) => {
    const missing = await call(baseUrl, "/api/nope");
    assert.equal(missing.status, 404);
    assert.match(missing.body.error, /Unknown API endpoint/);

    const wrongMethod = await call(baseUrl, "/api/jobs", { method: "DELETE" });
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get("allow"), "GET");
  });
});

test("serves the page and blocks path traversal", async () => {
  await withApi(async ({ baseUrl }) => {
    const page = await call(baseUrl, "/");
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-type"), /text\/html/);
    assert.match(page.body, /Saved jobs/);

    const traversal = await call(baseUrl, "/..%2Fpackage.json");
    assert.equal(traversal.status, 404);
  });
});
