import http from "node:http";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { createApp } from "./lib/app.js";
import { loadJobs } from "./lib/jobs.js";
import { SavedJobsStore } from "./lib/store.js";

const here = dirname(fileURLToPath(import.meta.url));

async function main() {
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("PORT must be an integer between 0 and 65535.");
  }

  const jobs = await loadJobs(join(here, "data", "jobs.json"));
  const store = await new SavedJobsStore(join(here, "data", "saved.json")).load();

  const server = http.createServer(
    createApp({
      store,
      jobs,
      publicDir: join(here, "public"),
    }),
  );

  server.listen(port, () => {
    console.log(`Job board running at http://localhost:${port}`);
    console.log("Saved jobs are stored in data/saved.json");
  });
}

main().catch((error) => {
  console.error(`Could not start the job board: ${error.message}`);
  process.exitCode = 1;
});
