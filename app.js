// Fiesta sa Ani Tabulator
// Vanilla JS, no build step. All data is stored locally with IndexedDB.

const DEFAULT_CRITERIA = [
  { id: "vocal", label: "Vocal quality", max: 40 },
  { id: "interp", label: "Interpretation & expression", max: 25 },
  { id: "stage", label: "Stage presence", max: 20 },
  { id: "impact", label: "Overall impact", max: 15 },
];

const TITLES = ["Grand Champion", "2nd Place", "3rd Place"];
const VIEWS = ["setup", "scoring", "sheets", "results"];

const state = {
  judges: [],
  contestants: [],
  scores: {}, // "judgeId-contestantId" -> { key, judgeId, contestantId, [criterionId]: number|null }
  criteria: DEFAULT_CRITERIA.map((c) => ({ ...c })),
  activeJudge: null,
  activeView: "setup",
  filters: { query: "", status: "all" },
  snapshots: [], // newest first; restore points are kept outside the competition data
  storageOK: true,
};

const MAX_SNAPSHOTS = 15;

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const esc = (text) =>
  String(text ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const cloneData = (value) => (typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value)));

const scoreKey = (judgeId, contestantId) => `${judgeId}-${contestantId}`;
const maxTotal = () => state.criteria.reduce((sum, c) => sum + Number(c.max), 0);
const getActiveJudge = () => state.judges.find((j) => j.id === state.activeJudge) || state.judges[0] || null;
const getScore = (judgeId, contestantId) => state.scores[scoreKey(judgeId, contestantId)] || null;

function totalFor(score) {
  if (!score) return 0;
  return state.criteria.reduce((sum, c) => {
    const value = Number(score[c.id]);
    return sum + (Number.isFinite(value) ? value : 0);
  }, 0);
}

function isComplete(score) {
  if (!score) return false;
  return state.criteria.every((c) => {
    const value = score[c.id];
    return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
  });
}

const average = (numbers) => (numbers.length ? numbers.reduce((a, b) => a + b, 0) / numbers.length : null);

function initials(name) {
  return String(name)
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] || "")
    .join("")
    .toUpperCase();
}

function pluralize(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

function normalizeCriteria(raw) {
  if (!Array.isArray(raw)) return DEFAULT_CRITERIA.map((c) => ({ ...c }));
  return DEFAULT_CRITERIA.map((fallback) => {
    const found = raw.find((item) => item && item.id === fallback.id);
    const label = found && typeof found.label === "string" && found.label.trim() ? found.label.trim().slice(0, 40) : fallback.label;
    const max = Number(found?.max);
    return {
      id: fallback.id,
      label,
      max: Number.isFinite(max) && max >= 1 && max <= 999 ? Math.round(max) : fallback.max,
    };
  });
}

function dateStamp() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function longDate() {
  return new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

/* ---------------- Storage status ---------------- */

let pendingWrites = 0;

function setSaveStatus(mode) {
  const pill = $("#save-status");
  const text = $("#save-text");
  if (!pill || !text) return;

  pill.classList.toggle("is-saving", mode === "saving");
  pill.classList.toggle("is-error", mode === "error");
  text.textContent = mode === "saving" ? "Saving…" : mode === "error" ? "Not saved" : "Saved locally";
}

function beginWrite() {
  pendingWrites += 1;
  setSaveStatus("saving");
}

function endWrite(failed) {
  pendingWrites = Math.max(0, pendingWrites - 1);
  if (failed) setSaveStatus("error");
  else if (pendingWrites === 0) setSaveStatus("saved");
}

async function persist(operation) {
  beginWrite();
  let failed = false;
  try {
    return await operation();
  } catch (error) {
    failed = true;
    handleStorageError(error);
    throw error;
  } finally {
    endWrite(failed);
  }
}

function saveSetting(key, value) {
  DB.put("settings", { key, value }).catch((error) => {
    if (state.storageOK) handleStorageError(error);
  });
}

function showStorageWarning(message) {
  const warning = $("#storage-warning");
  if (!warning) return;
  if (message) {
    const span = $("span", warning);
    if (span) span.textContent = message;
  }
  warning.hidden = false;
}

function handleStorageError(error) {
  console.error("Storage error:", error);
  if (state.storageOK) {
    state.storageOK = false;
    showStorageWarning();
    toast("Local storage is unavailable. Changes may be lost on refresh.", "error");
  }
}

/* ---------------- Toasts & dialogs ---------------- */

function toast(message, tone = "success") {
  const region = $("#toast-region");
  if (!region) return;

  while (region.children.length >= 3) region.firstElementChild?.remove();

  const icon = tone === "error" ? "close" : tone === "warn" ? "alert" : tone === "info" ? "info" : "check";
  const element = document.createElement("div");
  element.className = `toast toast-${tone}`;
  element.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#icon-${icon}" /></svg><span>${esc(message)}</span>`;
  region.appendChild(element);

  requestAnimationFrame(() => element.classList.add("is-visible"));
  window.setTimeout(() => {
    element.classList.remove("is-visible");
    window.setTimeout(() => element.remove(), 260);
  }, 3200);
}

let dialogOpen = false;

function openDialog({
  title = "",
  message = "",
  fields = null,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
  hideCancel = false,
} = {}) {
  const backdrop = $("#modal-backdrop");
  const modal = $(".modal", backdrop);
  const titleEl = $("#modal-title");
  const messageEl = $("#modal-message");
  const body = $("#modal-body");
  const cancelBtn = $("#modal-cancel");
  const confirmBtn = $("#modal-confirm");
  const closeBtn = $("#modal-close");

  if (!backdrop || dialogOpen) return Promise.resolve(null);
  dialogOpen = true;

  titleEl.textContent = title;
  messageEl.textContent = message;
  messageEl.hidden = !message;

  body.innerHTML = fields
    ? fields
        .map(
          (field) => `<label class="modal-field">
            <span>${esc(field.label)}</span>
            <input type="text" data-field="${esc(field.key)}" value="${esc(field.value ?? "")}"
              placeholder="${esc(field.placeholder ?? "")}" maxlength="${Number(field.maxlength) || 80}"
              autocomplete="off" ${field.required ? "required" : ""} />
          </label>`
        )
        .join("")
    : "";

  cancelBtn.hidden = hideCancel;
  cancelBtn.textContent = cancelLabel;
  confirmBtn.textContent = confirmLabel;
  confirmBtn.className = `btn ${danger ? "btn-danger" : "btn-primary"}`;

  backdrop.hidden = false;
  document.body.classList.add("modal-open");
  requestAnimationFrame(() => backdrop.classList.add("is-open"));

  const firstInput = body.querySelector("input");
  window.setTimeout(() => {
    if (firstInput) {
      firstInput.focus();
      firstInput.select();
    } else {
      confirmBtn.focus();
    }
  }, 40);

  return new Promise((resolve) => {
    let settled = false;

    const close = (value) => {
      if (settled) return;
      settled = true;
      dialogOpen = false;
      backdrop.classList.remove("is-open");
      document.body.classList.remove("modal-open");
      backdrop.hidden = true;
      body.innerHTML = "";
      backdrop.removeEventListener("click", onBackdrop);
      backdrop.removeEventListener("keydown", onKeydown);
      body.removeEventListener("input", onInput);
      window.setTimeout(() => resolve(value), 120);
    };

    const onCancel = () => close(null);

    const onConfirm = () => {
      if (!fields) {
        close(true);
        return;
      }

      const values = {};
      let invalid = false;
      body.querySelectorAll("input[data-field]").forEach((input) => {
        const definition = fields.find((field) => field.key === input.dataset.field);
        const value = input.value.trim();
        if (definition?.required && !value) {
          invalid = true;
          input.classList.add("is-invalid");
          input.focus();
        } else {
          input.classList.remove("is-invalid");
        }
        values[input.dataset.field] = value;
      });

      if (!invalid) close(values);
    };

    const onBackdrop = (event) => {
      if (event.target === backdrop) onCancel();
    };

    const onKeydown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
      } else if (event.key === "Enter" && event.target.tagName !== "BUTTON") {
        event.preventDefault();
        onConfirm();
      }
    };

    const onInput = (event) => event.target.classList?.remove("is-invalid");

    cancelBtn.onclick = onCancel;
    confirmBtn.onclick = onConfirm;
    closeBtn.onclick = onCancel;
    backdrop.addEventListener("click", onBackdrop);
    backdrop.addEventListener("keydown", onKeydown);
    body.addEventListener("input", onInput);
  });
}

function confirmDialog({ title, message, confirmLabel = "Confirm", danger = false }) {
  return openDialog({ title, message, confirmLabel, danger }).then(Boolean);
}

/* ---------------- Navigation ---------------- */

