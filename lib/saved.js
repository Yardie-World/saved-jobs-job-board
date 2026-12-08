// Saved job ids, stored as a JSON array.
//
// A Set is the source of truth while the process runs, so saving the same job
// twice can never create a duplicate. Every change is queued and written
// atomically (temporary file, then rename), so an interrupted write cannot
// leave a half-written JSON file behind.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export class SavedJobs {
  #filePath;
  #ids = new Set();
  #loaded = false;
  #queue = Promise.resolve();

  constructor(filePath) {
    if (typeof filePath !== "string" || filePath.length === 0) {
      throw new TypeError("SavedJobs needs a file path");
    }
    this.#filePath = filePath;
  }

  get filePath() {
    return this.#filePath;
  }

  /** Read the file from disk. Safe to call more than once. */
  async load() {
    let raw;
    try {
      raw = await readFile(this.#filePath, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") {
        this.#ids = new Set();
        this.#loaded = true;
        return this;
      }
      throw error;
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error(
        `Saved jobs file is not valid JSON: ${this.#filePath}. ` +
          "Fix or remove the file, then start the server again.",
      );
    }

    if (!Array.isArray(parsed)) {
      throw new Error(
        `Saved jobs file must contain a JSON array of job ids: ${this.#filePath}`,
      );
    }

    const ids = parsed.filter(
      (value) => typeof value === "string" && value.length > 0,
    );
    this.#ids = new Set(ids);
    this.#loaded = true;
    return this;
  }

  /** Saved job ids in the order they were first saved. */
  list() {
    this.#assertLoaded();
    return [...this.#ids];
  }

  has(jobId) {
    this.#assertLoaded();
    return this.#ids.has(jobId);
  }

  /**
   * Save a job id.
   * @returns {Promise<boolean>} true when the id was new, false when it was
   * already saved.
   */
  add(jobId) {
    this.#assertLoaded();
    return this.#enqueue(async () => {
      if (this.#ids.has(jobId)) return false;

      const before = [...this.#ids];
      this.#ids.add(jobId);
      try {
        await this.#write();
      } catch (error) {
        this.#ids = new Set(before);
        throw error;
      }
      return true;
    });
  }

  /**
   * Remove a job id.
   * @returns {Promise<boolean>} true when something was removed, false when the
   * id was not saved.
   */
  remove(jobId) {
    this.#assertLoaded();
    return this.#enqueue(async () => {
      if (!this.#ids.has(jobId)) return false;

      const before = [...this.#ids];
      this.#ids.delete(jobId);
      try {
        await this.#write();
      } catch (error) {
        this.#ids = new Set(before);
        throw error;
      }
      return true;
    });
  }

  #enqueue(operation) {
    const next = this.#queue.then(operation, operation);
    // Keep the chain alive after an error so later writes still run.
    this.#queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async #write() {
    await mkdir(dirname(this.#filePath), { recursive: true });

    const body = JSON.stringify([...this.#ids], null, 2) + "\n";
    const temporaryPath = `${this.#filePath}.${process.pid}.${Date.now()}.tmp`;

    await writeFile(temporaryPath, body, "utf8");
    await rename(temporaryPath, this.#filePath);
  }

  #assertLoaded() {
    if (!this.#loaded) {
      throw new Error("SavedJobs.load() must finish before the store is used");
    }
  }
}
