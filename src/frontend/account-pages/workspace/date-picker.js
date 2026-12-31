// Lumaris date picker — replaces every native date/time/datetime input in the
// workspace with a custom popover. Native inputs inserted later are upgraded
// automatically (see `upgradeNativeField`).
//
// Contract: `lumarisDateField()` renders a hidden input (keeps the original
// id/class so existing `.value` reads and delegated listeners keep working)
// plus a button that opens the picker. Picking a date writes the hidden
// input and dispatches `input` + `change` events, so code listening on the
// original input (exam-plan auto-dates, spaced repetition…) keeps working.
//
// Heatmap: `setDayHeat(Map<"YYYY-MM-DD", count>)` feeds per-day task counts.
// Days are drawn as a colored disc — the redder the disc, the more tasks.
// Scale: full red = 10 tasks, or the actual peak when a day exceeds 10.

const MONTHS = [
  "janvier", "février", "mars", "avril", "mai", "juin",
  "juillet", "août", "septembre", "octobre", "novembre", "décembre",
];
const DOW = ["L", "M", "M", "J", "V", "S", "D"]; // Monday first

let heatMap = new Map();
let peakCount = 0;
let heatScale = 10; // denominator: max(10, peak)

// Values may be a plain count or { n: count, m: estimated minutes } — the
// heat intensity then reflects workload (tasks + their estimated duration).
const heatWeight = (v) => {
  if (v && typeof v === "object") return (v.n || 0) + (v.m || 0) / 60;
  return Number(v) || 0;
};
const heatCount = (v) => (v && typeof v === "object" ? v.n || 0 : Number(v) || 0);
const heatMins = (v) => (v && typeof v === "object" ? v.m || 0 : 0);

export function setDayHeat(map) {
  heatMap = map instanceof Map ? map : new Map();
  peakCount = 0;
  for (const n of heatMap.values()) {
    const w = heatWeight(n);
    if (w > peakCount) peakCount = w;
  }
  heatScale = Math.max(10, peakCount);
}

// ---------------------------------------------------------------------------
// Field HTML
// ---------------------------------------------------------------------------

function pad(n) { return String(n).padStart(2, "0"); }

function dayKey(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseValue(value, mode) {
  if (!value) return null;
  const v = String(value);
  if (mode === "time") {
    const time = v.match(/^(\d{1,2}):(\d{2})/);
    return time ? new Date(2000, 0, 1, +time[1], +time[2]) : null;
  }
  const m = mode === "datetime"
    ? v.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/)
    : v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
}

const EMPTY_LABEL = { date: "Choisir une date", datetime: "Date et heure", time: "Choisir une heure" };

