# Job board

A small job board for an insiderOne work sample. It is made up: the jobs and
companies are not real.

I started from the provided starter (`jobs.json`, `lib/jobs.js`, `server.js`,
`public/`, `test/`) and added saved jobs on top.

## Run it

You need Node 20 or newer. There are no packages to install.

```
npm start      # then open http://localhost:3000
npm test       # runs the tests in test/
```

To use another port:

```
PORT=4000 npm start          # macOS / Linux
$env:PORT=4000; npm start    # PowerShell
```

## What I added

- A **Save** button on every job card. Once saved, the card shows a **Saved**
  state instead.
- A **Saved jobs** panel on the same page, with a live count, the saved roles in
  the order they were saved, and a **Remove** button for each one.
- Saving the same job twice keeps one copy, including when several requests
  arrive at the same time.
- An unknown job id returns `404` with a clear JSON error instead of crashing.
- Validation for missing ids, malformed JSON, wrong content types and oversized
  bodies.
- Saved ids are stored in `saved.json` with queued, atomic writes, so the list
  survives a page reload and a server restart.
- The starter's search still works and still goes through `GET /api/jobs?q=`.
- The page is accessible: semantic landmarks, keyboard-friendly controls, a
  visible focus ring, an `aria-live` status message and focus moved to the next
  item after a removal.

## API

| Method | Path | Result |
| --- | --- | --- |
| `GET` | `/api/jobs?q=` | All jobs, or the ones matching the search |
| `GET` | `/api/saved` | Saved jobs as full job objects, in save order |
| `POST` | `/api/saved` | Save `{ "jobId": "j2" }` |
| `DELETE` | `/api/saved/:jobId` | Remove one saved job |

All API responses are JSON. Errors use `{ "error": "..." }`.

`POST /api/saved`:

- `201` when the job was newly saved:
  `{ "saved": true, "jobId": "j2", "alreadySaved": false }`
- `200` when it was already saved:
  `{ "saved": true, "jobId": "j2", "alreadySaved": true }`
- `400` for a missing, blank or non-string `jobId`
- `404` for an unknown job id
- `415` when the body is not sent as `application/json`
- `413` when the body is larger than 64 KB

`DELETE /api/saved/:jobId`:

- `200` for a known job: `{ "removed": true, "jobId": "j2" }`
- `200` with `"removed": false` when the job exists but was not saved
- `404` for an unknown job id

Example session:

```bash
curl -s "http://localhost:3000/api/jobs?q=remote"
curl -s -X POST http://localhost:3000/api/saved \
  -H "Content-Type: application/json" \
  -d '{"jobId":"j2"}'
curl -s http://localhost:3000/api/saved
curl -s -X DELETE http://localhost:3000/api/saved/j2
```

## Tests

`npm test` runs the suite on Node's built-in test runner. Each API test starts a
real server on an ephemeral port with a temporary saved-jobs file, so tests never
touch `saved.json`. The current run is **40 tests, all passing**.

| Area | What it covers |
| --- | --- |
| Jobs (3) | Loading the catalog, search by title/company/place, unknown ids |
| Saved jobs store (10) | Empty start, duplicate saves, reload persistence, order, removal, concurrent saves, atomic writes, corrupt file, wrong file shape, bad entries |
| API (27) | Catalog, search, empty list, save, trimmed id, duplicate, concurrent save, save order, unknown ids, invalid bodies, empty body, oversized body, charset content type, wrong content type, stale ids, delete, delete-unsaved, delete-unknown, restart persistence, unknown routes, wrong methods, static page, corrupt file |

## One decision and why

**The saved list is a `Set` in `lib/saved.js`, and every change is written
atomically from a queue.**

The brief says saving the same job twice must keep one copy. Putting that rule in
the store — rather than checking in the request handler — means it holds for a
double-click, a retry, and several requests arriving at once, without each caller
having to implement it. The same queue serialises writes to `saved.json`, and each
write goes to a temporary file that is renamed into place, so a crash mid-write
cannot leave a truncated JSON file. A plain array of ids is also easy to inspect
and explain, which suits a small app better than a database.

The trade-off is that every save waits for a disk write before responding. With
eight jobs that is negligible. At a larger scale I would move to a database and
make the write asynchronous behind the API response.

## What I would do next

1. **Per-user lists** with authentication, so saved jobs belong to an account
   instead of the server.
2. **A database** (SQLite first) with a uniqueness constraint on
   `(user_id, job_id)`, replacing the JSON file.
3. **Optimistic UI** with request cancellation, so saving feels instant while
   staying correct when a request fails.
4. **A browser end-to-end test** for the save → reload → remove path, in addition
   to the API tests.
5. **Pagination** for a real catalog, and remembering the search in the URL.
6. **Operational basics**: structured request logs, a health endpoint and rate
   limiting.

## What is here

- `server.js`: the web server, routes, validation and static files.
- `lib/jobs.js`: reading and searching the jobs. Pure functions.
- `lib/saved.js`: the saved ids, their Set and the atomic JSON writes.
- `jobs.json`: the jobs.
- `saved.json`: the saved ids, starting as an empty array.
- `public/`: the page and its script.
- `test/`: tests, using Node's built-in test runner.

```
.
├── server.js
├── jobs.json
├── saved.json
├── lib/
│   ├── jobs.js
│   └── saved.js
├── public/
│   ├── index.html
│   └── app.js
├── test/
│   ├── api.test.js
│   ├── jobs.test.js
│   └── saved.test.js
├── package.json
└── README.md
```

## Notes

- All companies, roles and descriptions are fictional, as in the starter. There
  is no personal data, photo or contact detail in the project.
- `saved.json` is included as an empty array and is rewritten on the first save.

### AI use

I used an AI coding assistant to draft the first version of the saved-jobs store,
the API handlers, the page and the tests, and to suggest edge cases such as
concurrent duplicate saves and corrupt-file handling. I then reviewed the code,
ran `npm test`, and checked save, duplicate save, reload and remove in the
browser. I can explain and change any part of the implementation.