function showView(name, { persistView = true, scroll = true } = {}) {
  if (!VIEWS.includes(name)) name = "setup";
  state.activeView = name;

  $$("[data-view]").forEach((button) => {
    const active = button.dataset.view === name;
    button.classList.toggle("is-active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });

  $$(".view").forEach((view) => view.classList.toggle("active", view.id === name));

  if (name === "setup") renderSetup();
  if (name === "scoring") renderScoring();
  if (name === "sheets") renderSheets();
  if (name === "results") renderResults();

  if (persistView) saveSetting("activeView", name);

  try {
    const url = new URL(window.location.href);
    if (name === "setup") url.searchParams.delete("view");
    else url.searchParams.set("view", name);
    window.history.replaceState(null, "", url);
  } catch {
    /* file:// or restricted context — ignore */
  }

  if (scroll) window.scrollTo({ top: 0, left: 0, behavior: "auto" });
}

/* ---------------- Setup ---------------- */

function renderSetup() {
  const judgeCount = state.judges.length;
  const contestantCount = state.contestants.length;
  const expected = judgeCount * contestantCount;
  const done = countCompletedSheets();
  const percent = expected ? Math.round((done / expected) * 100) : 0;

  $("#stat-judges").textContent = judgeCount;
  $("#stat-contestants").textContent = contestantCount;
  $("#stat-sheets").textContent = `${done} / ${expected}`;
  $("#stat-bar").style.width = `${percent}%`;
  $("#stat-progress").textContent = expected
    ? `${percent}% of all score sheets complete`
    : "Add judges and contestants to get started";
  $("#judge-count").textContent = judgeCount;
  $("#contestant-count").textContent = contestantCount;
  $("#criteria-total").textContent = `${maxTotal()} pts`;

  const judgeList = $("#judge-list");
  judgeList.innerHTML = judgeCount
    ? state.judges
        .map((judge) => {
          const scored = countCompletedForJudge(judge.id);
          const meta = contestantCount
            ? `${scored} of ${pluralize(contestantCount, "contestant")} scored`
            : "No contestants added yet";
          return `<li class="entity">
            <span class="avatar">${esc(initials(judge.name))}</span>
            <div class="entity-main">
              <strong>${esc(judge.name)}</strong>
              <small>${meta}</small>
            </div>
            <div class="entity-actions">
              <button type="button" class="icon-btn" data-action="edit" data-type="judge" data-id="${judge.id}" aria-label="Edit ${esc(judge.name)}">
                <svg class="icon" aria-hidden="true"><use href="#icon-pencil" /></svg>
              </button>
              <button type="button" class="icon-btn danger" data-action="remove" data-type="judge" data-id="${judge.id}" aria-label="Remove ${esc(judge.name)}">
                <svg class="icon" aria-hidden="true"><use href="#icon-trash" /></svg>
              </button>
            </div>
          </li>`;
        })
        .join("")
    : `<li class="empty-row">
        <span class="empty-row-icon"><svg class="icon" aria-hidden="true"><use href="#icon-users" /></svg></span>
        <span>No judges yet. Add the first one above.</span>
      </li>`;

  const contestantList = $("#contestant-list");
  contestantList.innerHTML = contestantCount
    ? state.contestants
        .map((contestant, index) => {
          const scored = state.judges.filter((judge) => isComplete(getScore(judge.id, contestant.id))).length;
          const meta = judgeCount
            ? `Scored by ${scored} of ${pluralize(judgeCount, "judge")}`
            : "No judges added yet";
          return `<li class="entity">
            <span class="number-badge">${index + 1}</span>
            <div class="entity-main">
              <strong>${esc(contestant.name)}</strong>
              <small>${contestant.song ? esc(contestant.song) : "No song specified"} · ${meta}</small>
            </div>
            <div class="entity-actions">
              <button type="button" class="icon-btn" data-action="edit" data-type="contestant" data-id="${contestant.id}" aria-label="Edit ${esc(contestant.name)}">
                <svg class="icon" aria-hidden="true"><use href="#icon-pencil" /></svg>
              </button>
              <button type="button" class="icon-btn danger" data-action="remove" data-type="contestant" data-id="${contestant.id}" aria-label="Remove ${esc(contestant.name)}">
                <svg class="icon" aria-hidden="true"><use href="#icon-trash" /></svg>
              </button>
            </div>
          </li>`;
        })
        .join("")
    : `<li class="empty-row">
        <span class="empty-row-icon"><svg class="icon" aria-hidden="true"><use href="#icon-mic" /></svg></span>
        <span>No contestants yet. Add the first one above.</span>
      </li>`;

  renderSnapshots();
}

function renderCriteriaForm() {
  const list = $("#criteria-list");
  if (!list) return;

  list.innerHTML = state.criteria
    .map(
      (criterion, index) => `<div class="criteria-row">
        <span class="criteria-index">${index + 1}</span>
        <label class="criteria-field">
          <span class="sr-only">Criterion ${index + 1} label</span>
          <input type="text" data-criteria-label="${criterion.id}" value="${esc(criterion.label)}" maxlength="40" required />
        </label>
        <label class="criteria-points">
          <span class="sr-only">${esc(criterion.label)} maximum points</span>
          <input type="number" inputmode="numeric" min="1" max="999" step="1" data-criteria-max="${criterion.id}" value="${criterion.max}" required />
          <span>pts</span>
        </label>
      </div>`
    )
    .join("");

  $("#criteria-total").textContent = `${maxTotal()} pts`;
}

function countCompletedSheets() {
  let total = 0;
  state.judges.forEach((judge) => {
    state.contestants.forEach((contestant) => {
      if (isComplete(getScore(judge.id, contestant.id))) total += 1;
    });
  });
  return total;
}

function countCompletedForJudge(judgeId) {
  return state.contestants.filter((contestant) => isComplete(getScore(judgeId, contestant.id))).length;
}

async function handleAddJudge(event) {
  event.preventDefault();
  const input = $("#judge-name");
  const name = input.value.trim();
  if (!name) {
    input.focus();
    return;
  }

  if (state.judges.some((judge) => judge.name.toLowerCase() === name.toLowerCase())) {
    toast("That judge is already on the list.", "warn");
    input.select();
    return;
  }

  try {
    const id = await persist(() => DB.put("judges", { name }));
    state.judges.push({ id, name });
    if (state.activeJudge === null) {
      state.activeJudge = id;
      saveSetting("activeJudge", id);
    }
    input.value = "";
    renderSetup();
    input.focus();
    toast(`${name} added.`);
  } catch {
    /* handled by persist */
  }
}

async function handleAddContestant(event) {
  event.preventDefault();
  const nameInput = $("#contestant-name");
  const songInput = $("#contestant-song");
  const name = nameInput.value.trim();
  const song = songInput.value.trim();

  if (!name) {
    nameInput.focus();
    return;
  }

  if (state.contestants.some((contestant) => contestant.name.toLowerCase() === name.toLowerCase())) {
    toast("That contestant is already on the list.", "warn");
    nameInput.select();
    return;
  }

  try {
    const id = await persist(() => DB.put("contestants", { name, song }));
    state.contestants.push({ id, name, song });
    event.target.reset();
    renderSetup();
    nameInput.focus();
    toast(`${name} added as contestant #${state.contestants.length}.`);
  } catch {
    /* handled by persist */
  }
}

function handleSetupListClick(event) {
  const button = event.target.closest?.("[data-action]");
  if (!button) return;

  const type = button.dataset.type;
  const id = Number(button.dataset.id);
  if (button.dataset.action === "remove") removeEntry(type, id);
  if (button.dataset.action === "edit") editEntry(type, id);
}

async function removeEntry(type, id) {
  const isJudge = type === "judge";
  const item = isJudge ? state.judges.find((j) => j.id === id) : state.contestants.find((c) => c.id === id);
  if (!item) return;

  const confirmed = await confirmDialog({
    title: `Remove ${item.name}?`,
    message: `Any scores attached to this ${type} will be deleted too. An automatic save point will be created first so this can be undone.`,
    confirmLabel: `Remove ${type}`,
    danger: true,
  });
  if (!confirmed) return;

  try {
    await createSnapshot(`Before removing ${item.name}`, { auto: true });
    await persist(async () => {
      await DB.remove(isJudge ? "judges" : "contestants", id);

      const related = Object.values(state.scores).filter((score) =>
        isJudge ? score.judgeId === id : score.contestantId === id
      );
      await Promise.all(related.map((score) => DB.remove("scores", score.key)));
      related.forEach((score) => delete state.scores[score.key]);

      if (isJudge) {
        state.judges = state.judges.filter((judge) => judge.id !== id);
        if (state.activeJudge === id) {
          state.activeJudge = state.judges[0]?.id ?? null;
          saveSetting("activeJudge", state.activeJudge);
        }
      } else {
        state.contestants = state.contestants.filter((contestant) => contestant.id !== id);
      }
    });

    renderSetup();
    toast(`${item.name} removed.`);
  } catch {
    /* handled by persist */
  }
}

async function editEntry(type, id) {
  const isJudge = type === "judge";
  const item = isJudge ? state.judges.find((j) => j.id === id) : state.contestants.find((c) => c.id === id);
  if (!item) return;

  const values = await openDialog({
    title: isJudge ? "Edit judge" : "Edit contestant",
    fields: isJudge
      ? [{ key: "name", label: "Judge name", value: item.name, required: true, maxlength: 60 }]
      : [
          { key: "name", label: "Contestant name", value: item.name, required: true, maxlength: 60 },
          { key: "song", label: "Song / piece (optional)", value: item.song || "", maxlength: 80 },
        ],
    confirmLabel: "Save changes",
  });
  if (!values) return;

  const duplicate = (isJudge ? state.judges : state.contestants).some(
    (entry) => entry.id !== id && entry.name.toLowerCase() === values.name.toLowerCase()
  );
  if (duplicate) {
    toast("Another entry already uses that name.", "warn");
    return;
  }

  const updated = isJudge
    ? { ...item, name: values.name }
    : { ...item, name: values.name, song: values.song || "" };

  try {
    await persist(() => DB.put(isJudge ? "judges" : "contestants", updated));
    if (isJudge) state.judges = state.judges.map((judge) => (judge.id === id ? updated : judge));
    else state.contestants = state.contestants.map((contestant) => (contestant.id === id ? updated : contestant));

    renderSetup();
    toast("Changes saved.");
  } catch {
    /* handled by persist */
  }
}

async function handleCriteriaSubmit(event) {
  event.preventDefault();

  const next = state.criteria.map((criterion) => {
    const labelInput = $(`[data-criteria-label="${criterion.id}"]`);
    const maxInput = $(`[data-criteria-max="${criterion.id}"]`);
    const label = labelInput?.value.trim();
    const max = Number(maxInput?.value);

    if (!label) {
      labelInput?.classList.add("is-invalid");
      labelInput?.focus();
    }
    if (!Number.isFinite(max) || max < 1 || max > 999) {
      maxInput?.classList.add("is-invalid");
      maxInput?.focus();
    }

    return {
      id: criterion.id,
      label: label || criterion.label,
      max: Number.isFinite(max) && max >= 1 ? Math.min(999, Math.round(max)) : criterion.max,
    };
  });

  if (next.some((criterion) => !criterion.label.trim())) {
    toast("Every criterion needs a label.", "warn");
    return;
  }

  try {
    await createSnapshot("Before changing criteria", { auto: true });
  } catch {
    return;
  }

  const adjusted = [];
  Object.values(state.scores).forEach((score) => {
    let changed = false;
    next.forEach((criterion) => {
      if (score[criterion.id] !== null && score[criterion.id] !== undefined && Number(score[criterion.id]) > criterion.max) {
        score[criterion.id] = criterion.max;
        changed = true;
      }
    });
    if (changed) adjusted.push(score);
  });

  try {
    await persist(async () => {
      await DB.put("settings", { key: "criteria", value: next });
      await Promise.all(adjusted.map((score) => DB.put("scores", score)));
    });

    state.criteria = next;
    renderCriteriaForm();
    renderSetup();
    toast(adjusted.length ? "Criteria saved. Some scores were trimmed to the new limits." : "Criteria saved.");
  } catch {
    /* handled by persist */
  }
}

async function handleResetCriteria() {
  const confirmed = await confirmDialog({
    title: "Restore default criteria?",
    message: `This resets the labels and maximums (${DEFAULT_CRITERIA.map((c) => c.max).join(" + ")} = ${DEFAULT_CRITERIA.reduce(
      (sum, c) => sum + c.max,
      0
    )} points). Scores above a new maximum will be trimmed.`,
    confirmLabel: "Restore defaults",
    danger: true,
  });
  if (!confirmed) return;

  const next = DEFAULT_CRITERIA.map((criterion) => ({ ...criterion }));

  try {
    await createSnapshot("Before restoring default criteria", { auto: true });
  } catch {
    return;
  }

  const adjusted = [];
  Object.values(state.scores).forEach((score) => {
    let changed = false;
    next.forEach((criterion) => {
      if (score[criterion.id] !== null && score[criterion.id] !== undefined && Number(score[criterion.id]) > criterion.max) {
        score[criterion.id] = criterion.max;
        changed = true;
      }
    });
    if (changed) adjusted.push(score);
  });

  try {
    await persist(async () => {
      await DB.put("settings", { key: "criteria", value: next });
      await Promise.all(adjusted.map((score) => DB.put("scores", score)));
    });
    state.criteria = next;
    renderCriteriaForm();
    renderSetup();
    toast("Default criteria restored.");
  } catch {
    /* handled by persist */
  }
}

async function handleResetAll() {
  const confirmed = await confirmDialog({
    title: "Reset all data?",
    message:
      "This deletes every judge, contestant, and score from this device. An automatic save point will be created first, so you can restore it from the Data & backup card.",
    confirmLabel: "Reset everything",
    danger: true,
  });
  if (!confirmed) return;

  try {
    await createSnapshot("Before reset all", { auto: true });
    await persist(() => DB.clearCompetition());
    state.judges = [];
    state.contestants = [];
    state.scores = {};
    state.activeJudge = null;
    state.filters = { query: "", status: "all" };
    saveSetting("activeJudge", null);
    renderSetup();
    toast("All competition data cleared.");
  } catch {
    /* handled by persist */
  }
}

/* ---------------- Backup ---------------- */

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function exportBackup() {
  const payload = {
    app: "fiesta-tabulator",
    kind: "backup",
    version: 2,
    exportedAt: new Date().toISOString(),
    criteria: state.criteria,
    activeJudge: state.activeJudge,
    judges: state.judges,
    contestants: state.contestants,
    scores: Object.values(state.scores),
  };

  downloadBlob(
    new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }),
    `fiesta-tabulator-backup-${dateStamp()}.json`
  );
  toast("Backup downloaded.");
}

function validateBackup(data) {
  const fail = () => {
    throw new Error("That file doesn't look like a Fiesta Tabulator backup.");
  };

  if (!data || typeof data !== "object") fail();
  if (!Array.isArray(data.judges) || !Array.isArray(data.contestants) || !Array.isArray(data.scores)) fail();

  const seenJudges = new Set();
  const judges = data.judges.map((judge) => {
    if (!judge || typeof judge !== "object") fail();
    const id = Number(judge.id);
    const name = String(judge.name ?? "").trim().slice(0, 60);
    if (!Number.isFinite(id) || !name || seenJudges.has(id)) fail();
    seenJudges.add(id);
    return { id, name };
  });

  const seenContestants = new Set();
  const contestants = data.contestants.map((contestant) => {
    if (!contestant || typeof contestant !== "object") fail();
    const id = Number(contestant.id);
    const name = String(contestant.name ?? "").trim().slice(0, 60);
    if (!Number.isFinite(id) || !name || seenContestants.has(id)) fail();
    seenContestants.add(id);
    return { id, name, song: String(contestant.song ?? "").trim().slice(0, 80) };
  });

  const criteria = normalizeCriteria(data.criteria);
  const scores = [];

  data.scores.forEach((score) => {
    if (!score || typeof score !== "object") return;
    const judgeId = Number(score.judgeId);
    const contestantId = Number(score.contestantId);
    if (!seenJudges.has(judgeId) || !seenContestants.has(contestantId)) return;

    const clean = { key: scoreKey(judgeId, contestantId), judgeId, contestantId };
    criteria.forEach((criterion) => {
      const value = score[criterion.id];
      clean[criterion.id] =
        value === null || value === undefined || value === "" ? null : Math.max(0, Math.min(criterion.max, Math.round(Number(value))));
      if (!Number.isFinite(clean[criterion.id])) clean[criterion.id] = null;
    });
    scores.push(clean);
  });

  return { judges, contestants, scores, criteria };
}

async function handleImportFile(event) {
  const input = event.target;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;

  try {
    const text = await file.text();
    const backup = validateBackup(JSON.parse(text));

    const confirmed = await confirmDialog({
      title: "Import this backup?",
      message: `${pluralize(backup.judges.length, "judge")} and ${pluralize(
        backup.contestants.length,
        "contestant"
      )} and all scores will replace everything currently on this device. An automatic save point will be created first.`,
      confirmLabel: "Import & replace",
      danger: true,
    });
    if (!confirmed) return;

    const currentView = state.activeView;

    await createSnapshot("Before importing backup", { auto: true });
    await persist(async () => {
      await DB.replaceAll(backup);
      await DB.put("settings", { key: "criteria", value: backup.criteria });
      await DB.put("settings", { key: "activeJudge", value: backup.judges[0]?.id ?? null });
    });

    await loadState();
    state.activeView = currentView;
    state.filters = { query: "", status: "all" };
    saveSetting("activeJudge", state.activeJudge);

    renderCriteriaForm();
    renderSetup();
    showView(currentView, { persistView: false });
    toast(`Backup imported — ${pluralize(backup.judges.length, "judge")}, ${pluralize(backup.contestants.length, "contestant")}.`);
  } catch (error) {
    console.error("Import failed:", error);
    toast(error?.message || "Could not import that file.", "error");
  }
}

/* ---------------- Save points ---------------- */

function currentSnapshotData() {
  return cloneData({
    judges: state.judges,
    contestants: state.contestants,
    scores: Object.values(state.scores),
    criteria: state.criteria,
    activeJudge: state.activeJudge,
  });
}

function formatSnapshotDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown date";
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function snapshotActiveJudgeId(snapshot) {
  const saved = Number(snapshot.activeJudge);
  return (snapshot.judges || []).some((judge) => judge.id === saved) ? saved : snapshot.judges?.[0]?.id ?? null;
}

function applySnapshotToState(snapshot) {
  state.judges = cloneData(snapshot.judges || []);
  state.contestants = cloneData(snapshot.contestants || []);
  state.scores = {};
  (snapshot.scores || []).forEach((score) => {
    if (score?.key) state.scores[score.key] = cloneData(score);
  });
  state.criteria = normalizeCriteria(snapshot.criteria);
  state.activeJudge = snapshotActiveJudgeId(snapshot);
  state.filters = { query: "", status: "all" };
}

async function pruneSnapshots() {
  if (state.snapshots.length <= MAX_SNAPSHOTS) return;
  const extras = state.snapshots.slice(MAX_SNAPSHOTS);
  await Promise.all(extras.map((snapshot) => DB.remove("snapshots", snapshot.id)));
  state.snapshots = state.snapshots.slice(0, MAX_SNAPSHOTS);
}

async function createSnapshot(label, { auto = false } = {}) {
  const record = {
    ...currentSnapshotData(),
    label: String(label || "").trim().slice(0, 60) || `Save point ${formatSnapshotDate(new Date().toISOString())}`,
    createdAt: new Date().toISOString(),
    auto,
  };
  const id = await persist(() => DB.put("snapshots", record));
  record.id = id;
  state.snapshots.unshift(record);
  await pruneSnapshots();
  renderSnapshots();
  return record;
}

function renderSnapshots() {
  const panel = $("#snapshots-panel");
  if (!panel) return;

  const list = state.snapshots.length
    ? `<ul class="snapshot-list">${state.snapshots
        .map(
          (snapshot) => `<li class="snapshot-item">
            <div class="snapshot-main">
              <strong>${esc(snapshot.label)}</strong>
              <small>${esc(formatSnapshotDate(snapshot.createdAt))} · ${pluralize(
                snapshot.judges.length,
                "judge"
              )}, ${pluralize(snapshot.contestants.length, "contestant")} · ${pluralize(
                snapshot.scores.length,
                "score sheet"
              )}${snapshot.auto ? " · automatic" : ""}</small>
            </div>
            <div class="snapshot-actions">
              <button type="button" class="btn btn-soft btn-sm" data-snapshot-action="restore" data-snapshot-id="${snapshot.id}">Restore</button>
              <button type="button" class="icon-btn danger" data-snapshot-action="delete" data-snapshot-id="${snapshot.id}"
                aria-label="Delete save point ${esc(snapshot.label)}">
                <svg class="icon" aria-hidden="true"><use href="#icon-trash" /></svg>
              </button>
            </div>
          </li>`
        )
        .join("")}</ul>`
    : `<p class="snapshot-empty">No save points yet. Save one before finals or a big cleanup.</p>`;

  panel.innerHTML = `
    <div class="snapshot-head">
      <div>
        <h4>Save points</h4>
        <p>Rewind judges, contestants, criteria, and scores to an earlier moment.</p>
      </div>
      <button type="button" class="btn btn-soft btn-sm" data-snapshot-action="save">
        <svg class="icon" aria-hidden="true"><use href="#icon-shield" /></svg>Save a point
      </button>
    </div>
    ${list}`;
}

async function handleSavePointClick() {
  const values = await openDialog({
    title: "Save a point",
    message: "Stores the current lineup, criteria, and every score on this device.",
    fields: [{ label: "Name (optional)", key: "label", placeholder: "e.g. Before finals", maxlength: 60 }],
    confirmLabel: "Save point",
  });
  if (!values) return;

  try {
    await createSnapshot(values.label);
    toast("Save point created.");
  } catch {
    /* handled by persist */
  }
}

async function deleteSnapshot(id) {
  const snapshot = state.snapshots.find((item) => item.id === id);
  if (!snapshot) return;

  const confirmed = await confirmDialog({
    title: "Delete this save point?",
    message: `"${snapshot.label}" will be removed. Your current data is not affected.`,
    confirmLabel: "Delete save point",
    danger: true,
  });
  if (!confirmed) return;

  try {
    await persist(() => DB.remove("snapshots", id));
    state.snapshots = state.snapshots.filter((item) => item.id !== id);
    renderSnapshots();
    toast("Save point deleted.");
  } catch {
    /* handled by persist */
  }
}

async function restoreSnapshot(id) {
  const snapshot = state.snapshots.find((item) => item.id === id);
  if (!snapshot) return;

  const confirmed = await confirmDialog({
    title: `Restore "${snapshot.label}"?`,
    message:
      "Current judges, contestants, criteria, and scores will be replaced. A save point of the current state is created first, so the restore can be undone.",
    confirmLabel: "Restore save point",
    danger: true,
  });
  if (!confirmed) return;

  try {
    await createSnapshot(`Before restoring ${snapshot.label}`, { auto: true });
    await persist(async () => {
      await DB.replaceAll({
        judges: snapshot.judges,
        contestants: snapshot.contestants,
        scores: snapshot.scores,
      });
      await DB.put("settings", { key: "criteria", value: snapshot.criteria });
      await DB.put("settings", { key: "activeJudge", value: snapshotActiveJudgeId(snapshot) });
    });

    applySnapshotToState(snapshot);
    renderCriteriaForm();
    renderSetup();
    showView(state.activeView, { persistView: false, scroll: false });
    toast("Save point restored.");
  } catch {
    /* handled by persist */
  }
}

function handleSnapshotsClick(event) {
  const button = event.target.closest?.("[data-snapshot-action]");
  if (!button) return;

  const action = button.dataset.snapshotAction;
  if (action === "save") {
    handleSavePointClick();
    return;
  }

  const id = Number(button.dataset.snapshotId);
  if (action === "restore") restoreSnapshot(id);
  if (action === "delete") deleteSnapshot(id);
}

/* ---------------- Scoring ---------------- */

function renderScoring() {
  const box = $("#scoring");

  if (!state.judges.length || !state.contestants.length) {
    box.innerHTML = `
      <div class="page-head">
        <div class="page-head-text">
          <p class="eyebrow">Live scoring</p>
          <h2 id="scoring-title">Score the performances</h2>
          <p class="page-sub">Pick a judge, then enter points for each contestant. Every change saves automatically.</p>
        </div>
      </div>
      <div class="empty-state card">
        <span class="empty-icon"><svg class="icon" aria-hidden="true"><use href="#icon-star" /></svg></span>
        <h3>Scoring isn't ready yet</h3>
        <p>${!state.judges.length && !state.contestants.length
          ? "Add at least one judge and one contestant to begin."
          : !state.judges.length
            ? "Add at least one judge to begin scoring."
            : "Add at least one contestant to begin scoring."}</p>
        <button type="button" class="btn btn-primary" data-goto="setup">
          <svg class="icon" aria-hidden="true"><use href="#icon-setup" /></svg>Go to setup
        </button>
      </div>`;
    return;
  }

  const judge = getActiveJudge();
  const done = countCompletedForJudge(judge.id);
  const total = state.contestants.length;
  const percent = total ? Math.round((done / total) * 100) : 0;

  const chips = state.judges
    .map((item) => {
      const itemDone = countCompletedForJudge(item.id);
      const allDone = total > 0 && itemDone === total;
      return `<button type="button" class="judge-chip${item.id === judge.id ? " is-active" : ""}${
        allDone ? " is-complete" : ""
      }" data-judge-id="${item.id}" aria-pressed="${item.id === judge.id}">
        <span class="chip-avatar">${esc(initials(item.name))}</span>
        <span class="chip-name">${esc(item.name)}</span>
        <span class="chip-check" aria-hidden="true"><svg class="icon"><use href="#icon-check" /></svg></span>
      </button>`;
    })
    .join("");

  box.innerHTML = `
    <div class="page-head">
      <div class="page-head-text">
        <p class="eyebrow">Live scoring</p>
        <h2 id="scoring-title">Score the performances</h2>
        <p class="page-sub">Pick a judge, then enter points for each contestant. Every change saves automatically. A score of 0 is valid — use × or Clear to remove a score.</p>
      </div>
    </div>

    <div class="card judge-panel">
      <div class="judge-panel-main">
        <span class="field-label">Scoring as</span>
        <div class="chip-row" id="judge-chips">${chips}</div>
        <div class="judge-tools">
          <button type="button" class="btn btn-ghost btn-sm" data-clear-judge="${judge.id}">
            <svg class="icon" aria-hidden="true"><use href="#icon-trash" /></svg>Clear this judge's scores
          </button>
        </div>
      </div>
      <div class="judge-progress">
        <div class="ring" id="judge-ring" style="--p:${percent}" role="img" aria-label="${done} of ${total} contestants scored">
          <span>${done}/${total}</span>
        </div>
        <div class="judge-progress-text">
          <strong id="judge-percent">${percent}%</strong>
          <small>contestants scored</small>
        </div>
      </div>
    </div>

    <div class="toolbar">
      <label class="search-box">
        <svg class="icon" aria-hidden="true"><use href="#icon-search" /></svg>
        <span class="sr-only">Search contestants</span>
        <input id="score-search" type="search" placeholder="Search contestant or song" autocomplete="off" value="${esc(state.filters.query)}" />
      </label>
      <div class="segmented" id="score-filter" role="group" aria-label="Filter contestants">
        <button type="button" data-status="all" class="${state.filters.status === "all" ? "is-active" : ""}">All</button>
        <button type="button" data-status="todo" class="${state.filters.status === "todo" ? "is-active" : ""}">Unscored</button>
        <button type="button" data-status="done" class="${state.filters.status === "done" ? "is-active" : ""}">Complete</button>
      </div>
    </div>

    <div id="score-grid" class="score-grid"></div>`;

  renderScoreGrid();
}

function renderScoreGrid() {
  const grid = $("#score-grid");
  if (!grid) return;

  const judge = getActiveJudge();
  if (!judge) return;

  const query = state.filters.query.trim().toLowerCase();
  const status = state.filters.status;
  const total = state.contestants.length;
  let visible = 0;

  const cards = state.contestants
    .map((contestant, index) => ({ contestant, index }))
    .filter(({ contestant }) => {
      const score = getScore(judge.id, contestant.id);
      const complete = isComplete(score);
      if (status === "todo" && complete) return false;
      if (status === "done" && !complete) return false;
      if (!query) return true;
      return `${contestant.name} ${contestant.song || ""}`.toLowerCase().includes(query);
    })
    .map(({ contestant, index }) => {
      visible += 1;
      const score = getScore(judge.id, contestant.id) || {};
      const complete = isComplete(score);
      const hasAny = state.criteria.some((criterion) => score[criterion.id] !== null && score[criterion.id] !== undefined && score[criterion.id] !== "");
      const totalPoints = totalFor(score);

      const criteria = state.criteria
        .map((criterion) => {
          const raw = score[criterion.id];
          const value = raw === null || raw === undefined ? "" : raw;
          const meter = value === "" ? 0 : Math.max(0, Math.min(100, Math.round((Number(value) / criterion.max) * 100)));
          const atMax = value !== "" && Number(value) >= criterion.max;
          return `<div class="criterion${atMax ? " at-max" : ""}" data-criterion-row="${criterion.id}">
            <div class="criterion-info">
              <div class="criterion-label">
                <span>${esc(criterion.label)}</span>
                <small>max ${criterion.max}</small>
              </div>
              <div class="meter" aria-hidden="true"><span style="width: ${meter}%"></span></div>
            </div>
            <div class="stepper">
              <button type="button" class="step" data-step="-1" data-contestant="${contestant.id}" data-criterion="${criterion.id}"
                aria-label="Decrease ${esc(criterion.label)} for ${esc(contestant.name)}">−</button>
              <input type="number" inputmode="numeric" min="0" max="${criterion.max}" step="1"
                data-score-input data-contestant="${contestant.id}" data-criterion="${criterion.id}"
                value="${value}" placeholder="–" aria-label="${esc(criterion.label)} for ${esc(contestant.name)}" />
              <button type="button" class="step" data-step="1" data-contestant="${contestant.id}" data-criterion="${criterion.id}"
                aria-label="Increase ${esc(criterion.label)} for ${esc(contestant.name)}">+</button>
              <button type="button" class="step step-clear" data-clear-score data-contestant="${contestant.id}" data-criterion="${criterion.id}"
                aria-label="Clear ${esc(criterion.label)} for ${esc(contestant.name)}">×</button>
            </div>
          </div>`;
        })
        .join("");

      const statusChip = complete
        ? `<span class="status-chip done"><svg class="icon" aria-hidden="true"><use href="#icon-check" /></svg>Complete</span>`
        : hasAny
          ? `<span class="status-chip partial">In progress</span>`
          : `<span class="status-chip todo">Not scored</span>`;

      return `<article class="score-card${complete ? " is-complete" : ""}${hasAny ? " is-started" : ""}" data-contestant="${contestant.id}">
        <header class="score-card-head">
          <span class="number-badge">${index + 1}</span>
          <div class="score-card-title">
            <h3>${esc(contestant.name)}</h3>
            <p>${contestant.song ? esc(contestant.song) : "No song specified"}</p>
          </div>
          <div class="score-total" title="${totalPoints} of ${maxTotal()} points">
            <strong data-total>${totalPoints}</strong><span>/ ${maxTotal()}</span>
          </div>
        </header>
        <div class="criteria">${criteria}</div>
        <footer class="score-card-foot">
          <span class="save-note">${hasAny ? "Saved automatically" : "Tap a score to begin"}</span>
          <div class="card-foot-actions">
            <button type="button" class="clear-link" data-clear-contestant="${contestant.id}"
              aria-label="Clear all scores for ${esc(contestant.name)} from this judge">Clear</button>
            ${statusChip}
          </div>
        </footer>
      </article>`;
    })
    .join("");

  grid.innerHTML = visible
    ? cards
    : `<div class="empty-state card">
        <span class="empty-icon"><svg class="icon" aria-hidden="true"><use href="#icon-search" /></svg></span>
        <h3>No contestants match</h3>
        <p>Try another search, or show every contestant again.</p>
        <button type="button" class="btn btn-soft" data-clear-filter>Clear filters</button>
      </div>`;

  updateScoringProgress();
}

function updateScoringProgress() {
  const judge = getActiveJudge();
  if (!judge) return;

  const total = state.contestants.length;
  const done = countCompletedForJudge(judge.id);
  const percent = total ? Math.round((done / total) * 100) : 0;

  const ring = $("#judge-ring");
  if (ring) {
    ring.style.setProperty("--p", percent);
    const label = ring.querySelector("span");
    if (label) label.textContent = `${done}/${total}`;
    ring.setAttribute("aria-label", `${done} of ${total} contestants scored`);
  }

  const percentEl = $("#judge-percent");
  if (percentEl) percentEl.textContent = `${percent}%`;

  $$(".judge-chip").forEach((chip) => {
    chip.classList.toggle("is-complete", total > 0 && countCompletedForJudge(Number(chip.dataset.judgeId)) === total);
  });
}

function updateScoreCard(contestantId) {
  const judge = getActiveJudge();
  if (!judge) return;

  const card = $(`.score-card[data-contestant="${contestantId}"]`);
  if (!card) return;

  const score = getScore(judge.id, contestantId) || {};
  const complete = isComplete(score);
  const hasAny = state.criteria.some((criterion) => score[criterion.id] !== null && score[criterion.id] !== undefined && score[criterion.id] !== "");

  card.classList.toggle("is-complete", complete);
  card.classList.toggle("is-started", hasAny);

  const totalEl = $("[data-total]", card);
  if (totalEl) totalEl.textContent = totalFor(score);
  const totalWrap = $(".score-total", card);
  if (totalWrap) totalWrap.title = `${totalFor(score)} of ${maxTotal()} points`;

  state.criteria.forEach((criterion) => {
    const row = $(`[data-criterion-row="${criterion.id}"]`, card);
    if (!row) return;
    const raw = score[criterion.id];
    const value = raw === null || raw === undefined ? "" : raw;
    const percent = value === "" ? 0 : Math.max(0, Math.min(100, Math.round((Number(value) / criterion.max) * 100)));
    const meter = $(".meter span", row);
    if (meter) meter.style.width = `${percent}%`;
    row.classList.toggle("at-max", value !== "" && Number(value) >= criterion.max);
  });

  const saveNote = $(".save-note", card);
  if (saveNote) saveNote.textContent = hasAny ? "Saved automatically" : "Tap a score to begin";

  const chip = $(".status-chip", card);
  if (chip) {
    chip.className = `status-chip ${complete ? "done" : hasAny ? "partial" : "todo"}`;
    chip.innerHTML = complete
      ? `<svg class="icon" aria-hidden="true"><use href="#icon-check" /></svg>Complete`
      : hasAny
        ? "In progress"
        : "Not scored";
  }
}

function applyScoreValue(input, rawValue) {
  const judge = getActiveJudge();
  if (!judge) return;

  const contestantId = Number(input.dataset.contestant);
  const criterion = state.criteria.find((item) => item.id === input.dataset.criterion);
  if (!criterion) return;

  let value = null;
  const trimmed = String(rawValue).trim();
  if (trimmed !== "") {
    const number = Number(trimmed);
    if (!Number.isFinite(number)) return; // let the browser show its own invalid state
    value = Math.max(0, Math.min(criterion.max, Math.round(number)));
  }

  if (value !== null && input.value !== String(value)) input.value = String(value);
  if (value === null && input.value !== "") input.value = "";

  const key = scoreKey(judge.id, contestantId);
  const score = state.scores[key] || { key, judgeId: judge.id, contestantId };
  state.criteria.forEach((item) => {
    if (score[item.id] === undefined) score[item.id] = null;
  });
  score[criterion.id] = value;
  state.scores[key] = score;

  updateScoreCard(contestantId);
  updateScoringProgress();

  persist(() => DB.put("scores", score)).catch(() => {});
}

async function removeScoreRecord(judgeId, contestantId) {
  const key = scoreKey(judgeId, contestantId);
  if (!state.scores[key]) return false;
  await DB.remove("scores", key);
  delete state.scores[key];
  return true;
}

async function clearContestantScore(contestantId) {
  const judge = getActiveJudge();
  const contestant = state.contestants.find((item) => item.id === contestantId);
  if (!judge || !contestant || !getScore(judge.id, contestantId)) return;

  const confirmed = await confirmDialog({
    title: `Clear ${contestant.name}'s score?`,
    message: `Every criterion entered by ${judge.name} for this contestant will be removed. Judges and contestants stay on the list. An automatic save point will be created first.`,
    confirmLabel: "Clear score",
    danger: true,
  });
  if (!confirmed) return;

  try {
    await createSnapshot(`Before clearing ${contestant.name}`, { auto: true });
    await persist(() => removeScoreRecord(judge.id, contestantId));
    updateScoreCard(contestantId);
    updateScoringProgress();
    toast(`Score cleared for ${contestant.name}.`);
  } catch {
    /* handled by persist */
  }
}

async function clearJudgeScores(judgeId) {
  const judge = state.judges.find((item) => item.id === judgeId);
  if (!judge) return;

  const keys = Object.values(state.scores)
    .filter((score) => score.judgeId === judgeId)
    .map((score) => score.key);
  if (!keys.length) {
    toast(`${judge.name} has no scores to clear.`, "info");
    return;
  }

  const confirmed = await confirmDialog({
    title: `Clear ${judge.name}'s scores?`,
    message: `${pluralize(keys.length, "score sheet")} will be removed. Contestants, other judges, and criteria are not affected. An automatic save point will be created first.`,
    confirmLabel: "Clear scores",
    danger: true,
  });
  if (!confirmed) return;

  try {
    await createSnapshot(`Before clearing ${judge.name}'s scores`, { auto: true });
    await persist(() => Promise.all(keys.map((key) => DB.remove("scores", key))));
    keys.forEach((key) => delete state.scores[key]);
    renderScoring();
    toast(`Cleared ${pluralize(keys.length, "score sheet")} for ${judge.name}.`);
  } catch {
    /* handled by persist */
  }
}

async function clearAllScores() {
  const count = Object.keys(state.scores).length;
  if (!count) {
    toast("There are no scores to clear.", "info");
    return;
  }

  const confirmed = await confirmDialog({
    title: "Clear all scores?",
    message: `All ${pluralize(count, "score sheet")} will be removed. Judges, contestants, and criteria stay exactly as they are. An automatic save point will be created first.`,
    confirmLabel: "Clear all scores",
    danger: true,
  });
  if (!confirmed) return;

  try {
    await createSnapshot("Before clearing all scores", { auto: true });
    await persist(() => DB.clear("scores"));
    state.scores = {};
    renderSetup();
    toast("All scores cleared. Lineup kept.");
  } catch {
    /* handled by persist */
  }
}

function handleScoringClick(event) {
  const chip = event.target.closest?.("[data-judge-id]");
  if (chip) {
    const id = Number(chip.dataset.judgeId);
    if (id === state.activeJudge) return;
    state.activeJudge = id;
    saveSetting("activeJudge", id);
    renderScoring();
    return;
  }

  const clearScore = event.target.closest?.("[data-clear-score]");
  if (clearScore) {
    const input = clearScore.closest(".stepper")?.querySelector("input[data-score-input]");
    if (input) applyScoreValue(input, "");
    return;
  }

  const clearContestant = event.target.closest?.("[data-clear-contestant]");
  if (clearContestant) {
    clearContestantScore(Number(clearContestant.dataset.clearContestant));
    return;
  }

  const clearJudge = event.target.closest?.("[data-clear-judge]");
  if (clearJudge) {
    clearJudgeScores(Number(clearJudge.dataset.clearJudge));
    return;
  }

  const step = event.target.closest?.("[data-step]");
  if (step) {
    const input = step.closest(".stepper")?.querySelector("input[data-score-input]");
    const criterion = state.criteria.find((item) => item.id === step.dataset.criterion);
    if (!input || !criterion) return;

    const current = input.value === "" ? 0 : Number(input.value);
    const next = Math.max(0, Math.min(criterion.max, (Number.isFinite(current) ? current : 0) + Number(step.dataset.step)));
    input.value = String(next);
    applyScoreValue(input, String(next));
    return;
  }

  const filterButton = event.target.closest?.("[data-status]");
  if (filterButton) {
    state.filters.status = filterButton.dataset.status;
    $$("#score-filter [data-status]").forEach((button) => button.classList.toggle("is-active", button === filterButton));
    renderScoreGrid();
    return;
  }

  if (event.target.closest?.("[data-clear-filter]")) {
    state.filters = { query: "", status: "all" };
    const search = $("#score-search");
    if (search) search.value = "";
    $$("#score-filter [data-status]").forEach((button) => button.classList.toggle("is-active", button.dataset.status === "all"));
    renderScoreGrid();
  }
}

function handleScoringInput(event) {
  const target = event.target;

  if (target.id === "score-search") {
    state.filters.query = target.value;
    renderScoreGrid();
    return;
  }

  if (target.matches?.("input[data-score-input]")) {
    applyScoreValue(target, target.value);
  }
}

function handleScoringKeydown(event) {
  if (event.key === "Enter" && event.target.matches?.("input[data-score-input]")) {
    event.preventDefault();
    event.target.blur();
  }
}

/* ---------------- Printable score sheets ---------------- */

const BLANK_SHEET_ROWS = 10;

function sheetRows(blank) {
  if (blank) return Array.from({ length: BLANK_SHEET_ROWS }, () => ({ name: "", song: "" }));
  return state.contestants.map((contestant) => ({ name: contestant.name, song: contestant.song || "" }));
}

function sheetMarkup({ page = 1, pages = 1, blank = false } = {}) {
  const rows = sheetRows(blank);

  const criteriaCols = state.criteria.map(() => `<col style="width: 11.25%" />`).join("");
  const criteriaHeads = state.criteria
    .map(
      (criterion) => `<th class="sheet-criteria">
        <span>${esc(criterion.label)}</span>
        <small>max ${criterion.max}</small>
      </th>`
    )
    .join("");
  const bodyRows = rows
    .map(
      (row, index) => `<tr>
        <td class="sheet-num">${index + 1}</td>
        <td class="sheet-name">${esc(row.name)}</td>
        <td class="sheet-song">${esc(row.song)}</td>
        ${state.criteria.map(() => `<td class="sheet-score"></td>`).join("")}
        <td class="sheet-score sheet-total-cell"></td>
      </tr>`
    )
    .join("");

  return `<article class="sheet-page">
    <header class="sheet-head">
      <p class="sheet-eyebrow">Fiesta sa Ani · Singing Competition</p>
      <h2>Judge's Score Sheet</h2>
      <div class="sheet-meta">
        <span class="sheet-field">Judge <i class="blank-line"></i></span>
        <span class="sheet-field">Date <i class="blank-line"></i></span>
        <span class="sheet-page-no">Sheet ${page} of ${pages}</span>
      </div>
    </header>

    <p class="sheet-instructions">Write whole numbers only. Do not exceed the maximum points shown for each criterion. Add every criterion, write the total, then sign below.</p>

    <table class="sheet-table">
      <colgroup>
        <col style="width: 5%" />
        <col style="width: 21%" />
        <col style="width: 21%" />
        ${criteriaCols}
        <col style="width: 8%" />
      </colgroup>
      <thead>
        <tr>
          <th class="sheet-num">#</th>
          <th class="sheet-name">Contestant</th>
          <th class="sheet-song">Song</th>
          ${criteriaHeads}
          <th class="sheet-criteria sheet-total-cell"><span>Total</span><small>max ${maxTotal()}</small></th>
        </tr>
      </thead>
      <tbody>${bodyRows}</tbody>
    </table>

    <footer class="sheet-foot">
      <div class="sheet-sign">
        <span>Judge's signature</span>
        <i class="blank-line"></i>
      </div>
    </footer>
  </article>`;
}

function renderSheets() {
  const box = $("#sheets");
  const ready = state.judges.length > 0 && state.contestants.length > 0;
  const pages = Math.max(1, state.judges.length);
  const preview = ready
    ? Array.from({ length: pages }, (_, index) => sheetMarkup({ page: index + 1, pages })).join("")
    : sheetMarkup({ page: 1, pages: 1, blank: true });

  const chips = ready
    ? `<div class="summary-row no-print">
        <span class="summary-chip"><svg class="icon" aria-hidden="true"><use href="#icon-users" /></svg>${pluralize(state.judges.length, "judge")}</span>
        <span class="summary-chip"><svg class="icon" aria-hidden="true"><use href="#icon-mic" /></svg>${pluralize(state.contestants.length, "contestant")}</span>
        <span class="summary-chip"><svg class="icon" aria-hidden="true"><use href="#icon-sheet" /></svg>${pluralize(state.criteria.length, "criterion", "criteria")}</span>
        <span class="summary-chip is-good"><svg class="icon" aria-hidden="true"><use href="#icon-check" /></svg>${pluralize(pages, "page")} · ${maxTotal()} pts total</span>
      </div>`
    : "";

  const empty = ready
    ? ""
    : `<div class="empty-state card no-print">
        <span class="empty-icon"><svg class="icon" aria-hidden="true"><use href="#icon-sheet" /></svg></span>
        <h3>The full sheet isn't ready yet</h3>
        <p>${!state.judges.length && !state.contestants.length
          ? "Add at least one judge and one contestant so the sheet can list every performance."
          : !state.judges.length
            ? "Add at least one judge — one printed page is generated per judge."
            : "Add at least one contestant so the sheet has performances to score."}</p>
        <button type="button" class="btn btn-primary" data-goto="setup">
          <svg class="icon" aria-hidden="true"><use href="#icon-setup" /></svg>Go to setup
        </button>
      </div>`;

  box.innerHTML = `
    <div class="page-head results-head">
      <div class="page-head-text">
        <p class="eyebrow">Paper backup</p>
        <h2 id="sheets-title">Printable score sheets</h2>
        <p class="page-sub">One clean page per judge, with the contestants and songs already listed. Print the booklet, hand each judge a page, and write the scores by hand.</p>
      </div>
      <div class="head-actions no-print">
        <button type="button" class="btn btn-soft" data-action="print-blank">
          <svg class="icon" aria-hidden="true"><use href="#icon-sheet" /></svg>Blank template
        </button>
        <button type="button" class="btn btn-primary" data-action="print-sheets" ${ready ? "" : "disabled"}>
          <svg class="icon" aria-hidden="true"><use href="#icon-print" /></svg>${ready ? `Print ${pluralize(pages, "sheet")}` : "Print sheets"}
        </button>
      </div>
    </div>

    ${chips}
    ${empty}

    <p class="sheet-swipe-hint no-print">Swipe sideways to preview the full page.</p>
    <div class="sheet-frame">
      <div class="sheet-stack">${preview}</div>
    </div>
    <p class="sheet-caption no-print">${
      ready
        ? `Preview of page 1 of ${pages}. Printing produces ${pluralize(pages, "page")} — one per judge, each with a blank judge name.`
        : `Preview of the blank template. It prints ${BLANK_SHEET_ROWS} empty numbered rows and still uses your current criteria.`
    }</p>`;
}

let sheetsPrintContainer = null;

function cleanupSheetPrint() {
  document.body.classList.remove("is-printing-sheets");
  sheetsPrintContainer?.remove();
  sheetsPrintContainer = null;
  window.removeEventListener("afterprint", cleanupSheetPrint);
}

function printSheets(blank = false) {
  cleanupSheetPrint();

  const useBlank = blank || !state.judges.length || !state.contestants.length;
  const pages = useBlank ? 1 : state.judges.length;
  const container = document.createElement("div");
  container.className = "print-only-sheets";
  container.innerHTML = Array.from({ length: pages }, (_, index) =>
    sheetMarkup({ page: index + 1, pages, blank: useBlank })
  ).join("");

  document.body.appendChild(container);
  document.body.classList.add("is-printing-sheets");
  sheetsPrintContainer = container;

  window.addEventListener("afterprint", cleanupSheetPrint, { once: true });
  window.setTimeout(() => {
    window.print();
    // Fallback for browsers that never fire afterprint.
    window.setTimeout(cleanupSheetPrint, 60000);
  }, 50);
}

/* ---------------- Results ---------------- */

function computeResults() {
  const criteria = state.criteria;

  const rows = state.contestants.map((contestant) => {
    const judgeScores = state.judges.map((judge) => getScore(judge.id, contestant.id));
    const completed = judgeScores.filter(isComplete);

    return {
      contestant,
      judgeTotals: judgeScores.map((score) => (isComplete(score) ? totalFor(score) : null)),
      perCriterion: criteria.map((criterion) => average(completed.map((score) => Number(score[criterion.id])))),
      count: completed.length,
      avg: average(completed.map((score) => totalFor(score))),
    };
  });

  rows.sort((a, b) => {
    if (a.avg === null && b.avg === null) return 0;
    if (a.avg === null) return 1;
    if (b.avg === null) return -1;
    if (Math.abs(b.avg - a.avg) > 1e-9) return b.avg - a.avg;

    for (let index = 0; index < criteria.length; index += 1) {
      const left = a.perCriterion[index] ?? -1;
      const right = b.perCriterion[index] ?? -1;
      if (Math.abs(right - left) > 1e-9) return right - left;
    }
    return 0;
  });

  rows.forEach((row, index) => {
    if (row.avg === null) {
      row.rank = null;
      return;
    }
    const previous = rows[index - 1];
    if (index === 0) {
      row.rank = 1;
      return;
    }

    const sameAverage = previous && previous.avg !== null && Math.abs(previous.avg - row.avg) < 1e-9;
    const sameCriteria =
      sameAverage &&
      state.criteria.every((criterion, criterionIndex) => {
        const left = previous.perCriterion[criterionIndex];
        const right = row.perCriterion[criterionIndex];
        return (left === null && right === null) || (left !== null && right !== null && Math.abs(left - right) < 1e-9);
      });

    row.rank = sameCriteria ? previous.rank : index + 1;
  });

  return rows;
}

function renderResults() {
  const box = $("#results");

  if (!state.judges.length || !state.contestants.length) {
    box.innerHTML = `
      <div class="page-head">
        <div class="page-head-text">
          <p class="eyebrow">Results</p>
          <h2 id="results-title">Rankings &amp; awards</h2>
          <p class="page-sub">The live ranking appears as soon as scores are entered.</p>
        </div>
      </div>
      <div class="empty-state card">
        <span class="empty-icon"><svg class="icon" aria-hidden="true"><use href="#icon-trophy" /></svg></span>
        <h3>Nothing to rank yet</h3>
        <p>Add judges and contestants, then enter scores to see the ranking.</p>
        <button type="button" class="btn btn-primary" data-goto="setup">
          <svg class="icon" aria-hidden="true"><use href="#icon-setup" /></svg>Go to setup
        </button>
      </div>`;
    return;
  }

  const rows = computeResults();
  const scoredRows = rows.filter((row) => row.avg !== null);
  const expected = state.judges.length * state.contestants.length;
  const entered = rows.reduce((sum, row) => sum + row.count, 0);
  const pending = Math.max(0, expected - entered);
  const max = maxTotal();

  const podiumRows = scoredRows.slice(0, 3);
  const podiumOrder =
    podiumRows.length === 3 ? [podiumRows[1], podiumRows[0], podiumRows[2]] : podiumRows.length === 2 ? [podiumRows[1], podiumRows[0]] : podiumRows;

  const podium = podiumOrder
    .map((row) => {
      const rank = row.rank;
      const title = TITLES[rank - 1] || `${rank}th Place`;
      return `<div class="podium-place place-${rank}">
        <div class="podium-person">
          ${rank === 1 ? `<span class="podium-star" aria-hidden="true"><svg class="icon"><use href="#icon-star" /></svg></span>` : ""}
          <span class="podium-avatar">${esc(initials(row.contestant.name))}</span>
          <h3>${esc(row.contestant.name)}</h3>
          <p>${row.contestant.song ? esc(row.contestant.song) : "&nbsp;"}</p>
          <div class="podium-average"><strong>${row.avg.toFixed(2)}</strong><span>avg</span></div>
        </div>
        <div class="podium-block">
          <span class="podium-rank">${rank}</span>
          <span class="podium-label">${esc(title)}</span>
        </div>
      </div>`;
    })
    .join("");

  const leaderCards = state.criteria
    .map((criterion, index) => {
      const candidates = rows.filter((row) => row.count > 0 && row.perCriterion[index] !== null);
      if (!candidates.length) return "";
      const leader = candidates.reduce((best, row) =>
        row.perCriterion[index] > best.perCriterion[index] ? row : best
      );
      return `<div class="leader-card">
        <span class="leader-label">${esc(criterion.label)}</span>
        <strong>${esc(leader.contestant.name)}</strong>
        <span class="leader-score">${leader.perCriterion[index].toFixed(2)} <small>/ ${criterion.max} avg</small></span>
      </div>`;
    })
    .join("");

  const judgeHeaders = state.judges
    .map((judge) => `<th class="num" title="${esc(judge.name)}">${esc(judge.name)}</th>`)
    .join("");

  const tableRows = rows
    .map((row) => {
      const title = row.rank && row.rank <= 3 ? TITLES[row.rank - 1] : "";
      const judgeCells = row.judgeTotals
        .map(
          (total, judgeIndex) =>
            `<td class="num judge-cell" data-label="${esc(state.judges[judgeIndex]?.name || "Judge")}">${total ?? "—"}</td>`
        )
        .join("");
      return `<tr class="${row.rank === 1 ? "is-winner" : ""}${row.avg === null ? " is-unscored" : ""}">
        <td class="rank-cell"><span class="rank-badge${row.rank && row.rank <= 3 ? " is-top" : ""}">${row.rank ?? "—"}</span></td>
        <td class="contestant-cell">
          <strong>${esc(row.contestant.name)}</strong>
          <small>${row.contestant.song ? esc(row.contestant.song) : "No song specified"}</small>
        </td>
        ${judgeCells}
        <td class="num average-cell">${row.avg === null ? "—" : row.avg.toFixed(2)}</td>
        <td class="award-cell">${title ? `<span class="award-pill">${esc(title)}</span>` : ""}</td>
      </tr>`;
    })
    .join("");

  box.innerHTML = `
    <div class="print-head">
      <h2>Fiesta sa Ani</h2>
      <p>Singing Competition · Official Results</p>
      <span>${esc(longDate())}</span>
    </div>

    <div class="page-head results-head">
      <div>
        <p class="eyebrow">Results</p>
        <h2 id="results-title">Rankings &amp; awards</h2>
        <p class="page-sub">Average of every completed judge score sheet. Ties go to the first criteria in order.</p>
      </div>
      <div class="head-actions no-print">
        <button type="button" class="btn btn-soft" data-action="print">
          <svg class="icon" aria-hidden="true"><use href="#icon-print" /></svg>Print
        </button>
        <button type="button" class="btn btn-primary" data-action="csv" ${scoredRows.length ? "" : "disabled"}>
          <svg class="icon" aria-hidden="true"><use href="#icon-download" /></svg>Export CSV
        </button>
      </div>
    </div>

    <div class="summary-row no-print">
      <span class="summary-chip"><svg class="icon" aria-hidden="true"><use href="#icon-users" /></svg>${pluralize(state.judges.length, "judge")}</span>
      <span class="summary-chip"><svg class="icon" aria-hidden="true"><use href="#icon-mic" /></svg>${pluralize(state.contestants.length, "contestant")}</span>
      <span class="summary-chip"><svg class="icon" aria-hidden="true"><use href="#icon-check" /></svg>${entered} / ${expected} sheets complete</span>
      ${
        pending > 0
          ? `<span class="summary-chip is-warn"><svg class="icon" aria-hidden="true"><use href="#icon-alert" /></svg>${pluralize(pending, "sheet")} pending</span>`
          : `<span class="summary-chip is-good"><svg class="icon" aria-hidden="true"><use href="#icon-check" /></svg>All sheets complete</span>`
      }
    </div>

    ${
      pending > 0
        ? `<div class="notice no-print">
            <svg class="icon" aria-hidden="true"><use href="#icon-alert" /></svg>
            <div>
              <strong>${pluralize(pending, "score sheet")} still missing or incomplete.</strong>
              <span>Results are final only when every judge has scored every contestant.</span>
            </div>
          </div>`
        : ""
    }

    ${scoredRows.length ? `<div class="podium-wrap">${podium}</div>` : ""}

    ${
      scoredRows.length
        ? ""
        : `<div class="empty-state card no-print">
            <span class="empty-icon"><svg class="icon" aria-hidden="true"><use href="#icon-star" /></svg></span>
            <h3>No completed score sheets yet</h3>
            <p>Start entering whole-number scores in Scoring. A contestant appears here once a judge finishes all criteria.</p>
            <button type="button" class="btn btn-primary" data-goto="scoring">
              <svg class="icon" aria-hidden="true"><use href="#icon-star" /></svg>Go to scoring
            </button>
          </div>`
    }

    <div class="card results-card">
      <div class="card-head">
        <div>
          <h3>Full ranking</h3>
          <p>Each column is one judge's total for that contestant.</p>
        </div>
        <span class="badge">Average out of ${max}</span>
      </div>
      <div class="table-frame">
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Rank</th>
                <th>Contestant</th>
                ${judgeHeaders}
                <th class="num">Average</th>
                <th>Award</th>
              </tr>
            </thead>
            <tbody>${tableRows}</tbody>
          </table>
        </div>
      </div>
      <p class="hint">Average = each judge's total added together, divided by the number of completed sheets. Ties are broken by the first criteria in order.<span class="scroll-hint">Swipe the table sideways to see every judge.</span></p>
    </div>

    ${
      leaderCards
        ? `<div class="leaders-section">
            <div class="section-label">
              <h3>Category leaders</h3>
              <p>Highest average per criterion, among completed sheets.</p>
            </div>
            <div class="leader-grid">${leaderCards}</div>
          </div>`
        : ""
    }`;

  const wrap = box.querySelector(".table-wrap");
  wrap?.addEventListener("scroll", syncTableFrame, { passive: true });
  requestAnimationFrame(syncTableFrame);
}

function syncTableFrame() {
  const frame = document.querySelector(".table-frame");
  const wrap = frame?.querySelector(".table-wrap");
  if (!frame || !wrap) return;
  const overflow = wrap.scrollWidth - wrap.clientWidth > 2;
  frame.classList.toggle("has-overflow", overflow);
  frame.classList.toggle("is-at-end", !overflow || wrap.scrollLeft + wrap.clientWidth >= wrap.scrollWidth - 2);
}

function exportCsv() {
  const rows = computeResults();
  if (!rows.some((row) => row.avg !== null)) {
    toast("Enter some scores first.", "warn");
    return;
  }

  const cell = (value) => {
    const text = String(value ?? "");
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };

  const header = ["Rank", "Contestant", "Song", ...state.judges.map((judge) => judge.name), "Average", "Award"];
  const lines = [
    header.map(cell).join(","),
    ...rows.map((row) =>
      [
        row.rank ?? "",
        row.contestant.name,
        row.contestant.song || "",
        ...row.judgeTotals.map((total) => total ?? ""),
        row.avg === null ? "" : row.avg.toFixed(2),
        row.rank && row.rank <= 3 ? TITLES[row.rank - 1] : "",
      ]
        .map(cell)
        .join(",")
    ),
  ];

  downloadBlob(
    new Blob([`\ufeff${lines.join("\r\n")}`], { type: "text/csv;charset=utf-8;" }),
    `fiesta-results-${dateStamp()}.csv`
  );
  toast("Results exported as CSV.");
}

/* ---------------- PWA & connectivity ---------------- */

function isIOS() {
  return (
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

function setupPWA() {
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    const registerServiceWorker = () => {
      navigator.serviceWorker
        .register("sw.js")
        .then((registration) => {
          registration.addEventListener("updatefound", () => {
            const worker = registration.installing;
            worker?.addEventListener("statechange", () => {
              if (worker.state === "installed" && navigator.serviceWorker.controller) {
                toast("A new version is ready. Refresh to update.", "info");
              }
            });
          });
        })
        .catch((error) => console.warn("Service worker registration failed:", error));
    };

    // init() waits for IndexedDB, so window "load" may already have fired.
    if (document.readyState === "complete") registerServiceWorker();
    else window.addEventListener("load", registerServiceWorker, { once: true });
  }

  const installButton = $("#install-btn");
  let deferredPrompt = null;

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event;
    installButton.hidden = false;
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    installButton.hidden = true;
    toast("Fiesta Tabulator installed.");
  });

  if (isIOS() && !window.navigator.standalone) installButton.hidden = false;

  installButton.addEventListener("click", async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      try {
        await deferredPrompt.userChoice;
      } catch {
        /* ignore */
      }
      deferredPrompt = null;
      installButton.hidden = true;
      return;
    }

    await openDialog({
      title: isIOS() ? "Add to Home Screen" : "Install this app",
      message: isIOS()
        ? "Open this page in Safari, tap the Share button, then choose “Add to Home Screen”. It will open full screen and work offline."
        : "Open the browser menu and choose “Install app” or “Add to Home screen”. It will open in its own window and work offline.",
      confirmLabel: "Got it",
      hideCancel: true,
    });
  });

  const updateOnlineStatus = () => {
    const banner = $("#offline-banner");
    if (banner) banner.hidden = navigator.onLine;
  };

  window.addEventListener("online", () => {
    updateOnlineStatus();
    toast("Back online.");
  });
  window.addEventListener("offline", updateOnlineStatus);
  updateOnlineStatus();

  if (navigator.storage?.persist) {
    navigator.storage.persist().catch(() => {});
  }
}