function formatLabel(value, mode) {
  const d = parseValue(value, mode);
  if (!d) return EMPTY_LABEL[mode] || EMPTY_LABEL.date;
  if (mode === "time") return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const date = `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  return mode === "datetime" ? `${date} · ${pad(d.getHours())}:${pad(d.getMinutes())}` : date;
}

const CAL_SVG = `<svg class="lp-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="17" rx="3"/><path d="M8 2.5v4M16 2.5v4M3 10h18"/></svg>`;

const CLOCK_SVG = `<svg class="lp-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/></svg>`;

function buttonHTML(value, mode) {
  return `
      <button type="button" class="lp-btn${value ? "" : " is-empty"}" data-lp-open aria-haspopup="dialog">
        ${mode === "time" ? CLOCK_SVG : CAL_SVG}<span class="lp-btn-text">${escapeHtml(formatLabel(value, mode))}</span>
      </button>`;
}

/**
 * Returns the HTML for a Lumaris date field.
 * @param {object} o
 * @param {string} o.id        id of the hidden input (kept for collectFields)
 * @param {string} [o.value]   hidden-input format: "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm"
 * @param {"date"|"datetime"|"time"} [o.mode]
 * @param {string} [o.inputClass]  extra class kept on the hidden input
 * @param {string} [o.attrs]       extra raw attributes for the hidden input (e.g. 'data-start')
 */
export function lumarisDateField({ id, value = "", mode = "date", inputClass = "", attrs = "" } = {}) {
  return `
    <span class="lp-field" data-lp-wrap data-lp-mode="${mode}">
      <input type="hidden" ${id ? `id="${id}"` : ""} class="${inputClass}" value="${escapeHtml(value)}" ${attrs}>${buttonHTML(value, mode)}
    </span>`;
}

const NATIVE_FIELDS = 'input[type="date"], input[type="time"], input[type="datetime-local"]';
const NATIVE_MODE = { date: "date", time: "time", "datetime-local": "datetime" };

// Turns a browser date/time field into a Lumaris one. The element itself is
// kept (same id, class, data-* and listeners) and only becomes hidden. A
// hidden input mirrors `.value` in its attribute, so values written by code
// are seen here too and the button always shows the right date.
function upgradeNativeField(input) {
  const mode = NATIVE_MODE[input.getAttribute("type")];
  if (!mode || !input.parentNode || input.closest("[data-lp-wrap]")) return;
  const name = input.getAttribute("aria-label")
    || input.closest("label")?.querySelector("span")?.textContent.trim() || "";
  const wrap = document.createElement("span");
  wrap.className = "lp-field";
  wrap.dataset.lpWrap = "";
  wrap.dataset.lpMode = mode;
  wrap.innerHTML = buttonHTML(input.value, mode);
  input.before(wrap);
  wrap.prepend(input);
  input.type = "hidden";

  const btn = wrap.querySelector(".lp-btn");
  const sync = () => {
    const text = formatLabel(input.value, mode);
    wrap.querySelector(".lp-btn-text").textContent = text;
    btn.classList.toggle("is-empty", !input.value);
    btn.disabled = input.disabled;
    wrap.hidden = input.hidden;
    if (name) btn.setAttribute("aria-label", `${name} : ${text}`);
  };
  sync();
  new MutationObserver(sync).observe(input, { attributes: true, attributeFilter: ["value", "hidden", "disabled"] });
}

function upgradeNativeFields(root) {
  if (root.nodeType !== 1) return;
  if (root.matches(NATIVE_FIELDS)) upgradeNativeField(root);
  root.querySelectorAll(NATIVE_FIELDS).forEach(upgradeNativeField);
}

/** Re-sync every picker button label with its hidden input (after programmatic .value writes). */
export function refreshDatePickerLabels(root = document) {
  root.querySelectorAll("[data-lp-wrap]").forEach((wrap) => {
    const input = wrap.querySelector("input");
    const label = wrap.querySelector(".lp-btn-text");
    const btn = wrap.querySelector(".lp-btn");
    if (label && input) label.textContent = formatLabel(input.value, wrap.dataset.lpMode || "date");
    btn?.classList.toggle("is-empty", !input?.value);
  });
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// ---------------------------------------------------------------------------
// Picker popover
// ---------------------------------------------------------------------------

let pop = null;          // popover element
let activeBtn = null;    // element the picker is anchored to
let activeWrap = null;   // .lp-field wrapper owning the target input
let activeInput = null;  // hidden input receiving the picked value
let commitHook = null;   // optional callback mode (day filter, etc.)
let tempWrap = null;     // detached wrapper created by selectDate()
let viewY = 0, viewM = 0; // displayed month
let selDate = null;      // Date currently selected in the grid
let selTime = { h: 9, m: 0 };

function ensurePopover() {
  if (pop) return pop;
  pop = document.createElement("div");
  pop.className = "lp-pop";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "Choisir une date");
  pop.hidden = true;
  document.body.appendChild(pop);

  pop.addEventListener("click", onPopClick);
  pop.addEventListener("change", (e) => {
    const t = e.target;
    if (t.dataset.lpH !== undefined) selTime.h = Number(t.value);
    if (t.dataset.lpM !== undefined) selTime.m = Number(t.value);
  });
  document.addEventListener("pointerdown", (e) => {
    if (pop.hidden) return;
    if (pop.contains(e.target) || e.target.closest?.("[data-lp-open]")) return;
    closePicker();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePicker(); });
  window.addEventListener("resize", () => closePicker());
  return pop;
}

function currentMode() {
  return activeWrap?.dataset.lpMode || "date";
}

function beginPicker() {
  const mode = currentMode();
  const input = activeInput;
  const parsed = parseValue(input?.value, mode);
  const base = parsed || new Date();
  selDate = parsed ? new Date(base) : null;
  selTime = { h: base.getHours(), m: base.getMinutes() };
  viewY = base.getFullYear();
  viewM = base.getMonth();

  render();
  // Shown first: a hidden element has no size to position from.
  pop.hidden = false;
  position(activeBtn);
}

function openPicker(btn) {
  const wrap = btn.closest("[data-lp-wrap]");
  const input = wrap?.querySelector("input");
  if (!input) return;
  activeBtn = btn;
  activeWrap = wrap;
  activeInput = input;
  commitHook = null;
  beginPicker();
}

/**
 * Standalone day picker — no form field involved. `onPick(value)` receives
 * "YYYY-MM-DD" (or "" when cleared). `anchor` is any element to position from.
 */
export function selectDate({ anchor, value = "", mode = "date", onPick } = {}) {
  ensurePopover();
  if (pop && !pop.hidden && activeBtn === anchor) { closePicker(); return; }
  tempWrap?.remove();
  tempWrap = document.createElement("span");
  tempWrap.className = "lp-field";
  tempWrap.dataset.lpMode = mode;
  tempWrap.style.display = "none";
  const input = document.createElement("input");
  input.type = "hidden";
  input.value = value;
  tempWrap.appendChild(input);
  document.body.appendChild(tempWrap);

  activeBtn = anchor;
  activeWrap = tempWrap;
  activeInput = input;
  commitHook = onPick || null;
  beginPicker();
}

function closePicker() {
  if (pop) pop.hidden = true;
  activeBtn = null;
  activeWrap = null;
  activeInput = null;
  commitHook = null;
  tempWrap?.remove();
  tempWrap = null;
}

function position(btn) {
  const r = btn.getBoundingClientRect();
  const pw = pop.offsetWidth || 300;
  const ph = pop.offsetHeight || 380;
  let left = r.left;
  if (left + pw > window.innerWidth - 8) left = Math.max(8, window.innerWidth - pw - 8);
  let top = r.bottom + 8;
  if (top + ph > window.innerHeight - 8) top = Math.max(8, r.top - ph - 8);
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
}

function heatFor(key) {
  const v = heatMap.get(key);
  const n = heatCount(v);
  const m = heatMins(v);
  const w = heatWeight(v);
  if (!w) return { n: 0, m: 0, h: 0 };
  return { n, m, h: Math.max(0.18, Math.min(1, w / heatScale)) };
}

function fmtHeatMins(m) {
  const h = Math.floor(m / 60);
  const r = Math.round(m % 60);
  if (!h) return `${r} min`;
  return r ? `${h} h ${String(r).padStart(2, "0")}` : `${h} h`;
}

function render() {
  const mode = currentMode();
  const timeOnly = mode === "time";
  // Same limits as the native field it replaces.
  const min = (activeInput?.getAttribute("min") || "").slice(0, 10);
  const max = (activeInput?.getAttribute("max") || "").slice(0, 10);
  pop.classList.toggle("is-time", timeOnly);
  pop.setAttribute("aria-label", timeOnly ? "Choisir une heure" : "Choisir une date");
  const first = new Date(viewY, viewM, 1);
  // Monday-first offset: JS getDay() Sun=0 → Mon=0..Sun=6
  const lead = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(viewY, viewM + 1, 0).getDate();
  const daysInPrev = new Date(viewY, viewM, 0).getDate();

  const cells = [];
  for (let i = 0; i < 42 && !timeOnly; i++) {
    const idx = i - lead;
    let d, outside = false;
    if (idx < 0) { d = new Date(viewY, viewM, daysInPrev + idx + 1); outside = true; }
    else if (idx >= daysInMonth) { d = new Date(viewY, viewM + 1, idx - daysInMonth + 1); outside = true; }
    else d = new Date(viewY, viewM, idx + 1);

    const key = dayKey(d);
    const { n, m, h } = heatFor(key);
    const blocked = (min && key < min) || (max && key > max);
    const isSel = selDate && dayKey(selDate) === key;
    const isToday = dayKey(new Date()) === key;
    const heatLabel = n ? `${n} tâche${n > 1 ? "s" : ""}${m ? ` · ~${fmtHeatMins(m)} de travail` : ""}` : "";
    cells.push(`
      <button type="button" class="lp-day${outside ? " is-out" : ""}${isSel ? " is-sel" : ""}${isToday ? " is-today" : ""}"
        data-day="${key}" ${blocked ? "disabled" : ""} ${n ? `data-n="${n}"` : ""}
        title="${d.getDate()} ${MONTHS[d.getMonth()]}${heatLabel ? ` — ${heatLabel}` : ""}"
        style="--h:${h.toFixed(3)}" aria-label="${d.getDate()} ${MONTHS[d.getMonth()]}${heatLabel ? `, ${heatLabel}` : ""}">
        <span class="lp-num">${d.getDate()}</span>
      </button>`);
  }

  const timeRow = timeOnly || mode === "datetime" ? `
    <div class="lp-time">
      <label>Heure
        <select data-lp-h>${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === selTime.h ? "selected" : ""}>${pad(h)}</option>`).join("")}</select>
      </label>
      <span class="lp-time-sep">:</span>
      <label>Minute
        <select data-lp-m>${Array.from({ length: 60 }, (_, m) => `<option value="${m}" ${m === selTime.m ? "selected" : ""}>${pad(m)}</option>`).join("")}</select>
      </label>
    </div>` : "";

  const denom = heatScale;
  const calendar = timeOnly ? "" : `
    <div class="lp-head">
      <button type="button" class="lp-nav" data-nav="-1" aria-label="Mois précédent">‹</button>
      <div class="lp-title">${MONTHS[viewM]} ${viewY}</div>
      <button type="button" class="lp-nav" data-nav="1" aria-label="Mois suivant">›</button>
    </div>
    <div class="lp-dow">${DOW.map((d) => `<span>${d}</span>`).join("")}</div>
    <div class="lp-grid">${cells.join("")}</div>`;
  const legend = timeOnly ? "" : `
      <div class="lp-legend" title="Charge ↔ plus chargé — la durée estimée des tâches compte dans la coloration">
        <span class="lp-legend-lbl">0</span>
        <span class="lp-grad" aria-hidden="true"></span>
        <span class="lp-legend-lbl">${denom}</span>
      </div>`;
  pop.innerHTML = `${calendar}
    ${timeRow}
    <div class="lp-foot">${legend}
      ${timeRow ? `<button type="button" class="lp-apply" data-apply>Valider</button>` : ""}
      <button type="button" class="lp-clear" data-clear>Effacer</button>
    </div>`;
}

function commit() {
  const input = activeInput;
  if (!input) { closePicker(); return; }
  const mode = currentMode();
  if (!selDate) { input.value = ""; }
  else if (mode === "time") { input.value = `${pad(selTime.h)}:${pad(selTime.m)}`; }
  else if (mode === "datetime") {
    input.value = `${dayKey(selDate)}T${pad(selTime.h)}:${pad(selTime.m)}`;
  } else {
    input.value = dayKey(selDate);
  }
  if (commitHook) {
    const hook = commitHook;
    closePicker();
    hook(input.value);
    return;
  }
  const label = activeBtn?.querySelector(".lp-btn-text");
  if (label) label.textContent = formatLabel(input.value, mode);
  activeBtn?.classList.toggle("is-empty", !input.value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  closePicker();
}

function onPopClick(e) {
  const t = e.target.closest("button, select");
  if (!t) return;
  if (t.dataset.nav) {
    viewM += Number(t.dataset.nav);
    if (viewM < 0) { viewM = 11; viewY--; }
    if (viewM > 11) { viewM = 0; viewY++; }
    render();
    return;
  }
  if (t.dataset.apply !== undefined) {
    if (!selDate) selDate = new Date();
    commit();
    return;
  }
  if (t.dataset.day) {
    const [y, mo, da] = t.dataset.day.split("-").map(Number);
    selDate = new Date(y, mo - 1, da);
    if (currentMode() === "datetime") {
      // Keep the popover open so the time can be adjusted, then "Valider".
      const prev = pop.querySelector(".lp-day.is-sel");
      prev?.classList.remove("is-sel");
      t.classList.add("is-sel");
      return;
    }
    commit();
    return;
  }
  if (t.dataset.clear !== undefined) {
    selDate = null;
    commit();
    return;
  }
}

/** Wire the delegated click handler — call once at page init. */
export function initDatePicker() {
  ensurePopover();
  upgradeNativeFields(document.body);
  new MutationObserver((changes) => {
    for (const change of changes) change.addedNodes.forEach(upgradeNativeFields);
  }).observe(document.body, { childList: true, subtree: true });
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-lp-open]");
    if (!btn) return;
    e.preventDefault();
    if (pop && !pop.hidden && activeBtn === btn) { closePicker(); return; }
    openPicker(btn);
  });
}
