// A small job board: a JSON API and one page. Run with `npm start`.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findJob, loadJobs, searchJobs } from "./lib/jobs.js";
import { SavedJobs } from "./lib/saved.js";

const PORT = Number(process.env.PORT ?? 3000);
const MAX_BODY_BYTES = 64 * 1024;
const DEFAULT_SAVED_PATH = fileURLToPath(new URL("./saved.json", import.meta.url));

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, body) {
  const payload = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": payload.length,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(payload);
}

function requireMethod(req, allowed) {
  if (!allowed.includes(req.method)) {
    const error = new HttpError(405, `Method ${req.method} is not allowed here.`);
    error.allowed = allowed;
    throw error;
  }
}

async function readJsonBody(req) {
  if (!String(req.headers["content-type"] ?? "").toLowerCase().includes("application/json")) {
    throw new HttpError(415, "Send the request body as application/json.");
  }

  const chunks = [];
  let size = 0;

  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      throw new HttpError(413, "Request body is too large.");
    }
    chunks.push(chunk);
  }

  if (size === 0) {
    throw new HttpError(400, "Request body is empty.");
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Request body must be valid JSON.");
  }
}

/**
 * Build the HTTP server.
 *
 * @param {object} [options]
 * @param {string} [options.savedPath] where saved job ids are stored; tests
 *   point this at a temporary file.
 */
export function createApp({ savedPath = DEFAULT_SAVED_PATH } = {}) {
  const store = new SavedJobs(savedPath);
  let loadError = null;
  const ready = store.load().catch((error) => {
    loadError = error;
  });

  async function requireStore() {
    await ready;
    if (loadError) {
      throw new HttpError(500, `Could not read saved jobs: ${loadError.message}`);
    }
  }

  async function savedJobs() {
    await requireStore();
    const jobs = await loadJobs();
    return store
      .list()
      .map((id) => findJob(jobs, id))
      .filter(Boolean);
  }

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const { pathname } = url;

      if (pathname === "/api/jobs") {
        requireMethod(req, ["GET"]);
        const jobs = await loadJobs();
        return sendJson(res, 200, searchJobs(jobs, url.searchParams.get("q")));
      }

      if (pathname === "/api/saved") {
        if (req.method === "GET") {
          return sendJson(res, 200, await savedJobs());
        }

        if (req.method === "POST") {
          const body = await readJsonBody(req);
          const rawId = body?.jobId;

          if (typeof rawId !== "string" || rawId.trim() === "") {
            throw new HttpError(
              400,
              'jobId must be a non-empty string, for example { "jobId": "j2" }.',
            );
          }

          const jobId = rawId.trim();
          const jobs = await loadJobs();
          if (!findJob(jobs, jobId)) {
            throw new HttpError(404, `Unknown job id: ${jobId}`);
          }

          await requireStore();
          const added = await store.add(jobId);
          return sendJson(res, added ? 201 : 200, {
            saved: true,
            jobId,
            alreadySaved: !added,
          });
        }

        requireMethod(req, ["GET", "POST"]);
      }

      const savedMatch = /^\/api\/saved\/([^/]+)$/.exec(pathname);
      if (savedMatch) {
        requireMethod(req, ["DELETE"]);

        let jobId;
        try {
          jobId = decodeURIComponent(savedMatch[1]);
        } catch {
          throw new HttpError(400, "Job id in the URL is not valid.");
        }

        const jobs = await loadJobs();
        if (!findJob(jobs, jobId)) {
          throw new HttpError(404, `Unknown job id: ${jobId}`);
        }

        await requireStore();
        const removed = await store.remove(jobId);
        return sendJson(res, 200, { removed, jobId });
      }

      if (req.method === "GET" && (pathname === "/" || pathname === "/app.js")) {
        const file = pathname === "/" ? "index.html" : "app.js";
        const type = file.endsWith(".html") ? "text/html" : "text/javascript";
        const body = await readFile(new URL(`./public/${file}`, import.meta.url));
        res.writeHead(200, {
          "content-type": `${type}; charset=utf-8`,
          "cache-control": "no-store",
        });
        return res.end(body);
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (error) {
      if (error instanceof HttpError) {
        if (error.allowed) {
          res.setHeader("allow", error.allowed.join(", "));
        }
        return sendJson(res, error.status, { error: error.message });
      }
      console.error(error);
      if (!res.headersSent) {
        sendJson(res, 500, { error: "Something went wrong" });
      } else {
        res.end();
      }
    }
  });
}

// Started directly (npm start), not imported by a test.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createApp();

  server.on("error", (error) => {
    console.error(`Could not start the job board: ${error.message}`);
    process.exitCode = 1;
  });

  server.listen(PORT, () => {
    const address = server.address();
    const actualPort =
      typeof address === "object" && address !== null ? address.port : PORT;
    console.log(`Job board on http://localhost:${actualPort}`);
  });
}
