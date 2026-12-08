// Page script: loads jobs, saves and removes them, and keeps both lists in sync.

const state = {
  jobs: [],
  saved: [],
  savedIds: new Set(),
  pending: new Set(),
  query: "",
};

const elements = {
  jobs: document.querySelector("#jobs"),
  jobsCount: document.querySelector("#jobs-count"),
  jobsEmpty: document.querySelector("#jobs-empty"),
  jobsError: document.querySelector("#jobs-error"),
  saved: document.querySelector("#saved"),
  savedCount: document.querySelector("#saved-count"),
  savedEmpty: document.querySelector("#saved-empty"),
  savedError: document.querySelector("#saved-error"),
  savedHeading: document.querySelector("#saved-heading"),
  status: document.querySelector("#status"),
  search: document.querySelector("#search"),
};

let jobsRequest = 0;
let statusTimer;

start();

function start() {
  elements.search.addEventListener("input", () => {
    state.query = elements.search.value;
    loadJobs();
  });

  elements.jobs.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action='save']");
    if (!button) return;
    const job = state.jobs.find((item) => item.id === button.dataset.jobId);
    if (job) saveJob(job, button);
  });

  elements.saved.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action='remove']");
    if (!button) return;
    const buttons = [...elements.saved.querySelectorAll("button[data-action='remove']")];
    const job = state.saved.find((item) => item.id === button.dataset.jobId);
    if (job) removeJob(job, button, buttons.indexOf(button));
  });

  loadJobs();
  loadSaved();
}

async function loadJobs() {
  const sequence = ++jobsRequest;
  elements.jobs.setAttribute("aria-busy", "true");
  elements.jobsError.hidden = true;

  try {
    const jobs = await request(`/api/jobs?q=${encodeURIComponent(state.query)}`);
    if (sequence !== jobsRequest) return;
    state.jobs = jobs;
    renderJobs();
  } catch (error) {
    if (sequence !== jobsRequest) return;
    elements.jobsCount.textContent = "Unavailable";
    elements.jobsEmpty.hidden = true;
    showError(elements.jobsError, `Could not load jobs. ${error.message}`);
  } finally {
    if (sequence === jobsRequest) {
      elements.jobs.setAttribute("aria-busy", "false");
    }
  }
}

async function loadSaved() {
  try {
    const saved = await request("/api/saved");
    state.saved = saved;
    state.savedIds = new Set(saved.map((job) => job.id));
    renderSaved();
    renderJobs();
  } catch (error) {
    elements.savedCount.textContent = "Unavailable";
    elements.savedEmpty.hidden = true;
    elements.saved.hidden = true;
    showError(elements.savedError, `Could not load saved jobs. ${error.message}`);
  }
}

function renderJobs() {
  elements.jobs.replaceChildren();
  elements.jobsCount.textContent = countLabel(state.jobs.length, "job");
  elements.jobsEmpty.hidden = state.jobs.length > 0;
  elements.jobsEmpty.textContent = state.query
    ? `No jobs match “${state.query}”.`
    : "There are no jobs to show.";

  for (const job of state.jobs) {
    const item = document.createElement("li");
    item.className = "job";

    const text = document.createElement("div");
    text.className = "job-text";

    const title = document.createElement("h3");
    title.className = "job-title";
    title.textContent = job.title;

    const meta = document.createElement("p");
    meta.className = "job-meta";
    meta.textContent = `${job.company} · ${job.location}`;

    const stipend = document.createElement("p");
    stipend.className = "job-stipend";
    stipend.textContent = `Rs ${job.stipend.toLocaleString("en-IN")} a month`;

    text.append(title, meta, stipend);
    item.append(text, buildSaveButton(job));
    elements.jobs.append(item);
  }
}

function buildSaveButton(job) {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.action = "save";
  button.dataset.jobId = job.id;
  button.className = "save-button";

  if (state.savedIds.has(job.id)) {
    button.disabled = true;
    button.textContent = "Saved";
    button.classList.add("is-saved");
    button.setAttribute("aria-label", `${job.title} is saved`);
  } else {
    button.textContent = "Save";
    button.setAttribute("aria-label", `Save ${job.title} at ${job.company}`);
  }

  return button;
}

function renderSaved({ focusIndex = null } = {}) {
  elements.saved.replaceChildren();
  elements.savedCount.textContent = countLabel(state.saved.length, "saved job");
  elements.savedEmpty.hidden = state.saved.length > 0;
  elements.saved.hidden = state.saved.length === 0;

  state.saved.forEach((job) => {
    const item = document.createElement("li");
    item.className = "saved-job";

    const text = document.createElement("div");
    text.className = "job-text";

    const title = document.createElement("h3");
    title.className = "job-title";
    title.textContent = job.title;

    const meta = document.createElement("p");
    meta.className = "job-meta";
    meta.textContent = `${job.company} · ${job.location}`;

    const button = document.createElement("button");
    button.type = "button";
    button.dataset.action = "remove";
    button.dataset.jobId = job.id;
    button.className = "remove-button";
    button.textContent = "Remove";
    button.setAttribute("aria-label", `Remove ${job.title} from saved jobs`);

    text.append(title, meta);
    item.append(text, button);
    elements.saved.append(item);
  });

  if (focusIndex !== null) {
    const buttons = [...elements.saved.querySelectorAll("button[data-action='remove']")];
    const target = buttons[Math.min(focusIndex, buttons.length - 1)];
    if (target) {
      target.focus();
    } else {
      elements.savedHeading.focus();
    }
  }
}

async function saveJob(job, button) {
  if (state.pending.has(job.id)) return;
  state.pending.add(job.id);
  button.disabled = true;
  button.textContent = "Saving…";

  try {
    const result = await request("/api/saved", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jobId: job.id }),
    });

    if (!state.savedIds.has(job.id)) {
      state.savedIds.add(job.id);
      state.saved.push(job);
    }
    renderSaved();
    renderJobs();
    setStatus(
      result.alreadySaved
        ? `${job.title} was already saved.`
        : `Saved ${job.title}.`,
    );
  } catch (error) {
    setStatus(`Could not save ${job.title}. ${error.message}`, true);
    button.disabled = false;
    button.textContent = "Save";
  } finally {
    state.pending.delete(job.id);
  }
}

async function removeJob(job, button, index) {
  if (state.pending.has(job.id)) return;
  state.pending.add(job.id);
  button.disabled = true;
  button.textContent = "Removing…";

  try {
    await request(`/api/saved/${encodeURIComponent(job.id)}`, { method: "DELETE" });
    state.savedIds.delete(job.id);
    state.saved = state.saved.filter((item) => item.id !== job.id);
    renderSaved({ focusIndex: index });
    renderJobs();
    setStatus(`Removed ${job.title} from saved jobs.`);
  } catch (error) {
    setStatus(`Could not remove ${job.title}. ${error.message}`, true);
    button.disabled = false;
    button.textContent = "Remove";
  } finally {
    state.pending.delete(job.id);
  }
}

async function request(path, options) {
  const response = await fetch(path, options);
  const text = await response.text();

  let body = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }

  if (!response.ok) {
    const message =
      body && typeof body === "object" && typeof body.error === "string"
        ? body.error
        : `Request failed (${response.status}).`;
    throw new Error(message);
  }

  return body;
}

function countLabel(count, noun) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function showError(element, message) {
  element.textContent = message;
  element.hidden = false;
}

function setStatus(message, isError = false) {
  elements.status.textContent = message;
  elements.status.classList.toggle("is-error", isError);

  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => {
    elements.status.textContent = "";
    elements.status.classList.remove("is-error");
  }, 5000);
}
