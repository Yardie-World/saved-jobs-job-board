# Job board with saved jobs

A small job board built on Node's built-in HTTP server. It lists eight fictional
roles, lets you save the ones you like, and keeps the saved list on the server so
it survives a page reload and a server restart.

No dependencies. No build step. Node 20 or newer.

## What I built

- A **Save** button on every job card. Saved jobs show a **Saved** state.
- A **Saved jobs** panel on the same page with a live count, the saved roles in
  the order they were saved, and a **Remove** button for each one.
- The API behind it:
  - `GET /api/jobs` — the job catalog
  - `GET /api/saved` — saved jobs as full job objects
  - `POST /api/saved` — save `{ "jobId": "job-2" }`
  - `DELETE /api/saved/:jobId` — remove one saved job
- Saving the same job twice keeps one copy, including when requests arrive at the
  same time.
- An unknown job id returns `404` with a clear JSON error instead of crashing.
- Validation for missing ids, malformed JSON, wrong content types and oversized
  bodies.
- Saved ids are persisted in `data/saved.json` with queued, atomic writes.
- An accessible page: semantic landmarks, keyboard-friendly controls, visible
  focus styles, an `aria-live` status message, and focus moved to the next item
  after a removal.

## Run it

Requires Node 20+ (the project uses the built-in test runner and global `fetch`).

```bash
npm start
```

Open <http://localhost:3000>. To use another port:

```bash
PORT=4000 npm start          # macOS / Linux
$env:PORT=4000; npm start    # PowerShell
```

There are no packages to install, but `npm install` is harmless if you run it out
of habit.

## Test it

```bash
npm test
```

The suite uses `node:test` and `node:assert/strict`. It starts a real HTTP server
on an ephemeral port with a temporary data file, so tests do not touch
`data/saved.json`. The current run is **26 tests, all passing**.

| Area | What is covered |
| --- | --- |
| Store (9 tests) | Empty start, duplicate saves, reload persistence, removal, concurrent saves, atomic writes, corrupt file handling, invalid file shape, bad entries |
| API (17 tests) | Catalog, empty saved list, save, duplicate save, concurrent save, save order, unknown ids, invalid bodies, empty body, oversized body, wrong content type, delete, delete-unsaved, delete-unknown, restart persistence, unknown routes, wrong methods, path traversal |

## API

All API responses are JSON. Errors use `{ "error": "..." }` with a matching
status code.

### `GET /api/jobs`

```json
[
  {
    "id": "job-1",
    "title": "Frontend Engineer",
    "company": "Northwind Labs",
    "location": "Remote (EU)",
    "type": "Full-time",
    "salary": "€65k – €85k",
    "tags": ["React", "TypeScript", "Testing"],
    "description": "…",
    "posted": "Posted 2 days ago"
  }
]
```

### `GET /api/saved`

Returns the saved jobs as full objects, in the order they were first saved.

```json
[
  {
    "id": "job-2",
    "title": "Backend Engineer (Node.js)",
    "company": "Copperline",
    "location": "Berlin, Germany",
    "type": "Full-time",
    "salary": "€70k – €90k",
    "tags": ["Node.js", "PostgreSQL", "APIs"],
    "description": "…",
    "posted": "Posted 3 days ago"
  }
]
```

### `POST /api/saved`

Request:

```json
{ "jobId": "job-2" }
```

- `201` when the job was newly saved:
  `{ "saved": true, "jobId": "job-2", "alreadySaved": false }`
- `200` when it was already saved:
  `{ "saved": true, "jobId": "job-2", "alreadySaved": true }`
- `400` for a missing, blank or non-string `jobId`
- `404` for an unknown job id
- `415` when the body is not sent as `application/json`
- `413` when the body is larger than 64 KB

### `DELETE /api/saved/:jobId`

- `200` for a known job: `{ "removed": true, "jobId": "job-2" }`
- `200` with `"removed": false` when the job exists but was not saved
- `404` for an unknown job id

Example session:

```bash
curl -s http://localhost:3000/api/jobs
curl -s -X POST http://localhost:3000/api/saved \
  -H "Content-Type: application/json" \
  -d '{"jobId":"job-2"}'
curl -s http://localhost:3000/api/saved
curl -s -X DELETE http://localhost:3000/api/saved/job-2
```

## One decision and why

**The saved list is a `Set` in the store, and every change is written atomically
from a queue.**

The brief says saving the same job twice must keep one copy. Putting that rule in
the store — rather than checking in the route handler — means it holds for a
double-click, a retry, and several requests arriving at once, without each caller
having to implement it. The same queue serialises writes to `data/saved.json`,
and each write goes to a temporary file that is renamed into place, so a crash
mid-write cannot leave a truncated JSON file. A plain array of ids is also easy
to inspect and explain, which suits a small app better than a database.

The trade-off is that every save waits for a disk write before responding. With
eight jobs that is negligible. At a larger scale I would move to a database and
make the write asynchronous behind an API response.

## What I would do next

1. **Per-user lists** with authentication, so saved jobs belong to an account
   instead of the server.
2. **A database** (SQLite first) with a uniqueness constraint on
   `(user_id, job_id)`, replacing the JSON file.
3. **Optimistic UI** with request cancellation, so saving feels instant while
   staying correct when a request fails.
4. **A browser end-to-end test** for the save → reload → remove path, in addition
   to the API tests.
5. **Search, filters and job detail pages**, plus pagination for a real catalog.
6. **Operational basics**: structured request logs, a health endpoint, rate
   limiting, compression and a production static-file setup.

## Project structure

```
.
├── package.json
├── server.js              # starts the HTTP server
├── lib/
│   ├── app.js             # routes, validation, static files
│   ├── jobs.js            # loads and validates the job catalog
│   └── store.js           # saved ids, queue, atomic JSON persistence
├── data/
│   ├── jobs.json          # fictional job catalog
│   └── saved.json         # persisted saved ids
├── public/
│   ├── index.html
│   ├── app.js             # fetch calls and DOM rendering
│   ├── styles.css
│   └── favicon.svg
├── test/
│   ├── api.test.js
│   └── store.test.js
└── test-support/
    └── harness.js         # temporary server and data file per test
```

## Notes

- The starter download link was unavailable, so I implemented the same brief
  from scratch using only Node built-ins. It still runs with `npm start` and
  `npm test` exactly as the brief describes.
- All companies, roles and descriptions are fictional. There is no personal data
  in the project, and the work itself contains no name, college or photo.
- The app uses only Node built-ins: no runtime packages and no external assets.
- `data/saved.json` is included as an empty array. It is rewritten on the first
  save.

### AI use

I used an AI coding assistant to draft the first version of the server, store,
page and tests, and to suggest edge cases such as concurrent duplicate saves and
corrupt-file handling. I then reviewed the code, ran `npm test`, and checked save,
duplicate save, reload and remove in the browser. I can explain and change any
part of the implementation.
