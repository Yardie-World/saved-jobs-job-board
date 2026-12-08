import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * Stores the ids of saved jobs in a JSON file.
 *
 * The file holds a plain array of job ids, for example:
 *
 *   ["job-2", "job-5"]
 *
 * A Set is the source of truth while the process is running, so saving the
 * same job twice can never create a duplicate. Every mutation is queued and
 * written atomically (temporary file, then rename) so an interrupted write
 * cannot leave a half-written JSON file behind.
 */
export class SavedJobsStore {
  #filePath;
  #savedIds = new Set();
  #loaded = false;
  #queue = Promise.resolve();

  constructor(filePath) {
    if (typeof filePath !== "string" || filePath.length === 0) {
      throw new TypeError("SavedJobsStore needs a file path");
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
        this.#savedIds = new Set();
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

    const ids = parsed.filter((value) => typeof value === "string" && value.length > 0);
    this.#savedIds = new Set(ids);
    this.#loaded = true;
    return this;
  }

  /** Saved job ids in the order they were first saved. */
  list() {
    this.#assertLoaded();
    return [...this.#savedIds];
  }

  has(jobId) {
    this.#assertLoaded();
    return this.#savedIds.has(jobId);
  }

  /**
   * Save a job id.
   * @returns {Promise<boolean>} true when the id was new, false when it was
   * already saved.
   */
  add(jobId) {
    this.#assertLoaded();
    return this.#enqueue(async () => {
      if (this.#savedIds.has(jobId)) return false;

      const before = [...this.#savedIds];
      this.#savedIds.add(jobId);
      try {
        await this.#write();
      } catch (error) {
        this.#savedIds = new Set(before);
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
      if (!this.#savedIds.has(jobId)) return false;

      const before = [...this.#savedIds];
      this.#savedIds.delete(jobId);
      try {
        await this.#write();
      } catch (error) {
        this.#savedIds = new Set(before);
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
    const directory = dirname(this.#filePath);
    await mkdir(directory, { recursive: true });

    const body = JSON.stringify([...this.#savedIds], null, 2) + "\n";
    const temporaryPath = `${this.#filePath}.${process.pid}.${Date.now()}.tmp`;

    await writeFile(temporaryPath, body, "utf8");
    await rename(temporaryPath, this.#filePath);
  }

  #assertLoaded() {
    if (!this.#loaded) {
      throw new Error("SavedJobsStore.load() must finish before the store is used");
    }
  }
}
