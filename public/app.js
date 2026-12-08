const state = {
  jobs: [],
  savedIds: [],
  pending: new Set(),
};

const elements = {
  jobsList: document.querySelector("#jobs-list"),
  jobsCount: document.querySelector("#jobs-count"),
  jobsEmpty: document.querySelector("#jobs-empty"),
  jobsError: document.querySelector("#jobs-error"),
  savedList: document.querySelector("#saved-list"),
  savedCount: document.querySelector("#saved-count"),
  savedEmpty: document.querySelector("#saved-empty"),
  savedError: document.querySelector("#saved-error"),
  savedHeading: document.querySelector("#saved-heading"),
  status: document.querySelector("#status"),
  jobTemplate: document.querySelector("#job-card-template"),
  savedTemplate: document.querySelector("#saved-item-template"),
};

const jobsById = new Map();
const saveButtons = new Map();
let statusTimer;

init();

async function init() {
  try {
    const [jobs, saved] = await Promise.all([
      request("/api/jobs"),
      request("/api/saved"),
    ]);

    state.jobs = jobs;
    state.savedIds = saved.map((job) => job.id);
    for (const job of jobs) jobsById.set(job.id, job);
  } catch (error) {
    const message = `Could not load the job board. ${error.message}`;
    showError(elements.jobsError, message);
    showError(elements.savedError, message);
    elements.jobsCount.textContent = "Unavailable";
    elements.savedCount.textContent = "—";
    elements.jobsEmpty.hidden = true;
    elements.savedEmpty.hidden = true;
    elements.savedList.hidden = true;
    elements.jobsList.setAttribute("aria-busy", "false");
    return;
  }

  renderJobs();
  renderSaved();
}

function renderJobs() {
  elements.jobsList.replaceChildren();
  saveButtons.clear();

  if (state.jobs.length === 0) {
    elements.jobsEmpty.hidden = false;
  } else {
    elements.jobsEmpty.hidden = true;
  }

  for (const job of state.jobs) {
    const card = elements.jobTemplate.content.firstElementChild.cloneNode(true);

    card.querySelector(".monogram").textContent = monogram(job.company);
    card.querySelector(".job-title").textContent = job.title;
    card.querySelector(".job-company").textContent = job.company;
    card.querySelector(".job-description").textContent = job.description;
    card.querySelector(".job-posted").textContent = job.posted ?? "";

    const meta = card.querySelector(".job-meta");
    for (const part of [job.location, job.type, job.salary]) {
      if (!part) continue;
      const span = document.createElement("span");
      span.textContent = part;
      meta.append(span);
    }

    const tags = card.querySelector(".tag-list");
    for (const tag of job.tags ?? []) {
      const item = document.createElement("li");
      item.textContent = tag;
      tags.append(item);
    }

    const button = card.querySelector(".save-button");
    button.addEventListener("click", () => handleSave(job));
    saveButtons.set(job.id, button);

    elements.jobsList.append(card);
    syncSaveButton(job.id);
  }

  elements.jobsCount.textContent = `${state.jobs.length} ${plural(state.jobs.length, "role")}`;
  elements.jobsList.setAttribute("aria-busy", "false");
}

function renderSaved({ focusIndex = null } = {}) {
  elements.savedError.hidden = true;

  const savedJobs = state.savedIds
    .map((jobId) => jobsById.get(jobId))
    .filter(Boolean);

  elements.savedCount.textContent = String(savedJobs.length);
  elements.savedCount.setAttribute(
    "aria-label",
    `${savedJobs.length} saved ${plural(savedJobs.length, "job")}`,
  );

  elements.savedEmpty.hidden = savedJobs.length > 0;
  elements.savedList.hidden = savedJobs.length === 0;
  elements.savedList.replaceChildren();

  savedJobs.forEach((job, index) => {
    const item = elements.savedTemplate.content.firstElementChild.cloneNode(true);
    item.querySelector(".saved-title").textContent = job.title;
    item.querySelector(".saved-meta").textContent = `${job.company} · ${job.location}`;

    const button = item.querySelector(".remove-button");
    button.setAttribute("aria-label", `Remove ${job.title} from saved jobs`);
    button.disabled = state.pending.has(job.id);
    button.addEventListener("click", () => handleRemove(job, index));

    elements.savedList.append(item);
  });

  if (focusIndex !== null) {
    const buttons = elements.savedList.querySelectorAll(".remove-button");
    const next = buttons[focusIndex] ?? elements.savedHeading;
    if (next === elements.savedHeading) {
      elements.savedHeading.setAttribute("tabindex", "-1");
    }
    next.focus();
  }
}

async function handleSave(job) {
  if (state.pending.has(job.id) || isSaved(job.id)) return;

  state.pending.add(job.id);
  syncSaveButton(job.id);

  try {
    const result = await request("/api/saved", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId: job.id }),
    });

    if (!isSaved(job.id)) state.savedIds.push(job.id);
    renderSaved();
    showStatus(
      result.alreadySaved
        ? `Already saved: ${job.title}.`
        : `Saved ${job.title} at ${job.company}.`,
    );
  } catch (error) {
    showStatus(`Could not save ${job.title}. ${error.message}`, "error");
  } finally {
    state.pending.delete(job.id);
    syncSaveButton(job.id);
  }
}

async function handleRemove(job, index) {
  if (state.pending.has(job.id)) return;

  state.pending.add(job.id);
  renderSaved();

  try {
    await request(`/api/saved/${encodeURIComponent(job.id)}`, { method: "DELETE" });
    state.savedIds = state.savedIds.filter((jobId) => jobId !== job.id);
    showStatus(`Removed ${job.title} from saved jobs.`);
    renderSaved({ focusIndex: index });
  } catch (error) {
    showStatus(`Could not remove ${job.title}. ${error.message}`, "error");
    renderSaved();
  } finally {
    state.pending.delete(job.id);
    syncSaveButton(job.id);
  }
}

function syncSaveButton(jobId) {
  const button = saveButtons.get(jobId);
  const job = jobsById.get(jobId);
  if (!button || !job) return;

  const saved = isSaved(jobId);
  const saving = state.pending.has(jobId);

  button.disabled = saved || saving;
  button.classList.toggle("is-saved", saved);
  button.classList.toggle("is-saving", saving && !saved);
  button.setAttribute("aria-pressed", String(saved));
  button.setAttribute(
    "aria-label",
    saved ? `${job.title} is saved` : `Save ${job.title} at ${job.company}`,
  );
  button.textContent = saved ? "Saved ✓" : saving ? "Saving…" : "Save job";
}

async function request(url, options) {
  const response = await fetch(url, options);
  const text = await response.text();
  let data = null;

  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      // The status code still carries the useful information.
    }
  }

  if (!response.ok) {
    throw new Error(data?.error ?? `Request failed with status ${response.status}.`);
  }

  return data;
}

function isSaved(jobId) {
  return state.savedIds.includes(jobId);
}

function monogram(company) {
  const first = String(company ?? "").trim().charAt(0);
  return first ? first.toUpperCase() : "?";
}

function plural(count, word) {
  return count === 1 ? word : `${word}s`;
}

function showStatus(message, kind = "success") {
  window.clearTimeout(statusTimer);
  elements.status.textContent = message;
  elements.status.classList.toggle("is-error", kind === "error");
  elements.status.classList.add("is-visible");

  statusTimer = window.setTimeout(() => {
    elements.status.classList.remove("is-visible");
  }, 4000);
}

function showError(element, message) {
  element.textContent = message;
  element.hidden = false;
}
