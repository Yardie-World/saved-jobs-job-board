import { readFile } from "node:fs/promises";

/** Load and validate the job catalog. */
export async function loadJobs(filePath) {
  const raw = await readFile(filePath, "utf8");

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Job catalog is not valid JSON: ${filePath}`);
  }

  if (!Array.isArray(parsed)) {
    throw new Error(`Job catalog must be a JSON array: ${filePath}`);
  }

  const seen = new Set();
  for (const job of parsed) {
    if (!job || typeof job.id !== "string" || job.id.length === 0) {
      throw new Error(`Every job needs a non-empty string id: ${filePath}`);
    }
    if (seen.has(job.id)) {
      throw new Error(`Duplicate job id in catalog: ${job.id}`);
    }
    seen.add(job.id);
  }

  return parsed;
}
