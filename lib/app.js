import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";

const MAX_BODY_BYTES = 64 * 1024;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * Build the request handler.
 *
 * @param {object} options
 * @param {import("./store.js").SavedJobsStore} options.store
 * @param {Array<object>} options.jobs
 * @param {string} options.publicDir absolute path to the static files
 * @returns {(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => Promise<void>}
 */
export function createApp({ store, jobs, publicDir }) {
  const jobsById = new Map(jobs.map((job) => [job.id, job]));
  const root = resolve(publicDir);

  function savedJobs() {
    return store
      .list()
      .map((jobId) => jobsById.get(jobId))
      .filter(Boolean);
  }

  async function handleApi(req, res, pathname) {
    if (pathname === "/api/jobs") {
      requireMethod(req, ["GET"]);
      return sendJson(res, 200, jobs);
    }

    if (pathname === "/api/saved") {
      if (req.method === "GET") {
        return sendJson(res, 200, savedJobs());
      }

      if (req.method === "POST") {
        const body = await readJsonBody(req);
        const jobId = body?.jobId;

        if (typeof jobId !== "string" || jobId.trim().length === 0) {
          throw new HttpError(
            400,
            'jobId must be a non-empty string, for example { "jobId": "job-2" }.',
          );
        }

        const id = jobId.trim();
        const job = jobsById.get(id);
        if (!job) {
          throw new HttpError(404, `Unknown job id: ${id}`);
        }

        const added = await store.add(id);
        return sendJson(res, added ? 201 : 200, {
          saved: true,
          jobId: id,
          alreadySaved: !added,
        });
      }

      requireMethod(req, ["GET", "POST"]);
    }

    const savedIdMatch = /^\/api\/saved\/([^/]+)$/.exec(pathname);
    if (savedIdMatch) {
      requireMethod(req, ["DELETE"]);

      let jobId;
      try {
        jobId = decodeURIComponent(savedIdMatch[1]);
      } catch {
        throw new HttpError(400, "Job id in the URL is not valid.");
      }

      if (!jobsById.has(jobId)) {
        throw new HttpError(404, `Unknown job id: ${jobId}`);
      }

      const removed = await store.remove(jobId);
      return sendJson(res, 200, { removed, jobId });
    }

    throw new HttpError(404, "Unknown API endpoint.");
  }

  async function handleStatic(req, res, pathname) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.setHeader("Allow", "GET, HEAD");
      return sendText(res, 405, "Method not allowed");
    }

    const relativePath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    let decoded;
    try {
      decoded = decodeURIComponent(relativePath);
    } catch {
      return sendText(res, 400, "Bad request");
    }

    const filePath = resolve(root, decoded);
    if (filePath !== root && !filePath.startsWith(root + sep)) {
      return sendText(res, 404, "Not found");
    }

    let content;
    try {
      content = await readFile(filePath);
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "EISDIR") {
        return sendText(res, 404, "Not found");
      }
      throw error;
    }

    const type = MIME_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream";
    res.writeHead(200, {
      "Content-Type": type,
      "Content-Length": content.length,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(req.method === "HEAD" ? undefined : content);
  }

  return async function handler(req, res) {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const pathname = url.pathname;

      if (pathname === "/api" || pathname.startsWith("/api/")) {
        await handleApi(req, res, pathname);
        return;
      }

      await handleStatic(req, res, pathname);
    } catch (error) {
      if (error instanceof HttpError) {
        if (error.allowed) {
          res.setHeader("Allow", error.allowed.join(", "));
        }
        sendJson(res, error.status, { error: error.message });
        return;
      }
      console.error(error);
      if (!res.headersSent) {
        sendJson(res, 500, { error: "Internal server error." });
      } else {
        res.end();
      }
    }
  };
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

function sendJson(res, status, value) {
  const body = Buffer.from(JSON.stringify(value));
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

function sendText(res, status, value) {
  const body = Buffer.from(value);
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}