/* ---------------- Init ---------------- */

async function loadState() {
  const [judges, contestants, scores, settings, snapshots] = await Promise.all([
    DB.getAll("judges"),
    DB.getAll("contestants"),
    DB.getAll("scores"),
    DB.getAll("settings"),
    DB.getAll("snapshots"),
  ]);

  state.judges = judges;
  state.contestants = contestants;
  state.scores = {};
  scores.forEach((score) => {
    if (score?.key) state.scores[score.key] = score;
  });
  state.snapshots = snapshots.sort((a, b) => Number(b.id) - Number(a.id)).slice(0, MAX_SNAPSHOTS);

  const settingsMap = {};
  settings.forEach((setting) => {
    settingsMap[setting.key] = setting.value;
  });

  if (settingsMap.criteria) state.criteria = normalizeCriteria(settingsMap.criteria);

  const savedJudge = Number(settingsMap.activeJudge);
  state.activeJudge = judges.some((judge) => judge.id === savedJudge) ? savedJudge : judges[0]?.id ?? null;
  state.activeView = VIEWS.includes(settingsMap.activeView) ? settingsMap.activeView : "setup";
}

function bindEvents() {
  $$("[data-view]").forEach((button) => button.addEventListener("click", () => showView(button.dataset.view)));

  document.addEventListener("click", (event) => {
    const goto = event.target.closest?.("[data-goto]");
    if (goto) showView(goto.dataset.goto);
  });

  $("#judge-form").addEventListener("submit", handleAddJudge);
  $("#contestant-form").addEventListener("submit", handleAddContestant);

  $("#judge-list").addEventListener("click", handleSetupListClick);
  $("#contestant-list").addEventListener("click", handleSetupListClick);

  $("#criteria-form").addEventListener("submit", handleCriteriaSubmit);
  $("#criteria-reset").addEventListener("click", handleResetCriteria);

  $("#export-btn").addEventListener("click", exportBackup);
  $("#import-btn").addEventListener("click", () => $("#import-file").click());
  $("#import-file").addEventListener("change", handleImportFile);
  $("#clear-scores-btn").addEventListener("click", clearAllScores);
  $("#reset-btn").addEventListener("click", handleResetAll);
  $("#snapshots-panel").addEventListener("click", handleSnapshotsClick);

  const scoring = $("#scoring");
  scoring.addEventListener("click", handleScoringClick);
  scoring.addEventListener("input", handleScoringInput);
  scoring.addEventListener("keydown", handleScoringKeydown);

  $("#results").addEventListener("click", (event) => {
    if (event.target.closest?.('[data-action="print"]')) window.print();
    if (event.target.closest?.('[data-action="csv"]')) exportCsv();
  });

  $("#sheets").addEventListener("click", (event) => {
    if (event.target.closest?.('[data-action="print-sheets"]')) printSheets(false);
    if (event.target.closest?.('[data-action="print-blank"]')) printSheets(true);
  });
}

async function init() {
  try {
    await loadState();
  } catch (error) {
    state.storageOK = false;
    console.error("Could not load saved data:", error);
    showStorageWarning();
  }

  const urlView = new URLSearchParams(window.location.search).get("view");
  if (VIEWS.includes(urlView)) state.activeView = urlView;

  bindEvents();
  setupPWA();
  window.addEventListener("resize", syncTableFrame, { passive: true });
  renderCriteriaForm();
  renderSetup();
  showView(state.activeView, { persistView: false, scroll: false });
  setSaveStatus("saved");

  if (!state.storageOK) {
    showStorageWarning();
  } else if (DB.isFallback()) {
    showStorageWarning(
      "IndexedDB isn't available here, so the app is using basic local storage. Scores still survive a refresh, but export a backup before clearing browser data."
    );
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
