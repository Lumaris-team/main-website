import { revealPanel } from "/lib/panel-motion.js";
import { taskDay, taskDate, taskDone } from "/lib/task-dates.mjs";
import { authedFetch, refreshSession, showAuthOverlay } from "/lib/auth.js";
import { isTaskFieldVisible, loadTaskFieldPreferences } from "../settings/display-preferences.js";
import { bindAiCopyControls, renderAiMarkup, renderCourseMarkup } from "./ai-markup.js";
import { initAiMath } from "./ai-math.js";
import { openImportModal, setImportTranscriber, setImportCleaner, setImportVision } from "./import-lesson.js";
import { openActivityRunner, setLearningApi } from "./activity-runner.js";
import {
  setChapterApi, openCreateChooser, confirmGenerate, openReviewMenu,
  openFlashcardReview, openSpacedReview, openAskAI, toggleEvaluation, estimateMinutes,
  openTestSimulation, openExamPlan, openEditCourseModal, openGlobalSynthesis,
  openSubjectErrorLog, subjectErrorSummaryHTML,
  openLearningDashboard, openLearningSession, openLearnSession,
  openChapterEvaluations,
  REVIEW_CATEGORIES, startReviewMethod,
  examPlanDefaults, examPlanListHTML, collectExamPlanRows, createExamPlanTasks,
  parseExamTemplates, examTemplateRows, EXAM_TEMPLATE_BASIC_KEY,
} from "./chapter-tools.js";
import {
  openMindMap, openChapterDiagram, chapterDiagramCard, openVisualsGallery,
  refreshChapterVisuals, setVisualsApi, mindMapSVG, drawMindMapEdges, fitDiagramText,
} from "./chapter-visuals.js";
import {
  chapterLexicon, hasLexicon, openChapterDefinitions, setDefinitionsApi,
} from "./chapter-definitions.js";
import { openChapterExport } from "./chapter-export.js";
import { openChapterTranslations, chapterTranslationsData } from "./chapter-translations.js";
import { mountSubjectCalculator, mountSubjectConverter } from "./subject-tools.js?v=20261210b";
import { openLumaQuizModal } from "./lumaquiz.js";
import { renderTimetable, edtStats, apiEd, prefetchTimetable, initTimetable } from "./timetable.js";
import { renderNotes, notesStats, setKnownSubjects, prefetchNotes } from "./notes.js";
import { initDatePicker, setDayHeat, lumarisDateField, refreshDatePickerLabels, selectDate } from "./date-picker.js";
import { showLoadingOverlay, hideLoadingOverlay } from "/lib/loading.js";
import { lumarisAlert, lumarisConfirm, lumarisPrompt, lumarisTypeConfirm } from "/lib/dialog.js";
import "/lib/select.js"; // auto-enhances every native <select> into a Lumaris dropdown
import { edBlocksFieldHTML, edBlockRowHTML, syncEdBlocks, edBlocksJSON, hydrateEdBlocks, newEdBlock, hwFields, prefetchHomeworks, parseEdBlocks, presetLabel, edHomeworkOptions, classDaysFor } from "./ed-blocks.js";
import { edDirectSetHomeworkDone } from "./ed-direct.js";
import { attFieldHTML, attJSON, attIds, bindAttachments } from "./attachments.js";
import { SUBJECT_ICON_CANON, SUBJECT_ICON_PICKER, SUBJECT_ICON_MAX } from "./subject-icon-map.js";
import { icon as uiIcon, ICON_NAMES } from "/lib/ui-icons.js";
import { LINKED_ACTIONS } from "/lib/review-methods.mjs";

// On an explicit page reload, keep the overlay until the initial data settles.
const showBootLoading = window.__lumarisPageReload === true;
window.__lumarisKeepLoading = showBootLoading;
if (showBootLoading) showLoadingOverlay();
let bootSettled = false;
function settleBoot() {
  if (bootSettled) return;
  bootSettled = true;
  window.__lumarisKeepLoading = false;
  window.__lumarisPageReload = false;
  if (showBootLoading) hideLoadingOverlay();
}

// ================= API =================
// L'onglet Emploi du temps affiche les tâches/événements de l'utilisateur
// par-dessus les cours ED : clic → panneau détail, mutations → reload.
initTimetable({
  onOpenTask: (table, row) => openDetail({ kind: "task", table, row: { ...row } }),
  onChanged: () => { loadAll().catch(() => {}); },
  onToggleTask: toggleTaskAndSyncEd,
});

async function apiTasks(action, payload = {}) {
  const res = await authedFetch(`/api/tasks/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  const resp = data?.resp ?? data;
  if (resp?.error) throw new Error(resp.error);
  await syncTaskHomework(resp);
  return resp;
}

async function syncTaskHomework(result) {
  const sync = result?.ed_homework_sync;
  if (!sync?.id || typeof sync.done !== "boolean") return;
  try {
    const outcome = await edDirectSetHomeworkDone(sync.id, sync.done);
    if (outcome.pending) toast("Le changement ÉcoleDirecte est enregistré et sera envoyé à la prochaine synchro de l’iPhone.");
  } catch (error) {
    toast(`Tâche enregistrée, synchronisation ÉcoleDirecte indisponible : ${error?.message || "réessaie plus tard"}`);
  }
}

async function toggleTaskAndSyncEd(payload) {
  return apiTasks("toggle", payload);
}

async function apiSubjects(action, payload = {}) {
  const res = await authedFetch(`/api/subjects/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  const resp = data?.resp ?? data;
  if (resp?.error) throw new Error(resp.error);
  return resp;
}

// Generic workspace prefs (settings D1) — used for the shared basic exam template.
async function apiWorkspacePrefs(action, payload = {}) {
  const res = await authedFetch("/api/settings/workspace", {
    method: action === "get" ? "GET" : action === "delete" ? "DELETE" : "PUT",
    headers: { "Content-Type": "application/json" },
    body: action === "get" ? undefined : JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

async function apiLearning(action, payload = {}) {
  const res = await authedFetch(`/api/learning/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  const resp = data?.resp ?? data;
  if (resp?.error) throw new Error(resp.error);
  if (resp?.linked_task?.ed_homework_sync) await syncTaskHomework(resp.linked_task);
  if (Array.isArray(resp?.ai_providers) && resp.ai_providers.length) {
    aiProviderNotice(resp.ai_providers);
  }
  return resp;
}
setLearningApi(apiLearning);
setImportTranscriber(async (audio, mime, lang) => {
  const res = await apiLearning("transcribe", { audio, mime, lang });
  return res?.text || "";
});
// Relecture IA de chaque dictée vocale : corrige les erreurs de reconnaissance
// et remet le texte en forme — les marqueurs ^…^ / ~…~ (exposant/indice)
// doivent être conservés à l'identique.
setImportCleaner(async (text, ctx = {}) => {
  const res = await apiLearning("clean-lesson", {
    text,
    instructions: "Transcription vocale : corrige les erreurs de reconnaissance et remets le texte en forme logique. CONSERVE intégralement et à l'identique les marqueurs ^…^ (exposant) et ~…~ (indice) — ne les supprime, ne les déplace et ne les reformule pas.",
    source: "voice-dictation",
    lesson_id: ctx.lesson_id || undefined,
    subject_id: ctx.subject_id || undefined,
    web_search: ctx.web_search || undefined,
  });
  return res?.text || "";
});
// Analyse visuelle d'une image de cours — le worker AI choisit le format
// natif de chaque provider (Gemini inline_data, Groq image_url, Workers AI
// vision). Le mode « recherche web » du modal est propagé comme pour le
// nettoyage texte.
setImportVision(async (b64, mime, ctx = {}) => {
  const res = await apiLearning("import-image", {
    image: b64,
    mime,
    source: "import",
    lesson_id: ctx.lesson_id || undefined,
    subject_id: ctx.subject_id || undefined,
    web_search: ctx.web_search || "",
  });
  return res?.text || "";
});
setChapterApi({
  apiSubjects,
  apiTasks,
  apiLearning,
  toast,
  reload: () => loadAll(),
  getMethods: () => state.meta.methods || [],
  getSubjectName: (id) => state.subjects.find((subject) => Number(subject.subject_id) === Number(id))?.subject_name || "",
  getSubjects: () => state.subjects,
  getChapters: () => state.chapters,
  get linkedActions() { return LINKED_ACTIONS; },
  onRunTest: (activities, chapter, cfg = {}) => {
    openActivityRunner(activities, {
      test: {
        lessonId: chapter.lesson_id,
        chapterName: chapter.lesson_name,
        notation: cfg.notation || 20,
        maxMinutes: cfg.maxMinutes || null,
        learningSession: cfg.learningSession || null,
        onDone: (res) => saveTestResult(chapter, res),
      },
    });
  },
});
setVisualsApi({ apiLearning, toast, getChapters: () => state.chapters, getSubjectName: (id) => state.subjects.find((s) => Number(s.subject_id) === Number(id))?.subject_name || "" });
setDefinitionsApi({
  apiLearning,
  toast,
  reload: () => loadAll(),
  getChapter: (id) => state.chapters.find((c) => Number(c.lesson_id) === Number(id)),
});

// Persist a finished test simulation into chapters.tests_results.
async function saveTestResult(chapter, res) {
  const prev = parseMaybeJSON(chapter.tests_results);
  const arr = Array.isArray(prev) ? prev : (Array.isArray(prev?.results) ? prev.results : []);
  arr.push({
    date: new Date().toISOString(),
    notation: res.notation, grade: res.grade, pct: +res.pct.toFixed(1),
    correct: res.correctCount, total: res.total, answered: res.answeredCount,
    elapsed_min: +res.elapsedMin.toFixed(1), remark: res.remark || "",
  });
  await apiSubjects("update-chapter", { lesson_id: chapter.lesson_id, fields: { tests_results: JSON.stringify(arr) } });
  toast(`Test enregistré — ${res.grade}/${res.notation}`);
  try { await loadAll(); }
  catch (e) { toast(`Test enregistré, mais l'actualisation a échoué : ${e.message}`); }
}

// ================= State =================
const ALL_TABLES = ["tasks", "repeat_tasks", "events", "repeat_events", "trash_tasks", "trash_events"];
const TASK_VIEWS = {
  all: { tables: ["tasks", "events", "repeat_tasks", "repeat_events"], title: "Toutes", empty: ["Rien ici", "Créez votre première tâche ou événement."] },
  recurring: { tables: ["repeat_tasks", "repeat_events"], title: "Récurrentes", empty: ["Aucun élément récurrent", "Les tâches et événements récurrents apparaîtront ici."] },
  events: { tables: ["events", "repeat_events"], title: "Événements", empty: ["Aucun événement", "Les événements apparaîtront ici."] },
  // Après-cours = tâches marquées « après le cours » + toutes les tâches
  // prévues aujourd'hui (miroir de la vue iOS) — jamais triées par jour.
  afterclass: { tables: ["tasks", "events", "repeat_tasks", "repeat_events"], title: "Après-cours", filter: (row, table) => Number(row.after_class) || rowOccursOn(row, table || "", dayKeyOf(new Date())), empty: ["Rien à faire après le cours", "Les tâches marquées « Après le cours » et celles prévues aujourd'hui sont regroupées ici."] },
  trash: { tables: ["trash_tasks", "trash_events"], title: "Corbeille", empty: ["Corbeille vide", "Les éléments supprimés arrivent ici."] },
};
const SUBJECT_VIEWS = ["subjects", "subject", "subject-trash", "chapter"];

const state = {
  view: ["notes", "subjects", "timetable", "all"].includes(location.hash.slice(1)) ? location.hash.slice(1) : "afterclass",
  tables: {},
  subjects: [],
  chapters: [],
  trashChapters: [],
  meta: {},
  templates: { task: [], subject: [], chapter: [] },
  template: null,           // payload of the selected template (applied on next create)
  currentSubject: null,
  currentChapter: null,      // lesson_id of the open chapter page
  subjectTab: "content",     // subject feature tab: content|readings|calculator|converter
  subjectTabFor: null,
  subjectsView: "all",       // subjects section sub-tab: all|mindmap|diagram|trash
  q: "",
  dayFilter: "",           // "YYYY-MM-DD" | "" — day selected in the general view
  attrFilter: null,        // { field, value, label } — quick filter set by clicking a chip
  durFilter: "",           // "" | has | none | le30 | m30_90 | gt90 — duration filter
  groupBy: localStorage.getItem("ws_groupBy") || "due",   // due|subject|priority|label|type|path|none
  sortBy: localStorage.getItem("ws_sortBy") || "date",    // date|priority|title|recent
  sortDir: localStorage.getItem("ws_sortDir") === "desc" ? -1 : 1,
  selected: null,            // { kind: "task"|"chapter", table?, row }
};

const section = () => (state.view === "timetable" ? "timetable" : state.view === "notes" ? "notes" : SUBJECT_VIEWS.includes(state.view) ? "subjects" : "tasks");
const templateKind = () => (state.view === "subject" ? "chapter" : state.view === "subjects" ? "subject" : "task");

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// One URL per line → clickable chips. Accepts bare domains (google.com →
// https://google.com). Non-URL lines render as plain text chips.
function linkChipsHTML(text) {
  const lines = String(text ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
  if (!lines.length) return "";
  const chips = lines.map((u) => {
    const isUrl = /^https?:\/\//i.test(u) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(u);
    if (!isUrl) return `<span class="ws-linkchip ws-linkchip-text">${esc(u)}</span>`;
    const href = /^https?:\/\//i.test(u) ? u : `https://${u}`;
    let label = u.replace(/^https?:\/\//i, "");
    try { const p = new URL(href); label = p.hostname + (p.pathname !== "/" ? p.pathname : ""); } catch { /* keep raw */ }
    if (label.length > 42) label = `${label.slice(0, 40)}…`;
    return `<a class="ws-linkchip" href="${esc(href)}" target="_blank" rel="noopener noreferrer" title="${esc(href)}">${uiIcon("link", 12)} ${esc(label)}</a>`;
  }).join("");
  return `<div class="ws-links">${chips}</div>`;
}

// ================= Lookup helpers =================
function lookupOptions(key, idKey, nameKey = "name") {
  return (state.meta[key] || []).map((r) => ({ value: String(r[idKey]), label: r[nameKey] || `#${r[idKey]}`, color: r.color || "" }));
}
const LOOKUP_FIELDS = {
  labels_id: () => lookupOptions("labels", "label_id"),
  flags_id: () => lookupOptions("flags", "flag_id"),
  type_id: () => lookupOptions("types", "type_id"),
  methods_id: () => lookupOptions("methods", "method_id"),
  priority_id: () => lookupOptions("priorities", "priority_id"),
  attention_level_id: () => lookupOptions("attention", "attention_level_id"),
  path: () => (state.meta.folders || []).map((f) => ({ value: f.path, label: f.name ? `${f.name} (${f.path})` : f.path, color: f.color || "" })),
  subject_id: () => state.subjects.map((s) => ({ value: String(s.subject_id), label: s.subject_name || `Matière ${s.subject_id}` })),
  chapter_id: () => state.chapters.map((c) => ({ value: String(c.lesson_id), label: c.lesson_name || `Chapitre ${c.lesson_id}` })),
};

// Learning-session methods (REVIEW_CATEGORIES) that a task can launch directly.
const LEARN_METHOD_OPTIONS = REVIEW_CATEGORIES.flatMap((cat) =>
  cat.methods.map((m) => ({
    value: m.key,
    label: `${cat.title.replace(/^\d+\s*·\s*/, "")} — ${m.label}`,
  }))
);
const learnMethodDef = (key) => {
  const k = String(key || "");
  if (!k) return null;
  return REVIEW_CATEGORIES.flatMap((c) => c.methods.map((m) => ({ ...m, category: c.title.replace(/^\d+\s*·\s*/, "") }))).find((m) => m.key === k) || null;
};

// ================= Field definitions =================
// type: text | textarea | number | chips | toggle | list | lines | datetime | date
//        | reminder | ai-note | info
// chips: optionsFrom/options, multi ( several ) + json (store JSON array) or join:","
// toggle: boolean as a strike-through icon button
// list: dynamic add/remove rows stored as a JSON array
// reminder: segmented mode (none/day_before/same_day/custom) → remind + additional_data
// ai-note: "generate with AI" button + optional editable comment
// info: read-only summary of an AI-managed JSON column (never written back)
const FREQ_OPTIONS = [
  { value: "daily", label: "Quotidien" }, { value: "weekly", label: "Hebdomadaire" },
  { value: "monthly", label: "Mensuel" }, { value: "yearly", label: "Annuel" },
  { value: "custom", label: "Personnalisé" },
];

// ================= Recurrence editor =================
// Structured recurrence stored in additional_data.recurrence (JSON):
//   { freq, time:"HH:MM", days:[getDay…], dom, month, day }
// The `frequency` column keeps the plain freq string for lists/badges.
// "custom" = no structured schedule (free-text periods only).
const REC_WEEKDAYS = [["L", 1], ["M", 2], ["M", 3], ["J", 4], ["V", 5], ["S", 6], ["D", 0]];
const REC_MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

function parsePeriodRangeItem(value) {
  let start = "", end = "";
  if (Array.isArray(value)) [start, end] = value.map(String);
  else if (value && typeof value === "object") {
    start = String(value.start ?? value.from ?? value.start_date ?? "");
    end = String(value.end ?? value.to ?? value.end_date ?? "");
  } else {
    const match = String(value ?? "").match(/(\d{4}-\d{2}-\d{2})\s*(?:→|->|–|—|\.\.)\s*(\d{4}-\d{2}-\d{2})/);
    if (match) [, start, end] = match;
  }
  start = validCourseDay(start);
  end = validCourseDay(end);
  if (!start || !end) return null;
  return start <= end ? { start, end } : { start: end, end: start };
}

function periodRangeData(value) {
  const parsed = parseMaybeJSON(value);
  let entries = Array.isArray(parsed) ? parsed : typeof value === "string" && value.trim() ? value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) entries = [parsed];
  const ranges = [];
  const legacy = [];
  for (const entry of entries) {
    const range = parsePeriodRangeItem(entry);
    if (range) ranges.push(range);
    else if (typeof entry === "string") legacy.push(entry);
    else if (entry != null) legacy.push(JSON.stringify(entry));
  }
  return { ranges, legacy };
}

function periodRangeRowHTML(range = {}) {
  return `<div class="ws-period-range">
    <div class="ws-period-range-fields">
      <label class="ws-period-date"><span>Du</span>${lumarisDateField({ value: range.start || "", mode: "date", attrs: "data-period-start" })}</label>
      <label class="ws-period-date"><span>Au</span>${lumarisDateField({ value: range.end || "", mode: "date", attrs: "data-period-end" })}</label>
    </div>
    <button type="button" class="ws-icon-btn" data-period-del aria-label="Retirer cette période" title="Retirer">${uiIcon("x", 12)}</button>
  </div>`;
}

function periodRangesHTML(value, key) {
  const { ranges, legacy } = periodRangeData(value);
  return `<div class="ws-period-ranges" data-period-ranges="${esc(key)}" data-period-legacy="${esc(JSON.stringify(legacy))}">
    <div class="ws-period-range-list">${ranges.map((range) => periodRangeRowHTML(range)).join("")}</div>
    <button type="button" class="ws-list-add" data-period-add>+ Ajouter une période</button>
    <span class="ws-field-hint">Chaque période comporte une date de début et une date de fin.</span>
  </div>`;
}

function recurrenceHTML(entity) {
  const ad = parseMaybeJSON(entity?.additional_data);
  const rec = ad?.recurrence && typeof ad.recurrence === "object" && !Array.isArray(ad.recurrence) ? ad.recurrence : {};
  const freq = entity?.frequency || rec.freq || "custom";
  const [th = "", tm = ""] = String(rec.time || "").split(":");
  const days = new Set((Array.isArray(rec.days) ? rec.days : []).map(Number));
  const doms = new Set((Array.isArray(rec.doms) && rec.doms.length ? rec.doms : (rec.dom ? [rec.dom] : [])).map(Number));
  const anchor = entity?.remind_date ? taskDate(entity.remind_date) : null;
  const anchorMonth = anchor && !isNaN(anchor) ? anchor.getMonth() + 1 : 1;
  const anchorDay = anchor && !isNaN(anchor) ? anchor.getDate() : 1;
  // Keep yearly dates saved by older versions as explicit overrides.
  const annualOverride = Number(rec.month) > 0 || Number(rec.day) > 0;
  const annualMonth = Number(rec.month) >= 1 && Number(rec.month) <= 12 ? Number(rec.month) : anchorMonth;
  const annualDay = Number(rec.day) >= 1 && Number(rec.day) <= 31 ? Number(rec.day) : anchorDay;
  const skip = rec.skip && typeof rec.skip === "object" && !Array.isArray(rec.skip) ? rec.skip : {};
  const WD_SHORT = ["dim", "lun", "mar", "mer", "jeu", "ven", "sam"];
  const cdDays = (Array.isArray(skip.course_days) ? skip.course_days : []).map(Number)
    .filter((n) => n >= 0 && n <= 6).sort((a, b) => a - b);
  const cdLabel = cdDays.length
    ? ` (${[...new Set(cdDays)].map((d) => WD_SHORT[d]).join(", ")})` : "";

  const seg = FREQ_OPTIONS.map((o) => `
    <button type="button" class="ws-seg" data-rf="${o.value}" data-active="${freq === o.value}">${o.label}</button>`).join("");

  const timeRow = () => `
    <div class="ws-rec-time">
      <span class="ws-rec-lbl">Heure</span>
      <select data-rec-h>${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === Number(th) ? "selected" : ""}>${String(h).padStart(2, "0")}</option>`).join("")}</select>
      <span class="ws-rec-sep">:</span>
      <select data-rec-m>${Array.from({ length: 60 }, (_, m) => `<option value="${m}" ${m === Number(tm) ? "selected" : ""}>${String(m).padStart(2, "0")}</option>`).join("")}</select>
    </div>`;

  const cfg = (f, inner) => `<div class="ws-rec-cfg" data-recfreq="${f}" ${freq === f ? "" : "hidden"}>${inner}</div>`;

  return `
    <div class="ws-recurrence" data-recurrence data-freq="${freq}">
      <p class="ws-field-hint">L’échéance est la première occurrence : elle sert de date de départ à la récurrence.</p>
      <div class="ws-segmented ws-rec-seg">${seg}</div>
      ${cfg("weekly", `
        <div class="ws-fchips ws-rec-days ws-rec-weekdays">${REC_WEEKDAYS.map(([l, d]) => `
          <button type="button" class="ws-fchip${days.has(d) ? " is-sel" : ""}" data-wd="${d}">${l}</button>`).join("")}
        </div>
        <div class="ws-rec-presets">
          <button type="button" class="ws-btn ws-btn-ghost" data-rec-preset="weekdays">Lun–Ven</button>
          <button type="button" class="ws-btn ws-btn-ghost" data-rec-preset="weekend">Week-end</button>
          <button type="button" class="ws-btn ws-btn-ghost" data-rec-classdays title="Coche les jours où cette matière (ou n'importe quel cours) a lieu d'après l'emploi du temps">Jours de cours</button>
        </div>
        <p class="ws-field-hint">Choisissez des jours précis. Sans sélection, la tâche reprend le jour de semaine de la première échéance.</p>`)}
      ${cfg("monthly", `
        <div class="ws-fchips ws-rec-days">${Array.from({ length: 31 }, (_, i) => i + 1).map((n) => `
          <button type="button" class="ws-fchip${doms.has(n) ? " is-sel" : ""}" data-dom="${n}">${n}</button>`).join("")}
        </div>
        <p class="ws-field-hint">Choisissez des jours précis. Sans sélection, la tâche reprend le jour de la première échéance. Le 31 est ramené au dernier jour des mois courts.</p>`)}
      ${cfg("yearly", `
        <label class="ws-rec-excl-opt"><input type="checkbox" data-rec-yearly-override${annualOverride ? " checked" : ""}> Utiliser une date annuelle différente de l’échéance</label>
        <div class="ws-rec-row" data-rec-yearly-date${annualOverride ? "" : " hidden"}>
          <span class="ws-rec-lbl">Date annuelle</span>
          <select data-rec-month>${REC_MONTHS.map((m, i) => `<option value="${i + 1}" ${annualMonth === i + 1 ? "selected" : ""}>${m}</option>`).join("")}</select>
          <input type="number" min="1" max="31" data-rec-day value="${annualDay}" aria-label="Jour annuel" style="width:76px">
        </div><p class="ws-field-hint">Par défaut, la tâche reprend le jour et le mois de sa première échéance.</p>`)}
      ${cfg("custom", `<p class="ws-field-hint">Fréquence personnalisée — décrivez-la dans les périodes ci-dessous.</p>`)}
      <div class="ws-rec-options" data-rec-options${freq === "custom" ? " hidden" : ""}>
        ${timeRow()}
        <div class="ws-rec-excl" data-recexcl>
          <span class="ws-rec-lbl">Exclure</span>
          <button type="button" class="ws-fchip ws-rec-excl-chip${skip.weekend ? " is-sel" : ""}" data-excl="weekend" aria-pressed="${!!skip.weekend}">Week-end</button>
          <button type="button" class="ws-fchip ws-rec-excl-chip${skip.holidays ? " is-sel" : ""}" data-excl="holidays" aria-pressed="${!!skip.holidays}">Jours fériés</button>
          <button type="button" class="ws-fchip ws-rec-excl-chip${cdDays.length ? " is-sel" : ""}" data-excl="course_days" data-excl-days="${[...new Set(cdDays)].join(",")}" aria-pressed="${!!cdDays.length}" title="Jours où la matière (ou n’importe quel cours) a lieu d’après l’emploi du temps">Jours de cours<span class="ws-rec-excl-days">${cdLabel}</span></button>
        </div>
      </div>
    </div>`;
}

const INFO_FORMATTERS = {
  flashcards: (v) => {
    const p = parseMaybeJSON(v);
    const n = Array.isArray(p?.cards) ? p.cards.length : 0;
    const d = p?.generated_at ? ` · ${new Date(p.generated_at).toLocaleDateString()}` : "";
    return n ? `${n} carte${n > 1 ? "s" : ""}${d}` : "Aucune flashcard — générez-les depuis les outils du chapitre";
  },
  tests: (v) => {
    const p = parseMaybeJSON(v);
    const n = Array.isArray(p?.activities) ? p.activities.length : 0;
    const d = p?.generated_at ? ` · ${new Date(p.generated_at).toLocaleDateString()}` : "";
    return n ? `${n} activité${n > 1 ? "s" : ""}${d}` : "Aucune activité — générez-les depuis les outils du chapitre";
  },
  tests_results: (v) => {
    const p = parseMaybeJSON(v);
    const n = Array.isArray(p) ? p.length : 0;
    return n ? `${n} résultat${n > 1 ? "x" : ""} enregistré${n > 1 ? "s" : ""}` : "Aucun résultat de test";
  },
  review_plan: (v) => {
    const p = parseMaybeJSON(v);
    const n = Array.isArray(p?.sessions) ? p.sessions.length : 0;
    const done = Array.isArray(p?.sessions) ? p.sessions.filter((s) => s?.done).length : 0;
    return n ? `${n} séance${n > 1 ? "s" : ""} planifiée${n > 1 ? "s" : ""} — ${done} faite${done > 1 ? "s" : ""}` : "Pas de plan de révision";
  },
  gaps: (v) => {
    const p = parseMaybeJSON(v);
    const list = Array.isArray(p) ? p.filter(Boolean) : [];
    return list.length ? list.slice(0, 8).join(" · ") + (list.length > 8 ? ` … (+${list.length - 8})` : "") : "Aucune lacune identifiée";
  },
};

// `tables` whitelists which task tables a field applies to — anything else
// hides it in the form/detail so each entity type only shows relevant fields.
const REPEAT_TABLES = ["repeat_tasks", "repeat_events"];
const HOMEWORK_TABLES = ["tasks", "repeat_tasks"];
const SCOPE_OPTIONS = [
  { value: "school", label: "Scolaire" },
  { value: "extra", label: "Extrascolaire" },
];
const DAYPART_OPTIONS = [
  { value: "morning", label: "Matin" },
  { value: "afternoon", label: "Après-midi" },
  { value: "allday", label: "Toute la journée" },
];

const TASK_SECTIONS = [
  {
    title: "Détails",
    fields: [
      { key: "text_body", label: "Corps", type: "textarea", rows: 5, placeholder: "Détails, instructions…" },
      { key: "steps", label: "Étapes", type: "list", placeholder: "Une étape…", withDuration: true },
    ],
  },
  {
    title: "Organisation",
    fields: [
      { key: "scope", label: "Domaine", type: "chips", options: SCOPE_OPTIONS },
      { key: "daypart", label: "Moment de la journée", type: "chips", options: DAYPART_OPTIONS },
      { key: "subject_id", label: "Matière", type: "chips", optionsFrom: "subject_id", scope: "school" },
      { key: "chapter_id", label: "Chapitre", type: "chips", optionsFrom: "chapter_id", scope: "school" },
      { key: "chapter_part_id", label: "Partie du chapitre", type: "number", scope: "school" },
      { key: "linked_action", label: "Action chapitre liée", type: "chips", options: LINKED_ACTIONS, scope: "school" },
      { key: "methods_id", label: "Méthode", type: "chips", optionsFrom: "methods_id" },
      { key: "learn_method", label: "Méthode d’apprentissage", type: "learning-method", scope: "school" },
      { key: "priority_id", label: "Priorité", type: "chips", optionsFrom: "priority_id" },
      { key: "attention_level_id", label: "Attention", type: "chips", optionsFrom: "attention_level_id" },
      { key: "flags_id", label: "Drapeau", type: "chips", optionsFrom: "flags_id" },
      { key: "labels_id", label: "Étiquette", type: "chips", optionsFrom: "labels_id" },
      { key: "path", label: "Dossier", type: "chips", optionsFrom: "path" },
    ],
  },
  {
    title: "Échéance & rappels",
    fields: [
      { key: "remind_date", label: "Échéance", type: "datetime" },
      { key: "reminder", label: "Rappel", type: "reminder" },
      { key: "push_tasks", label: "Notifications push", type: "toggle" },
      { key: "duration", label: "Durée estimée", type: "duration" },
      { key: "recurrence", label: "Récurrence", type: "recurrence", tables: REPEAT_TABLES },
      { key: "periods", label: "Périodes à inclure", type: "period-ranges", tables: REPEAT_TABLES },
      { key: "excludes_periods", label: "Périodes à exclure", type: "period-ranges", tables: REPEAT_TABLES },
    ],
  },
  {
    title: "Type & ressources",
    fields: [
      { key: "is_homework", label: "Devoir", type: "toggle", tables: HOMEWORK_TABLES, scope: "school" },
      { key: "after_class", label: "Après le cours", type: "toggle", scope: "school" },
      { key: "allow_luma_to_do_it", label: "Luma peut s’en charger", type: "toggle", hint: "Autorise Luma à réaliser l’action décrite par cette tâche. Cela ne coche pas la tâche comme terminée.", tables: HOMEWORK_TABLES },
      { key: "homeworks_id", label: "Devoir ÉcoleDirecte", type: "edhw", tables: HOMEWORK_TABLES, scope: "school" },
      { key: "urls", label: "URLs", type: "lines", links: true, placeholder: "Une URL par ligne — ex. https://…" },
      { key: "attachements_id", label: "Pièces jointes", type: "attachments", attKind: "tasks" },
    ],
  },
  {
    title: "ÉcoleDirecte",
    fields: [
      { key: "ed_blocks", label: "Interactions", type: "edblocks", scope: "school" },
    ],
  },
  {
    title: "Notes",
    fields: [
      { key: "comments", label: "Commentaires", type: "textarea", rows: 3 },
      { key: "ai_comments", label: "Commentaire IA", type: "ai-note", aiKind: "task" },
    ],
  },
];

const SUBJECT_SECTIONS = [
  {
    title: "Matière",
    fields: [
      { key: "subject_name", label: "Nom", type: "text", placeholder: "ex. Mathématiques" },
      { key: "ed_subject_link", label: "Lier à une matière ÉcoleDirecte", type: "edsubject" },
      { key: "is_foreign_language", label: "Matière de langue étrangère", type: "toggle" },
      { key: "foreign_language", label: "Langue de la matière", type: "text", placeholder: "ex. anglais, espagnol, allemand… (nom ou code)" },
      { key: "icon_id", label: "Icône de la matière", type: "icon-picker" },
    ],
  },
  {
    title: "Fonctionnalités",
    fields: [
      { key: "chapters_diagram", label: "Onglet Schéma dans les chapitres", type: "toggle" },
      { key: "has_calculator", label: "Onglet Calculatrice", type: "toggle" },
      { key: "has_converter", label: "Onglet Convertisseur", type: "toggle" },
      { key: "has_readings", label: "Onglet Lectures (livres)", type: "toggle" },
    ],
  },
  {
    title: "Notes",
    fields: [
      { key: "comments", label: "Commentaires", type: "textarea", rows: 3 },
      { key: "tests_comments", label: "Commentaires tests", type: "textarea", rows: 3 },
      { key: "teacher_notes", label: "Notes de la prof — comment elle teste & attentes", type: "textarea", rows: 4, placeholder: "Attentes de la matière : format des tests, style de notation, sujets favoris…" },
      { key: "attachements_id", label: "Pièces jointes", type: "attachments", attKind: "subjects" },
      { key: "ai_comments", label: "Commentaire IA", type: "ai-note", aiKind: "subject" },
    ],
  },
];

const CHAPTER_SECTIONS = [
  {
    title: "Chapitre",
    fields: [
      { key: "lesson_name", label: "Nom", type: "text", placeholder: "ex. Chapitre 1 — Limites" },
      { key: "lesson_description", label: "Description", type: "textarea", rows: 3 },
      { key: "raw_lessons", label: "Texte de la leçon — collez ou tapez le contenu", type: "textarea", rows: 8, placeholder: "Le contenu de la leçon : cours, notes de cours, extrait de manuel, thoughts…" },
      { key: "teacher_notes", label: "Notes de la prof — comment elle teste & attentes", type: "textarea", rows: 4, placeholder: "ex. Tests surtout en QCM sur les définitions, elle attend des démonstrations rigoureuses…" },
      { key: "subject_id", label: "Matière", type: "chips", optionsFrom: "subject_id" },
      { key: "tests_date", label: "Prochain test", type: "date" },
      { key: "session_date", label: "Date de séance", type: "date" },
      { key: "awaiting_evaluation", label: "En attente d'évaluation", type: "toggle" },
      { key: "parents_lessons_id", label: "Chapitres parents", type: "chips", optionsFrom: "chapter_id", multi: true, join: ",", excludeSelf: true },
      { key: "childs_lessons_id", label: "Chapitres enfants", type: "chips", optionsFrom: "chapter_id", multi: true, join: ",", excludeSelf: true },
      { key: "lesson_scope", label: "Type de leçon", type: "chips", options: [
        { value: "chapter", label: "Chapitre" },
        { value: "global", label: "Leçon globale (permanente)" },
      ] },
      { key: "is_method", label: "Est une méthode/ressource", type: "toggle" },
      { key: "is_yearly", label: "Annuel", type: "toggle" },
      { key: "is_book", label: "Lecture / livre — rangée dans l'onglet Lectures de la matière", type: "toggle" },
      { key: "methods", label: "Méthodes", type: "chips", optionsFrom: "methods_id", multi: true, json: true },
      { key: "review_plan", label: "Plan de révision", type: "info" },
      { key: "gaps", label: "Lacunes identifiées", type: "info" },
    ],
  },
  {
    title: "Contenu du cours",
    fields: [
      { key: "body", label: "Cours de la séance sélectionnée", type: "course-days", rows: 10, placeholder: "Le cours généré / rédigé…" },
      { key: "raw_recorded_lessons", label: "Leçons enregistrées brutes", type: "textarea", rows: 4 },
    ],
  },
  {
    title: "IA & tests",
    fields: [
      { key: "flashcards", label: "Flashcards", type: "info" },
      { key: "tests", label: "Tests & activités", type: "info" },
      { key: "tests_results", label: "Résultats des tests", type: "info" },
    ],
  },
  {
    title: "Liens",
    fields: [
      { key: "linked_files", label: "Fichiers joints", type: "attachments", attKind: "chapters" },
      { key: "linked_quizlets", label: "Quizlets liés", type: "lines", links: true, placeholder: "Une URL par ligne" },
      { key: "linked_websites", label: "Sites liés", type: "lines", links: true, placeholder: "Une URL par ligne" },
    ],
  },
  {
    title: "Notes",
    fields: [
      { key: "comments", label: "Commentaires", type: "textarea", rows: 3 },
      { key: "ai_comments", label: "Commentaire IA", type: "ai-note", aiKind: "chapter" },
    ],
  },
];

const PRIORITY_COLORS = { 1: "#6ee7a0", 2: "#8cecff", 3: "#fbbf24", 4: "#fb7185" };

// ================= Helpers =================
function parseMaybeJSON(v) {
  if (typeof v !== "string") return v;
  const t = v.trim();
  if (!t || (t[0] !== "[" && t[0] !== "{")) return v;
  try { return JSON.parse(t); } catch { return v; }
}

function validCourseDay(value) {
  const day = String(value || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "";
  const date = new Date(`${day}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day ? "" : day;
}

function parseCourseDays(raw, fallbackDate = "") {
  const parsed = parseMaybeJSON(raw);
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const entries = Object.entries(parsed);
    // "generated" = clé réservée au cours généré par l'IA, séparée des jours
    // datés (contenu importé / rédigé à la main).
    if (entries.some(([key]) => validCourseDay(key)) || typeof parsed.legacy === "string" || typeof parsed.generated === "string") {
      const days = {};
      for (const [key, content] of entries) {
        const date = validCourseDay(key);
        if (date && content != null) days[date] = typeof content === "string" ? content : JSON.stringify(content);
      }
      if (typeof parsed.legacy === "string" && parsed.legacy.trim()) days.legacy = parsed.legacy;
      if (typeof parsed.generated === "string" && parsed.generated.trim()) days.generated = parsed.generated;
      return days;
    }
  }
  const text = raw == null ? "" : String(raw);
  return text.trim() ? { [validCourseDay(fallbackDate) || "legacy"]: text } : {};
}

function serializeCourseDays(days) {
  const entries = Object.entries(days || {}).filter(([, content]) => String(content ?? "").trim());
  return entries.length ? JSON.stringify(Object.fromEntries(entries)) : "";
}

function courseDayForEdit(days, sessionDate = "") {
  const selected = validCourseDay(sessionDate);
  if (selected && days[selected] !== undefined) return selected;
  return Object.keys(days).filter(validCourseDay).sort().at(-1) || (days.legacy ? "legacy" : "");
}

function toLines(v) {
  const p = parseMaybeJSON(v);
  if (Array.isArray(p)) return p.join("\n");
  return v ?? "";
}

function fromLines(v) {
  const lines = String(v ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
  return lines.length ? JSON.stringify(lines) : "";
}

function toLocalInput(iso) {
  if (!iso) return "";
  const d = taskDate(iso);
  if (isNaN(d)) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fromLocalInput(v) {
  if (!v) return "";
  const d = new Date(v);
  return isNaN(d) ? "" : d.toISOString();
}

function dayKeyOf(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ---------- Jours fériés français (calculés) ----------
// Dates fixes + fêtes mobiles grégoriennes (dimanche de Pâques par
// l'algorithme de Gauss, puis offsets en jours).
function easterSunday(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}
const FR_HOLIDAY_FIXED = new Set(["1-1", "5-1", "5-8", "7-14", "8-15", "11-1", "11-11", "12-25"]);
function isFrenchHoliday(y, m, d) {
  if (FR_HOLIDAY_FIXED.has(`${m}-${d}`)) return true;
  const e = easterSunday(y);
  const easter = new Date(Date.UTC(y, e.month - 1, e.day));
  // Pâques, Lundi de Pâques, Ascension, Lundi de Pentecôte.
  for (const off of [0, 1, 39, 50]) {
    const t = new Date(easter.getTime() + off * 86400000);
    if (t.getUTCMonth() + 1 === m && t.getUTCDate() === d) return true;
  }
  return false;
}

// Exclusions de récurrence — additional_data.recurrence.skip :
//   weekend      → sam/dim exclus
//   holidays     → jours fériés français exclus
//   course_days  → weekdays « getDay() » résolus depuis l'emploi du temps
//                  au moment de la saisie (comme le preset « Jours de cours »)
function recurrenceExcluded(rec, d) {
  const skip = rec?.skip;
  if (!skip || typeof skip !== "object") return false;
  if (Array.isArray(skip.ed_break_dates) && skip.ed_break_dates.map(String).includes(dayKeyOf(d))) return true;
  const wd = d.getDay();
  if (skip.weekend && (wd === 0 || wd === 6)) return true;
  if (skip.holidays && isFrenchHoliday(d.getFullYear(), d.getMonth() + 1, d.getDate())) return true;
  const cd = Array.isArray(skip.course_days) ? skip.course_days.map(Number) : [];
  return cd.length > 0 && cd.includes(wd);
}

// Does a recurrence occur on date `d` (local Date)? Shared by the day filter,
// the agenda view and the heatmap expansion.
function occursOnDate(rec, freq, anchor, d) {
  if (dayKeyOf(d) < dayKeyOf(anchor)) return false; // before the recurrence start
  let match;
  if (freq === "daily") {
    match = true;
  } else if (freq === "weekly") {
    const days = Array.isArray(rec?.days) && rec.days.length ? rec.days.map(Number) : [anchor.getDay()];
    match = days.includes(d.getDay());
  } else if (freq === "monthly") {
    const doms = Array.isArray(rec?.doms) && rec.doms.length ? rec.doms.map(Number) : [rec?.dom || anchor.getDate()];
    const dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    match = doms.some((dom) => d.getDate() === Math.min(dom, dim));
  } else if (freq === "yearly") {
    const mo = rec?.month || anchor.getMonth() + 1;
    const dy = rec?.day || anchor.getDate();
    const dim = new Date(d.getFullYear(), mo, 0).getDate();
    match = d.getMonth() + 1 === mo && d.getDate() === Math.min(dy, dim);
  } else {
    match = dayKeyOf(anchor) === dayKeyOf(d); // custom / unknown → anchor day only
  }
  return match && !recurrenceExcluded(rec, d);
}

function recurrenceParts(row) {
  const ad = parseMaybeJSON(row.additional_data);
  const rec = ad?.recurrence && typeof ad.recurrence === "object" && !Array.isArray(ad.recurrence) ? ad.recurrence : null;
  const freq = rec?.freq || row.frequency || "custom";
  const anchor = row.remind_date ? taskDate(row.remind_date) : null;
  return { rec, freq, anchor: anchor && !isNaN(anchor) ? anchor : null };
}

// Does this row occur on the given "YYYY-MM-DD"? Repeat rows expand their
// structured recurrence (additional_data.recurrence); everything else matches
// its remind_date day. Local dates, consistent with the rest of the UI.
function rowOccursOn(row, table, dayKey) {
  if (!table.includes("repeat")) {
    return taskDay(row.remind_date) === dayKey;
  }
  const { rec, freq, anchor } = recurrenceParts(row);
  if (!anchor) return freq === "daily";
  return occursOnDate(rec, freq, anchor, new Date(`${dayKey}T12:00:00`));
}

// All "YYYY-MM-DD" keys a row occurs on within [winStart, winEnd] (Date bounds,
// inclusive). Non-repeat rows return their single remind_date; repeat rows are
// expanded day-by-day. Falls back to the anchor day when nothing matches.
function occurrenceDaysInWindow(row, table, winStart, winEnd) {
  const startKey = dayKeyOf(winStart);
  const endKey = dayKeyOf(winEnd);
  if (!table.includes("repeat")) {
    const k = taskDay(row.remind_date);
    return /^\d{4}-\d{2}-\d{2}$/.test(k) ? [k] : [];
  }
  const { rec, freq, anchor } = recurrenceParts(row);
  if (!anchor) return [];
  const keys = [];
  for (let d = new Date(winStart); d <= winEnd; d.setDate(d.getDate() + 1)) {
    if (occursOnDate(rec, freq, anchor, d)) keys.push(dayKeyOf(d));
  }
  if (!keys.length) keys.push(dayKeyOf(anchor));
  return keys;
}

function dueBucket(iso) {
  if (!iso) return "nodate";
  const d = taskDate(iso);
  if (isNaN(d)) return "nodate";
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startTomorrow = new Date(startToday); startTomorrow.setDate(startTomorrow.getDate() + 1);
  // « Cette semaine » = lundi → dimanche : borne = lundi prochain 00:00.
  const dow = (now.getDay() + 6) % 7; // 0 = lundi … 6 = dimanche
  const startWeek = new Date(startToday);
  startWeek.setDate(startToday.getDate() + (7 - dow));
  if (d < startToday) return "overdue";
  if (d < startTomorrow) return "today";
  if (d < startWeek) return "week";
  return "later";
}

const GROUP_DEFS = [
  ["overdue", "En retard"], ["today", "Aujourd'hui"], ["week", "Cette semaine"],
  ["later", "Plus tard"], ["nodate", "Sans date"], ["done", "Terminées"],
];

// ================= Group / sort controls =================
const GROUP_BY_OPTIONS = [
  ["due", "Échéance"], ["subject", "Matière"], ["priority", "Priorité"],
  ["label", "Étiquette"], ["type", "Type"], ["path", "Dossier"], ["none", "Aucun"],
];
const SORT_BY_OPTIONS = [
  ["date", "Date"], ["priority", "Priorité"], ["title", "Titre"], ["recent", "Récent"],
];
// Sens par défaut de chaque tri : échéance et titre → croissant, priorité et
// récent → décroissant.
const SORT_DEFAULT_DIR = { date: 1, priority: -1, title: 1, recent: -1 };
const GROUP_FIELD_BY_KEY = { due: "remind_date", subject: "subject_id", priority: "priority_id", label: "labels_id", type: "type_id", path: "path" };

function availableTaskGroupOptions() {
  return GROUP_BY_OPTIONS.filter(([key]) => !GROUP_FIELD_BY_KEY[key] || isTaskFieldVisible(GROUP_FIELD_BY_KEY[key]));
}
function availableTaskSortOptions() {
  return SORT_BY_OPTIONS.filter(([key]) => key === "date" ? isTaskFieldVisible("remind_date") : key !== "priority" || isTaskFieldVisible("priority_id"));
}

function persistGroupSort() {
  try {
    localStorage.setItem("ws_groupBy", state.groupBy);
    localStorage.setItem("ws_sortBy", state.sortBy);
    localStorage.setItem("ws_sortDir", state.sortDir === 1 ? "asc" : "desc");
  } catch { /* private mode */ }
}

// Grouping key for attribute modes — returns {key,label,color} or null.
function attrGroupOf({ row }) {
  const id = (v) => Number(v) || 0;
  switch (state.groupBy) {
    case "subject": {
      const sid = id(row.subject_id);
      return { key: `s${sid}`, label: sid ? subjectName(sid) : "Sans matière" };
    }
    case "priority": {
      const pid = id(row.priority_id);
      const r = lookupRow("priorities", "priority_id", pid);
      return { key: `p${pid}`, label: r?.name || (pid ? `Priorité ${pid}` : "Sans priorité"), color: r?.color || PRIORITY_COLORS[pid] || "" };
    }
    case "label": {
      const lid = id(row.labels_id);
      const r = lookupRow("labels", "label_id", lid);
      return { key: `l${lid}`, label: r?.name || (lid ? `Étiquette ${lid}` : "Sans étiquette"), color: r?.color || "" };
    }
    case "type": {
      const tid = id(row.type_id);
      const r = lookupRow("types", "type_id", tid);
      return { key: `t${tid}`, label: r?.name || (tid ? `Type ${tid}` : "Sans type"), color: r?.color || "" };
    }
    case "path": {
      const p = row.path || "/";
      const f = p !== "/" ? (state.meta.folders || []).find((x) => x.path === p) : null;
      return { key: `d${p}`, label: f?.name || (p === "/" ? "Racine" : p) };
    }
    default:
      return null;
  }
}

// Sort key for an item — occKey (agenda occurrence day) wins over remind_date.
function sortKeyOf(it) {
  if (it.occKey) return it.occKey;
  const iso = it.row.next_date || it.row.remind_date;
  if (!iso) return null;
  const t = taskDate(iso).getTime();
  return isNaN(t) ? null : t;
}

function compareItems(a, b) {
  const ra = a.row, rb = b.row;
  let c = 0;
  switch (state.sortBy) {
    case "priority":
      c = (Number(ra.priority_id) || 0) - (Number(rb.priority_id) || 0);
      break;
    case "title":
      c = String(ra.title || "").localeCompare(String(rb.title || ""), "fr", { sensitivity: "base" });
      break;
    case "recent":
      c = (Number(ra.task_id) || 0) - (Number(rb.task_id) || 0);
      break;
    default: { // date — items without a date always sink to the bottom
      const da = sortKeyOf(a), db = sortKeyOf(b);
      if (da == null && db == null) c = 0;
      else if (da == null) return 1;
      else if (db == null) return -1;
      else c = da - db;
    }
  }
  if (c === 0) c = (Number(ra.task_id) || 0) - (Number(rb.task_id) || 0);
  return state.sortDir === 1 ? c < 0 : c > 0;
}

// Generic grouper used by renderTaskGroups: returns ordered [{key,label,color,items}].
function groupItems(rows, view) {
  // « Après-cours » n'est jamais regroupé par échéance (retard / aujourd'hui
  // / cette semaine…) — c'est une file « à faire après les cours », triée
  // simplement. Les regroupements par attribut choisis restent possibles.
  const mode = view === "afterclass" && state.groupBy === "due" ? "none" : state.groupBy;
  const groups = new Map();
  const push = (key, label, color, item) => {
    if (!groups.has(key)) groups.set(key, { key, label, color: color || "", items: [] });
    groups.get(key).items.push(item);
  };

  if (mode === "none") {
    return [{ key: "all", label: "", color: "", items: rows.slice().sort(compareItems) }];
  }

  if (["subject", "priority", "label", "type", "path"].includes(mode)) {
    for (const it of rows) {
      const g = attrGroupOf(it) || { key: "none", label: "Sans catégorie" };
      push(g.key, g.label, g.color, it);
    }
    // Alphabetical, "Sans …" last
    return [...groups.values()].sort((a, b) => {
      const ea = /^Sans|^Racine/.test(a.label), eb = /^Sans|^Racine/.test(b.label);
      if (ea !== eb) return ea ? 1 : -1;
      return a.label.localeCompare(b.label, "fr", { sensitivity: "base" });
    });
  }

  // mode === "due" — echeance buckets (recurring keeps its kind:frequency
  // buckets, trash keeps a single bucket, like before)
  if (view === "trash") {
    for (const it of rows) push("trash", "Supprimés récemment", "", it);
    return [{ key: "trash", label: "Supprimés récemment", color: "", items: rows.slice().sort(compareItems) }];
  }
  if (view === "recurring") {
    for (const it of rows) {
      const kind = tableKind(it.table);
      push(`${kind}:${it.row.frequency || "custom"}`, "", "", it);
    }
    return [...groups.values()].sort((a, b) => a.key.localeCompare(b.key)).map((g) => {
      g.label = `${g.key.startsWith("event:") ? "Événements" : "Tâches"} · ${g.key.split(":")[1]}`;
      g.items.sort(compareItems);
      return g;
    }).filter((g) => g.items.length);
  }
  for (const it of rows) {
    const { row } = it;
    const isRepRow = it.table.includes("repeat");
    // Repeat rows are never globally "done" — bucket by their next pending
    // occurrence instead of the (possibly old) remind_date anchor.
    const bucket = !isRepRow && row.is_done ? "done" : dueBucket(isRepRow ? (row.next_date || row.remind_date) : row.remind_date);
    push(bucket, "", "", it);
  }
  const order = GROUP_DEFS.map(([k]) => k);
  return order.filter((k) => groups.has(k)).map((k) => {
    const g = groups.get(k);
    g.label = GROUP_DEFS.find(([x]) => x === k)?.[1] || k;
    g.items.sort(compareItems);
    return g;
  }).filter((g) => g.items.length);
}

function fmtFilterDay(key) {
  const d = new Date(`${key}T12:00:00`);
  if (isNaN(d)) return key;
  return d.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
}

function fmtDate(iso) {
  if (!iso) return "";
  const d = taskDate(iso);
  if (isNaN(d)) return "";
  const now = new Date();
  const tomorrow = new Date(now); tomorrow.setDate(tomorrow.getDate() + 1);
  const time = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? "" : " · " + d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return `Aujourd’hui${time}`;
  if (d.toDateString() === tomorrow.toDateString()) return `Demain${time}`;
  return d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" }) + time;
}

// Estimated work time stored as whole minutes (may exceed 60).
function fmtDur(mins) {
  const m = Math.round(Number(mins) || 0);
  if (m <= 0) return "";
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r}min`;
  return r ? `${h}h${pad2(r)}` : `${h}h`;
}
const pad2 = (n) => String(n).padStart(2, "0");

// Duration quick-filter buckets (minutes).
const DUR_FILTERS = {
  "": () => true,
  has: (m) => m > 0,
  none: (m) => !(m > 0),
  le30: (m) => m > 0 && m <= 30,
  m30_90: (m) => m > 30 && m <= 90,
  gt90: (m) => m > 90,
};
function durMatch(row) {
  return (DUR_FILTERS[state.durFilter] || DUR_FILTERS[""])(Number(row?.duration) || 0);
}

function flagOn(v) {
  return v === true || Number(v) === 1 || v === "1" || v === "true";
}

function subjectOfChapter(chapter) {
  return state.subjects.find((x) => String(x.subject_id) === String(chapter?.subject_id)) || null;
}

// ---- Subject icon library (account-assets/subject-icons/NNN.svg) ----
// Transparent-bg glyphs: 58 deduplicated icons + school-subject icons.
// Old duplicate icon_ids (59-348) resolve through SUBJECT_ICON_CANON.
function subjectIconId(raw) {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (!digits) return "";
  const n = Number(digits);
  if (n < 1 || n > SUBJECT_ICON_MAX) return "";
  return SUBJECT_ICON_CANON[n] || String(n).padStart(3, "0");
}
function subjectIconURL(id) {
  return `${window.__ACCOUNT_BASE_PATH__ || ""}/assets/subject-icons/${id}.svg`;
}
function subjectIconHTML(s, cls = "ws-subject-initial") {
  const id = subjectIconId(s?.icon_id);
  if (id) return `<img class="${cls} ws-subject-icon-img" src="${subjectIconURL(id)}" alt="" loading="lazy">`;
  return `<span class="${cls}">${esc((s?.subject_name || "?").trim().charAt(0).toUpperCase())}</span>`;
}

function subjectName(id) {
  const s = state.subjects.find((x) => String(x.subject_id) === String(id));
  return s?.subject_name || "";
}
function chapterName(id) {
  const c = state.chapters.find((x) => String(x.lesson_id) === String(id));
  return c?.lesson_name || "";
}
function lookupName(key, idKey, id) {
  const row = (state.meta[key] || []).find((r) => String(r[idKey]) === String(id));
  return row?.name || "";
}
function lookupRow(key, idKey, id) {
  return (state.meta[key] || []).find((r) => String(r[idKey]) === String(id));
}
function jsonCount(v) {
  const p = parseMaybeJSON(v);
  return Array.isArray(p) ? p.length : 0;
}
// Quick attribute filter — set by clicking a chip on a task row.
function attrFilterMatch(row) {
  const f = state.attrFilter;
  if (!f) return true;
  return String(row[f.field] ?? "") === String(f.value);
}

// ================= Date-picker heatmap =================
// Task density per day, fed to the Lumaris calendar picker.
// Non-recurring undone tasks/events count once on their remind_date.
// Recurring rows are expanded into occurrences (daily/weekly/monthly/yearly
// from their remind_date anchor) over a ±2-year window; "custom" frequencies
// only count on their anchor day since no schedule engine exists.
const HEAT_WINDOW_DAYS = 730;

function buildDayHeat() {
  // Day → { n: task count, m: estimated minutes } — the picker colors days by
  // workload (count + duration), not just headcount.
  const counts = new Map();
  const bump = (key, mins = 0) => {
    const e = counts.get(key) || { n: 0, m: 0 };
    e.n += 1;
    e.m += Math.max(0, Number(mins) || 0);
    counts.set(key, e);
  };
  const p2 = (n) => String(n).padStart(2, "0");
  const localKey = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  const addDate = (d, mins = 0) => { const k = localKey(d); bump(k, mins); };
  const add = (iso, mins = 0) => {
    const d = taskDay(iso);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) bump(d, mins);
  };
  for (const t of ["tasks", "events"]) {
    for (const r of state.tables[t] || []) {
      if (r?.remind_date && !r.is_done) add(r.remind_date, r.duration);
    }
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const start = new Date(today); start.setDate(start.getDate() - HEAT_WINDOW_DAYS);
  const end = new Date(today); end.setDate(end.getDate() + HEAT_WINDOW_DAYS);

  const expandRepeat = (r) => {
    const anchor = r?.remind_date ? taskDate(r.remind_date) : null;
    if (!anchor || isNaN(anchor)) { if (r?.remind_date) add(r.remind_date, r.duration); return; }
    anchor.setHours(0, 0, 0, 0);
    const included = periodRangeData(r.periods).ranges;
    const excluded = periodRangeData(r.excludes_periods).ranges;
    const addOccurrence = (date) => {
      const key = localKey(date);
      if (included.length && !included.some((range) => key >= range.start && key <= range.end)) return;
      if (excluded.some((range) => key >= range.start && key <= range.end)) return;
      addDate(date, r.duration);
    };

    // Structured recurrence from additional_data.recurrence when available.
    const ad = parseMaybeJSON(r.additional_data);
    const rec = ad?.recurrence && typeof ad.recurrence === "object" && !Array.isArray(ad.recurrence) ? ad.recurrence : null;
    const freq = rec?.freq || String(r.frequency || "custom");
    if (freq === "custom" || !freq) { addOccurrence(anchor); return; }

    if (freq === "daily") {
      for (let d = new Date(anchor); d <= end; d.setDate(d.getDate() + 1)) {
        if (d >= start) addOccurrence(d);
      }
      return;
    }
    if (freq === "weekly") {
      // Structured days[] (getDay() 0=dim) or fallback: anchor weekday.
      const days = Array.isArray(rec?.days) && rec.days.length
        ? new Set(rec.days.map(Number))
        : new Set([anchor.getDay()]);
      for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
        if (d >= anchor && days.has(d.getDay())) addOccurrence(d);
      }
      return;
    }
    if (freq === "monthly") {
      const dom = rec?.dom || anchor.getDate();
      const d = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
      while (d <= end) {
        const dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
        const day = Math.min(dom, dim);
        const occ = new Date(d.getFullYear(), d.getMonth(), day);
        if (occ >= anchor && occ >= start && occ <= end) addOccurrence(occ);
        d.setMonth(d.getMonth() + 1);
      }
      return;
    }
    if (freq === "yearly") {
      const mo = rec?.month || anchor.getMonth() + 1;
      const dy = rec?.day || anchor.getDate();
      for (let y = anchor.getFullYear(); y <= end.getFullYear() + 1; y++) {
        const dim = new Date(y, mo, 0).getDate();
        const occ = new Date(y, mo - 1, Math.min(dy, dim));
        if (occ >= anchor && occ >= start && occ <= end) addOccurrence(occ);
      }
    }
  };
  for (const t of ["repeat_tasks", "repeat_events"]) {
    for (const r of state.tables[t] || []) expandRepeat(r);
  }
  return counts;
}

// ================= Loading =================
async function loadAll() {
  try {
    // Templates ride along in the same Promise.all so the whole boot is a
    // single loading screen — no second overlay after the first render.
    const [tasksResp, subjectsResp, metaResp, tplResp] = await Promise.all([
      apiTasks("list", { tables: ALL_TABLES, today: dayKeyOf(new Date()) }),
      apiSubjects("list", { all_chapters: true }),
      apiTasks("meta", {}),
      apiTasks("templates", {}).catch(() => null),
    ]);
    state.tables = tasksResp?.tables || {};
    for (const rows of Object.values(state.tables)) {
      for (const row of rows) {
        if (row.is_done != null) row.is_done = taskDone(row.is_done);
      }
    }
    state.subjects = subjectsResp?.subjects || [];
    state.chapters = subjectsResp?.chapters || [];
    state.trashChapters = subjectsResp?.trash_chapters || [];
    setKnownSubjects(state.subjects.map((s) => s.subject_name));
    state.meta = metaResp?.meta || {};
    state.templates = { task: [], subject: [], chapter: [] };
    for (const t of tplResp?.templates || []) {
      if (state.templates[t.kind]) state.templates[t.kind].push(t);
    }
    setDayHeat(buildDayHeat());
    renderAll();
    settleBoot();
    if (state.selected) refreshSelected();
  } catch (e) {
    settleBoot();
    toast(e.message || "Échec du chargement des données");
  }
}

function renderAll() {
  renderChrome();
  renderStats();
  renderContent();
  const detail = state.view === "chapter" ? state.currentChapter
    : state.view === "subject" ? [state.currentSubject?.subject_id, state.subjectTab]
    : state.view === "subjects" ? state.subjectsView : "";
  revealPanel($("#listPane"), state.view + ":" + detail);
}

function renderChrome() {
  const titles = {
    subjects: "Matières",
    mindmap: "Cartes mentales", diagram: "Schémas animés",
    subject: state.currentSubject?.subject_name || "Matière",
    chapter: state.chapters.find((c) => String(c.lesson_id) === String(state.currentChapter))?.lesson_name || "Chapitre",
    timetable: "Emploi du temps", notes: "Notes",
    all: "Toutes", recurring: "Récurrentes", events: "Événements", afterclass: "Après-cours", trash: "Corbeille",
    "subject-trash": "Corbeille",
  };
  const viewKey = state.view === "subjects" && ["mindmap", "diagram"].includes(state.subjectsView) ? state.subjectsView : state.view;
  $("#pageTitle").textContent = titles[viewKey] || "Workspace";

  // Top-level section tabs (Tasks | Subjects)
  document.querySelectorAll("#sectionTabs .ws-seg").forEach((b) => {
    b.dataset.active = b.dataset.section === section() ? "true" : "false";
  });
  // Task sub-tabs
  const taskTabs = $("#taskTabs");
  const isTasks = section() === "tasks";
  taskTabs.hidden = !isTasks;
  // Subject sub-tabs — shown on the subjects list and its trash view.
  const subjectTabs = $("#subjectTabs");
  const showSubjectTabs = section() === "subjects" && (state.view === "subjects" || state.view === "subject-trash");
  subjectTabs.hidden = !showSubjectTabs;
  if (showSubjectTabs) {
    const activeView = state.view === "subject-trash" ? "trash" : (state.subjectsView === "trash" ? "all" : state.subjectsView);
    subjectTabs.querySelectorAll(".ws-seg").forEach((b) => {
      b.dataset.active = b.dataset.subjectView === activeView ? "true" : "false";
    });
  }
  // Outils de la matière ouverte (Chapitres / Lectures / Calculatrice…) —
  // peuplés par renderSubjectDetail, visibles uniquement sur cette vue.
  const toolTabs = $("#subjectToolTabs");
  if (toolTabs) toolTabs.hidden = !(section() === "subjects" && state.view === "subject");
  // Templates / search / new button are task-subject only
  const isTimetable = section() === "timetable";
  const isNotes = section() === "notes";
  $("#templateMenu").style.display = isTimetable || isNotes || state.view === "subject-trash" || (state.view === "subjects" && state.subjectsView !== "all") ? "none" : "";
  $(".ws-search").style.display = isTimetable ? "none" : "";
  const dayBtn = document.querySelector(".ws-dayfilter");
  // « Après-cours » est déjà filtré par after_class — le filtre jour n'a pas de sens.
  if (dayBtn) dayBtn.style.display = section() === "tasks" && state.view !== "afterclass" ? "" : "none";
  const gsControls = document.querySelector(".ws-gs-controls");
  if (gsControls) gsControls.style.display = isTasks ? "" : "none";
  const dayLbl = $("#dayFilterLabel");
  if (dayLbl) {
    dayLbl.textContent = state.dayFilter ? fmtFilterDay(state.dayFilter) : "Jour";
    $("#dayFilterBtn")?.classList.toggle("is-active", !!state.dayFilter);
  }
  updateAttrFilterBtn();
  if (isTasks) {
    taskTabs.querySelectorAll(".ws-seg").forEach((b) => {
      b.dataset.active = b.dataset.view === state.view ? "true" : "false";
    });
  }

  for (const tab of document.querySelectorAll(".ws-toolbar-nav [role=tablist] .ws-seg")) {
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", tab.dataset.active);
  }

  // Template menu — button shows the selected template name, ✎/🗑 appear with it
  const kind = templateKind();
  const tplList = state.templates[kind] || [];
  const cur = state.template ? tplList.find((t) => t.template_id === state.template.template_id) : null;
  if (state.template && !cur) state.template = null; // stale selection from another kind/view
  const tplBtn = $("#templateSelect");
  tplBtn.textContent = cur ? cur.name : "Modèles";
  tplBtn.classList.toggle("has-sel", !!cur);
  $("#templateEdit").hidden = !cur;
  $("#templateDel").hidden = !cur;
  const tplListEl = $("#templateList");
  tplListEl.innerHTML = tplList.length
    ? tplList.map((t) => `
      <button class="ws-tpl-item ${cur && cur.template_id === t.template_id ? "sel" : ""}" type="button" data-tpl="${t.template_id}">
        <span class="ws-tpl-item-name">${esc(t.name)}</span>
        <span class="ws-tpl-item-kind">${esc(t.kind === "task" ? "tâche" : t.kind === "subject" ? "matière" : "chapitre")}</span>
      </button>`).join("")
    : `<div class="ws-tpl-empty">Pas encore de modèles ${esc(kind === "task" ? "de tâches" : kind === "subject" ? "de matières" : "de chapitres")}</div>`;

  // Breadcrumb for subject/chapter drill-down
  const bc = $("#breadcrumb");
  const openChapter = state.view === "chapter" ? state.chapters.find((c) => String(c.lesson_id) === String(state.currentChapter)) : null;
  const bcSubject = openChapter ? state.subjects.find((x) => String(x.subject_id) === String(openChapter.subject_id)) : null;
  if ((state.view === "subject" && state.currentSubject) || (state.view === "chapter" && openChapter)) {
    bc.hidden = false;
    const subjName = state.view === "subject" ? (state.currentSubject.subject_name || "Matière") : (bcSubject?.subject_name || "Matière");
    bc.innerHTML = `
      <button class="ws-crumb" type="button" data-nav="subjects">Matières</button>
      <span class="ws-crumb-sep">/</span>
      ${state.view === "chapter" ? `<button class="ws-crumb" type="button" data-nav="subject">${esc(subjName)}</button><span class="ws-crumb-sep">/</span>` : ""}
      <span class="ws-crumb-current">${esc(state.view === "subject" ? subjName : (openChapter.lesson_name || "Chapitre"))}</span>`;
    bc.querySelector('[data-nav="subjects"]').addEventListener("click", () => {
      state.view = "subjects"; state.currentSubject = null; state.currentChapter = null; closeDetail(); renderAll();
    });
    bc.querySelector('[data-nav="subject"]')?.addEventListener("click", () => {
      if (!bcSubject) return;
      state.currentSubject = bcSubject; state.view = "subject"; state.currentChapter = null; closeDetail(); renderAll();
    });
  } else {
    bc.hidden = true;
  }

  // Contextual primary actions visibility
  $("#newBtn").textContent = state.view === "subject" ? "+ Chapitre" : state.view === "chapter" ? "+ Tâche" : state.view === "subjects" ? "+ Matière" : "+ Nouveau";
  const newHidden = ["trash", "subject-trash", "timetable", "notes"].includes(state.view);
  $("#newBtn").style.display = newHidden ? "none" : "";
  const ng = $("#newGroup");
  if (ng) ng.style.display = newHidden ? "none" : "";
}

// ================= Stats =================
function renderStats() {
  const tasks = state.tables.tasks || [];
  const pending = tasks.filter((t) => !t.is_done);
  const today = pending.filter((t) => dueBucket(t.remind_date) === "today").length;
  const overdue = pending.filter((t) => dueBucket(t.remind_date) === "overdue").length;
  const trash = (state.tables.trash_tasks || []).length + (state.tables.trash_events || []).length;
  let html;
  if (state.view === "timetable") {
    const stats = edtStats();
    html = stats || [["…", "emploi du temps"]];
  } else if (state.view === "notes") {
    html = notesStats() || [["…", "notes"]];
  } else if (state.view === "subjects") {
    const chapters = state.chapters.length;
    html = [[state.subjects.length, "matières"], [chapters, "chapitres"]];
  } else if (state.view === "subject" && state.currentSubject) {
    const chs = chaptersOf(state.currentSubject.subject_id);
    html = [[chs.length, "chapitres"], [chs.filter((c) => c.body).length, "avec cours"]];
  } else if (state.view === "chapter") {
    const ch = state.chapters.find((c) => String(c.lesson_id) === String(state.currentChapter));
    const linked = ch ? ACTIVE_TASK_TABLES.reduce((n, t) => n + (state.tables[t] || []).filter((r) => Number(r.chapter_id) === Number(ch.lesson_id)).length, 0) : 0;
    html = ch ? [[linked, "tâches liées"], [ch.tests_date ? `test ${String(ch.tests_date).slice(0, 10)}` : "—", "prochain test"]] : [[0, "chapitre"]];
  } else if (state.view === "subject-trash") {
    html = [[state.trashChapters.length, "chapitres à la corbeille"]];
  } else {
    const repeatRows = [...(state.tables.repeat_tasks || []), ...(state.tables.repeat_events || [])];
    const todayKey = dayKeyOf(new Date());
    const repsPending = repeatRows.filter((r) => r.next_date);
    const repToday = repsPending.filter((r) => r.next_date === todayKey).length;
    const repOverdue = repsPending.filter((r) => r.next_date < todayKey).length;
    html = [[pending.length + repsPending.length, "à faire"], [today + repToday, "aujourd'hui"], [overdue + repOverdue, "en retard"], [repeatRows.length, "récurrentes"], [trash, "corbeille"]];
  }
  $("#statsBar").innerHTML = html.map(([n, l]) => `<span class="ws-stat"><b>${n}</b>${l}</span>`).join("");
}

// ================= Content router =================
function renderContent() {
  $("#taskGroups").innerHTML = "";
  const subjVisualView = state.view === "subjects" && ["mindmap", "diagram"].includes(state.subjectsView);
  $("#subjectGrid").hidden = state.view !== "subjects" || subjVisualView;
  $("#timetableView").hidden = state.view !== "timetable";
  $("#notesView").hidden = state.view !== "notes";
  if (state.view === "timetable") {
    $("#emptyState").hidden = true;
    return renderTimetable();
  }
  if (state.view === "notes") {
    $("#emptyState").hidden = true;
    return renderNotes(state.q);
  }
  if (state.view === "subjects") {
    if (state.subjectsView === "mindmap") return renderSubjectsVisuals("mindmap");
    if (state.subjectsView === "diagram") return renderSubjectsVisuals("diagram");
    return renderSubjects();
  }
  if (state.view === "subject") return renderSubjectDetail();
  if (state.view === "chapter") return renderChapterPage();
  if (state.view === "subject-trash") return renderSubjectTrash();
  return renderTaskGroups();
}

function matchesQText(...vals) {
  if (!state.q) return true;
  const q = state.q.toLowerCase();
  return vals.some((v) => String(v ?? "").toLowerCase().includes(q));
}

// ================= Subjects =================
function chaptersOf(subjectId) {
  return state.chapters.filter((c) => String(c.subject_id) === String(subjectId));
}

// Subjects section sub-views — every chapter's mind maps / animated diagrams
// across ALL subjects, gallery-style rows (same look as the modal gallery).
function renderSubjectsVisuals(kind) {
  const host = $("#taskGroups");
  const isMap = kind === "mindmap";
  const icon = isMap ? uiIcon("brain", 18) : uiIcon("sparkles", 18);
  const label = isMap ? "cartes mentales" : "schémas animés";
  const chapters = state.chapters.filter((c) => {
    const p = parseMaybeJSON(isMap ? c.mind_card : c.diagram);
    if (!p || typeof p !== "object" || !Object.keys(p).length) return false;
    const s = state.subjects.find((x) => String(x.subject_id) === String(c.subject_id));
    return matchesQText(c.lesson_name, c.lesson_description, s?.subject_name);
  }).slice().sort((a, b) => {
    const sa = subjectName(a.subject_id) || "", sb = subjectName(b.subject_id) || "";
    return sa.localeCompare(sb, "fr") || String(a.lesson_name || "").localeCompare(String(b.lesson_name || ""), "fr");
  });

  if (!chapters.length) {
    host.innerHTML = "";
    return showEmpty(isMap ? "Aucune carte mentale" : "Aucun schéma animé",
      `Génère d'abord un cours — les ${label} apparaîtront ici.`);
  }

  host.innerHTML = `
    <div class="ws-group">
      <div class="ws-group-head"><span>${isMap ? "Cartes mentales" : "Schémas animés"}</span><span class="ws-group-count">${chapters.length}</span></div>
      <p class="ws-tools-hint">Tous les ${label} générés depuis les cours — clique pour ouvrir.</p>
      <div class="ws-group-items cv-gallery-list">
        ${chapters.map((c) => {
          const spec = parseMaybeJSON(isMap ? c.mind_card : c.diagram);
          let vTitle = "";
          if (spec && typeof spec === "object") {
            vTitle = (spec.type === "root" && spec.title) || "";
            if (!vTitle) {
              const first = Array.isArray(spec.nodes) ? spec.nodes.find((n) => n?.title) : null;
              vTitle = first?.title || "";
            }
          }
          const sName = subjectName(c.subject_id);
          const sub = [sName, c.lesson_name && c.lesson_name !== vTitle ? c.lesson_name : ""].filter(Boolean).join(" · ");
          return `
          <button class="cv-gallery-item" type="button" data-vis-ch="${c.lesson_id}" data-vis-kind="${kind}">
            <span class="cv-gallery-icon">${icon}</span>
            <span class="cv-gallery-text">
              <span class="cv-gallery-title">${esc(vTitle || c.lesson_name || "Sans titre")}</span>
              ${sub ? `<span class="cv-gallery-sub">${esc(sub)}</span>` : ""}
            </span>
            <span class="cv-gallery-go">→</span>
          </button>`;
        }).join("")}
      </div>
    </div>`;

  host.querySelectorAll("[data-vis-ch]").forEach((b) => {
    b.addEventListener("click", () => {
      const c = state.chapters.find((x) => String(x.lesson_id) === b.dataset.visCh);
      if (!c) return;
      if (b.dataset.visKind === "mindmap") openMindMap(c); else openChapterDiagram(c);
    });
  });
}

function renderSubjects() {
  const grid = $("#subjectGrid");
  const list = state.subjects.filter((s) => matchesQText(s.subject_name, s.ed_subject_code, s.ed_subject_name));
  const synthesisCard = `
    <button class="ws-subject-card ws-synthesis-card" type="button" data-global-synthesis>
      <div class="ws-subject-top">
        <span class="ws-subject-initial">${uiIcon("refresh", 18)}</span>
        <div class="ws-subject-head">
          <span class="ws-subject-name">Révision globale</span>
          <span class="ws-chip ws-chip-subject">Synthèse</span>
        </div>
      </div>
      <div class="ws-subject-ed">Revoir les cours datés de toutes les matières avec des exercices rapides ou des flashcards.</div>
      <div class="ws-subject-foot"><span class="ws-chip">Rappel actif</span><span class="ws-chip">Période au choix</span></div>
    </button>`;
  grid.innerHTML = synthesisCard
    + list.map((s) => {
    const chs = chaptersOf(s.subject_id);
    const withBody = chs.filter((c) => c.body).length;
    const withMastery = chs.map((c) => { try { const m = typeof c.mastery === "string" ? JSON.parse(c.mastery) : c.mastery; return m?.avg; } catch { return null; } }).filter((v) => v != null);
    const avgMastery = withMastery.length ? Math.round(withMastery.reduce((a, b) => a + b, 0) / withMastery.length) : null;
    const attCount = attIds(s.attachements_id).length;
    return `
      <button class="ws-subject-card" type="button" data-id="${s.subject_id}">
        <div class="ws-subject-top">
          ${subjectIconHTML(s)}
          <div class="ws-subject-head">
            <span class="ws-subject-name">${esc(s.subject_name || "Sans titre")}</span>
            ${s.ed_subject_code ? `<span class="ws-chip ws-chip-subject">${esc(s.ed_subject_code)}</span>` : ""}
          </div>
          <span class="ws-icon-btn ws-subject-edit" title="Modifier la matière">${uiIcon("edit", 14)}</span>
        </div>
        ${s.ed_subject_name ? `<div class="ws-subject-ed">ED · ${esc(s.ed_subject_name)}</div>` : ""}
        <div class="ws-subject-foot">
          <span class="ws-chip">${chs.length} chapitre${chs.length > 1 ? "s" : ""}</span>
          <span class="ws-chip">${withBody} cours${withBody > 1 ? "s" : ""}</span>
          ${avgMastery != null ? `<span class="ws-chip ws-chip-mastery ${avgMastery < 40 ? "lo" : avgMastery < 65 ? "mid" : "hi"}" title="Maîtrise moyenne sur les chapitres">${avgMastery} %</span>` : ""}
          ${attCount ? `<span class="ws-chip" title="${attCount} pièce${attCount > 1 ? "s" : ""} jointe${attCount > 1 ? "s" : ""}">${uiIcon("paperclip", 11)} ${attCount}</span>` : ""}
          ${s.teacher_notes ? `<span class="ws-chip" title="Attentes de la prof renseignées">${uiIcon("graduation", 11)}</span>` : ""}
        </div>
      </button>`;
  }).join("");

  grid.querySelector("[data-global-synthesis]")?.addEventListener("click", () => openGlobalSynthesis());
  if (!list.length) showEmpty("Aucune matière", "Créez votre première matière avec « + Matière ».");
  grid.querySelectorAll(".ws-subject-card").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target.closest(".ws-subject-edit")) {
        e.stopPropagation();
        const s = state.subjects.find((x) => String(x.subject_id) === el.dataset.id);
        if (s) openEntityModal("subject", s.subject_id, s);
        return;
      }
      const s = state.subjects.find((x) => String(x.subject_id) === el.dataset.id);
      if (s) {
        state.currentSubject = s;
        state.view = "subject";
        state.currentChapter = null;
        state.template = null;
        closeDetail();
        renderAll();
      }
    });
  });
}

function renderSubjectDetail() {
  const s = state.currentSubject;
  const allChs = chaptersOf(s.subject_id).filter((c) => matchesQText(c.lesson_name, c.lesson_description));
  // Book chapters (is_book) live in the "Lectures" tab — never in the
  // chapter list — and only when the subject enables readings.
  const books = flagOn(s.has_readings) ? allChs.filter((c) => flagOn(c.is_book)) : [];
  const nonBooks = allChs.filter((c) => !flagOn(c.is_book));
  // Global lessons (méthode permanente à l'année) are grouped separately,
  // before the dated chapters.
  const globalChs = nonBooks.filter((c) => c.lesson_scope === "global");
  const chs = nonBooks.filter((c) => c.lesson_scope !== "global");
  const host = $("#taskGroups");

  // Tasks linked to this subject — same rows as the main list, subtasks
  // excluded (reachable via their parent), pending first.
  const hiddenSubs = activeSubtaskIds();
  const subjectTasks = ACTIVE_TASK_TABLES.flatMap((t) => (state.tables[t] || [])
    .filter((r) => Number(r.subject_id) === Number(s.subject_id) && !hiddenSubs.has(Number(r.task_id)))
    .map((r) => ({ table: t, row: r })))
    .sort((a, b) => {
      const da = a.row.is_done ? 1 : 0, db = b.row.is_done ? 1 : 0;
      if (da !== db) return da - db;
      const ka = String(a.row.next_date || a.row.remind_date || "9999");
      const kb = String(b.row.next_date || b.row.remind_date || "9999");
      return ka.localeCompare(kb);
    });

  // Subject feature tabs — driven by the per-subject settings (D1 booleans).
  const tabs = [{ key: "content", label: "Chapitres" }];
  if (flagOn(s.has_readings)) tabs.push({ key: "readings", label: `Lectures${books.length ? ` · ${books.length}` : ""}` });
  if (flagOn(s.has_calculator)) tabs.push({ key: "calculator", label: "Calculatrice" });
  if (flagOn(s.has_converter)) tabs.push({ key: "converter", label: "Convertisseur" });
  if (state.subjectTabFor !== String(s.subject_id)) {
    state.subjectTabFor = String(s.subject_id);
    state.subjectTab = "content";
  }
  const activeTab = tabs.some((t) => t.key === state.subjectTab) ? state.subjectTab : "content";

  // Les onglets outils vivent dans la toolbar (.ws-toolbar), à droite des
  // onglets de section — comme les sous-onglets Tâches / Matières. Peuplés
  // ici, avant tout return anticipé, pour ne jamais laisser ceux de la
  // matière précédente.
  const toolTabsEl = $("#subjectToolTabs");
  if (toolTabsEl) {
    toolTabsEl.innerHTML = tabs.length > 1
      ? tabs.map((t) => `
        <button class="ws-seg" type="button" data-subj-tab="${t.key}" data-active="${t.key === activeTab}">${esc(t.label)}</button>`).join("")
      : "";
    toolTabsEl.hidden = tabs.length <= 1;
  }

  if (!allChs.length && !subjectTasks.length && tabs.length === 1) {
    return showEmpty("Aucun chapitre", "Ajoutez votre premier chapitre avec « + Chapitre ».");
  }

  // Compact subject summary — same info density as the cards, without opening edit.
  const sAtt = attIds(s.attachements_id).length;
  const sChips = [
    s.ed_subject_code ? `<span class="ws-chip ws-chip-subject">${esc(s.ed_subject_code)}</span>` : "",
    s.ed_subject_name ? `<span class="ws-chip">ED · ${esc(s.ed_subject_name)}</span>` : "",
    sAtt ? `<span class="ws-chip" title="${sAtt} pièce${sAtt > 1 ? "s" : ""} jointe${sAtt > 1 ? "s" : ""}">${uiIcon("paperclip", 11)} ${sAtt}</span>` : "",
    s.teacher_notes ? `<span class="ws-chip" title="Attentes de la prof : ${esc(String(s.teacher_notes).slice(0, 120))}">${uiIcon("graduation", 11)} attentes prof</span>` : "",
  ].join("");

  const contentHTML = `
    <div class="ws-group ws-subject-head">
      <div class="ws-subject-head-row">
        ${subjectIconHTML(s, "ws-subject-icon-lg")}
        <div class="ws-subject-head-chips">${sChips}</div>
      </div>
      <div class="ws-tools">
        <button class="ws-btn ws-btn-primary" type="button" data-global-synthesis>${uiIcon("refresh", 13)} Synthèse de cette matière</button>
        <button class="ws-btn ws-btn-ghost" type="button" data-lumaquiz>${uiIcon("sparkles", 13)} Quiz en direct</button>
        <button class="ws-btn ws-btn-ghost" type="button" data-exam-templates>${uiIcon("clipboard", 13)} Méthodes d'apprentissage${(() => { const n = parseExamTemplates(s.exam_templates).length; return n ? ` · ${n}` : ""; })()}</button>
      </div>
      <p class="ws-tools-hint">Révision globale des cours datés, avec exercices rapides ou flashcards — les méthodes d'apprentissage se choisissent à la création d'un contrôle (le template basique commun se règle dans les paramètres Lumaris).</p>
    </div>
    ${subjectErrorSummaryHTML(s.subject_id)}
    ${globalChs.length ? `
    <div class="ws-group">
      <div class="ws-group-head"><span>Leçons globales</span><span class="ws-group-count">${globalChs.length}</span></div>
      <p class="ws-tools-hint">Méthodes et leçons permanentes toute l'année — les exercices peuvent être liés à un chapitre précis.</p>
      <div class="ws-group-items">
        ${globalChs.map((c) => chapterRowHTML(c)).join("")}
      </div>
    </div>` : ""}
    ${chs.length ? `
    <div class="ws-group">
      <div class="ws-group-head"><span>Chapitres</span><span class="ws-group-count">${chs.length}</span></div>
      <div class="ws-group-items">
        ${chs.map((c) => chapterRowHTML(c)).join("")}
      </div>
    </div>` : `<div class="ws-group"><p class="ws-tools-hint">Aucun chapitre daté — tout est en leçon globale.</p></div>`}
    ${subjectTasks.length ? `
    <div class="ws-group">
      <div class="ws-group-head"><span>Tâches</span><span class="ws-group-count">${subjectTasks.length}</span></div>
      <div class="ws-group-items">
        ${subjectTasks.map((it) => taskRowHTML(it)).join("")}
      </div>
    </div>` : ""}`;

  const readingsHTML = books.length
    ? `<div class="ws-group">
        <div class="ws-group-head"><span>Lectures</span><span class="ws-group-count">${books.length}</span></div>
        <p class="ws-tools-hint">Livres et lectures de la matière — ouvrez une lecture pour la lire.</p>
        <div class="ws-group-items">${books.map((c) => bookRowHTML(c)).join("")}</div>
      </div>`
    : `<div class="ws-group"><p class="ws-tools-hint">Aucune lecture pour le moment — créez un chapitre et activez « Lecture / livre » dans ses réglages.</p></div>`;

  const bodyHTML = activeTab === "readings" ? readingsHTML
    : activeTab === "content" ? contentHTML
    : `<div class="ws-group ws-subj-tool" data-tool-mount="${activeTab}"><div class="ws-tools-hint">Chargement…</div></div>`;
  host.innerHTML = bodyHTML;
  host.querySelector("[data-exam-templates]")?.addEventListener("click", () => openSubjectTemplatesModal(s));
  host.querySelector("[data-lumaquiz]")?.addEventListener("click", () => openLumaQuizModal({ subject: s, chapters: nonBooks }));
  if (activeTab === "calculator") mountSubjectCalculator(host.querySelector('[data-tool-mount="calculator"]'));
  if (activeTab === "converter") mountSubjectConverter(host.querySelector('[data-tool-mount="converter"]'));

  // Chapter rows (ws-chapter) open the chapter detail; book rows (ws-book)
  // open the reading view; task rows reuse the standard task bindings.
  host.querySelectorAll(".ws-task.ws-book").forEach((el) => {
    el.addEventListener("click", () => {
      const c = state.chapters.find((x) => String(x.lesson_id) === el.dataset.id);
      if (c) openBookReading(c);
    });
    const del = el.querySelector(".ws-task-del");
    del?.addEventListener("click", async (e) => {
      e.stopPropagation();
      try {
        const c = state.chapters.find((x) => String(x.lesson_id) === el.dataset.id);
        const confirmed = await confirmDeleteChapter(c || { lesson_name: "cette lecture" });
        if (confirmed === false || confirmed === null) return;
        await apiSubjects("delete-chapter", { lesson_id: Number(el.dataset.id) });
        toast("Lecture déplacée à la corbeille");
        await loadAll();
      } catch (err) { toast(err.message); }
    });
  });
  host.querySelectorAll(".ws-task.ws-chapter").forEach((el) => {
    el.addEventListener("click", () => {
      const c = state.chapters.find((x) => String(x.lesson_id) === el.dataset.id);
      if (c) openChapterPage(c);
    });
    const del = el.querySelector(".ws-task-del");
    del?.addEventListener("click", async (e) => {
      e.stopPropagation();
      try {
        const c = state.chapters.find((x) => String(x.lesson_id) === el.dataset.id);
        const confirmed = await confirmDeleteChapter(c || { lesson_name: "ce chapitre" });
        if (confirmed === false || confirmed === null) return;
        await apiSubjects("delete-chapter", { lesson_id: Number(el.dataset.id) });
        toast("Chapitre déplacé à la corbeille");
        await loadAll();
      } catch (err) { toast(err.message); }
    });
  });
  host.querySelector("[data-global-synthesis]")?.addEventListener("click", () =>
    openGlobalSynthesis({ subjectId: s.subject_id, subjectName: s.subject_name }));
  host.querySelector("[data-subject-errors]")?.addEventListener("click", () =>
    openSubjectErrorLog({ subjectId: s.subject_id, subjectName: s.subject_name }));
  bindTaskRowEvents(host);
}

// ================= Chapter page =================
// A chapter opens as a full page (like a subject), not the side detail panel.
function openChapterPage(c) {
  if (!c) return;
  state.view = "chapter";
  state.currentChapter = c.lesson_id;
  const s = state.subjects.find((x) => String(x.subject_id) === String(c.subject_id));
  if (s) state.currentSubject = s;
  state.template = null;
  state.selected = null;
  closeDetail();
  renderAll();
}

function renderChapterPage() {
  const host = $("#taskGroups");
  $("#emptyState").hidden = true;
  const c = state.chapters.find((x) => String(x.lesson_id) === String(state.currentChapter));
  if (!c) {
    // Chapter gone (deleted/restored elsewhere) — fall back to its subject.
    state.view = "subject";
    state.currentChapter = null;
    if (!state.currentSubject) { state.view = "subjects"; state.currentSubject = null; }
    return state.view === "subject" ? renderSubjectDetail() : renderSubjects();
  }
  const s = subjectOfChapter(c);
  const isBook = flagOn(c.is_book);
  const kindLabel = isBook ? "Lecture" : "Chapitre";

  // Tasks linked to this chapter — same rows/bindings as the subject page.
  const hiddenSubs = activeSubtaskIds();
  const chapterTasks = ACTIVE_TASK_TABLES.flatMap((t) => (state.tables[t] || [])
    .filter((r) => Number(r.chapter_id) === Number(c.lesson_id) && !hiddenSubs.has(Number(r.task_id)))
    .map((r) => ({ table: t, row: r })))
    .sort((a, b) => {
      const da = a.row.is_done ? 1 : 0, db = b.row.is_done ? 1 : 0;
      if (da !== db) return da - db;
      const ka = String(a.row.next_date || a.row.remind_date || "9999");
      const kb = String(b.row.next_date || b.row.remind_date || "9999");
      return ka.localeCompare(kb);
    });

  // Contenu du cours en bas de page — switcher « Cours généré / Importé »
  // quand les deux existent, jamais affichés en même temps.
  const courseView = chapterCourseViewHTML(c);
  const courseHTML = (courseView.hasGen || courseView.hasImp)
    ? `<div class="ws-group">
        <div class="ws-group-head"><span>Contenu du cours</span></div>
        <div class="ws-group-items"><div class="ws-course-day-content ws-course-full" data-course-view-host>${courseView.html}</div></div>
      </div>`
    : "";

  host.innerHTML = `
    <div class="ws-group ws-chapter-head">
      <div class="ws-subject-head-row">
        <div class="ws-subject-head-chips">
          ${s ? `<button class="ws-chip ws-chip-subject ws-chip-go" type="button" data-goto-subject title="Ouvrir la matière">${esc(s.subject_name || "Matière")}</button>` : ""}
          ${chapterChipsHTML(c)}
        </div>
      </div>
      ${c.lesson_description ? `<p class="ws-chapter-desc">${esc(c.lesson_description)}</p>` : ""}
      <div class="ws-tools">
        <button class="ws-btn ws-btn-primary" type="button" data-open-course>${uiIcon("book", 13)} ${isBook ? "Lire la lecture" : "Lire le cours"}</button>
        <button class="ws-btn ws-btn-ghost" type="button" data-edit-chapter>${uiIcon("edit", 13)} Modifier</button>
        <button class="ws-btn ws-btn-ghost is-danger" type="button" data-del-chapter>${uiIcon("trash", 13)} Supprimer</button>
      </div>
    </div>
    ${chapterDashboardHTML(c)}
    ${chapterTasks.length ? `
    <div class="ws-group">
      <div class="ws-group-head"><span>Tâches liées</span><span class="ws-group-count">${chapterTasks.length}</span></div>
      <div class="ws-group-items">
        ${chapterTasks.map((it) => taskRowHTML(it)).join("")}
      </div>
    </div>` : ""}
    ${courseHTML}`;

  bindChapterDashboardTools(host, c);
  bindTaskRowEvents(host);
  bindCourseViewTabs(host, c);

  host.querySelector("[data-open-course]")?.addEventListener("click", () => openChapterCourse(c, { book: isBook }));
  host.querySelector("[data-edit-chapter]")?.addEventListener("click", () => openEntityModal("chapter", c.lesson_id, c));
  host.querySelector("[data-goto-subject]")?.addEventListener("click", () => {
    if (s) { state.view = "subject"; state.currentChapter = null; closeDetail(); renderAll(); }
  });
  host.querySelector("[data-del-chapter]")?.addEventListener("click", async () => {
    try {
      const confirmed = await confirmDeleteChapter(c);
      if (confirmed === false || confirmed === null) return;
      await apiSubjects("delete-chapter", { lesson_id: Number(c.lesson_id) });
      toast(`${kindLabel} déplacé${isBook ? "e" : ""} à la corbeille`);
      state.currentChapter = null;
      await loadAll();
    } catch (err) { toast(err.message); }
  });
}

function trashChapterRowHTML(c, showSubject = true) {
  const sName = showSubject
    ? (state.subjects.find((x) => String(x.subject_id) === String(c.subject_id))?.subject_name || "")
    : "";
  const when = c.trashed_at ? fmtDate(c.trashed_at) : "";
  return `
    <div class="ws-task is-trash" data-lesson="${c.lesson_id}">
      <div class="ws-task-main">
        <div class="ws-task-title">${esc(c.lesson_name || "Sans titre")}</div>
        ${c.lesson_description ? `<div class="ws-task-sub">${esc(String(c.lesson_description).slice(0, 90))}${String(c.lesson_description).length > 90 ? "…" : ""}</div>` : ""}
        <div class="ws-task-meta">
          ${sName ? `<span class="ws-chip ws-chip-subject">${esc(sName)}</span>` : ""}
          ${when ? `<span class="ws-chip ws-chip-due">${uiIcon("trash", 11)} ${esc(when)}</span>` : ""}
          ${c.body ? `<span class="ws-chip">cours ${uiIcon("check", 11)}</span>` : ""}
          ${c.flashcards && c.flashcards !== "[]" ? `<span class="ws-chip">flashcards</span>` : ""}
        </div>
      </div>
      <div class="ws-task-actions">
        <button class="ws-icon-btn ws-trash-restore" type="button" title="Restaurer">${uiIcon("undo", 14)}</button>
        <button class="ws-icon-btn ws-task-del" type="button" title="Supprimer définitivement">${uiIcon("trash", 14)}</button>
      </div>
    </div>`;
}

function bindTrashChapterRows(host) {
  host.querySelectorAll(".ws-task.is-trash").forEach((el) => {
    const id = Number(el.dataset.lesson);
    el.querySelector(".ws-trash-restore")?.addEventListener("click", async (e) => {
      e.stopPropagation();
      try {
        await apiSubjects("restore-chapter", { lesson_id: id });
        toast("Chapitre restauré");
        await loadAll();
      } catch (err) { toast(err.message); }
    });
    el.querySelector(".ws-task-del")?.addEventListener("click", async (e) => {
      e.stopPropagation();
      const c = state.trashChapters.find((x) => Number(x.lesson_id) === id);
      try {
        const ok = await lumarisConfirm(`Supprimer définitivement le chapitre « ${c?.lesson_name || ""} » ? Cette action est irréversible.`);
        if (ok === false || ok === null) return;
        await apiSubjects("purge-chapter", { lesson_id: id });
        toast("Supprimé définitivement");
        await loadAll();
      } catch (err) { toast(err.message); }
    });
  });
}

// Chapters trash — soft-deleted lessons restorable for 30 days (then the
// midnight cron purges them). Rows mirror the task trash: restore + purge.
function renderSubjectTrash() {
  const host = $("#taskGroups");
  const list = (state.trashChapters || [])
    .filter((c) => matchesQText(c.lesson_name, c.lesson_description))
    .slice()
    .sort((a, b) => String(b.trashed_at || "").localeCompare(String(a.trashed_at || "")));

  if (!list.length) {
    host.innerHTML = "";
    return showEmpty("Corbeille vide", "Les chapitres supprimés arrivent ici et restent restaurables 30 jours.");
  }

  host.innerHTML = `
    <div class="ws-group">
      <div class="ws-group-head"><span>Chapitres supprimés</span><span class="ws-group-count">${list.length}</span></div>
      <p class="ws-tools-hint">Suppressions définitives automatiques après 30 jours dans la corbeille.</p>
      <div class="ws-group-items">
        ${list.map((c) => trashChapterRowHTML(c)).join("")}
      </div>
    </div>`;
  bindTrashChapterRows(host);
}

// Type-to-confirm gate for chapter deletion — the name must be typed exactly.
async function confirmDeleteChapter(chapter) {
  const name = String(chapter?.lesson_name || "").trim();
  if (name) {
    return await lumarisTypeConfirm(
      `Déplacer le chapitre « ${name} » à la corbeille ?\nLe cours, les flashcards et les activités seront conservés dans la corbeille pendant 30 jours.\n\nTape le nom exact du chapitre pour confirmer :`,
      name,
    );
  }
  return await lumarisConfirm("Déplacer ce chapitre à la corbeille ? Il reste restaurable pendant 30 jours.");
}

function chapterChipsHTML(c) {
  const hasBody = !!(c.body && String(c.body).trim());
  const hasFlash = !!(c.flashcards && String(c.flashcards).trim() && c.flashcards !== "[]");
  // Mastery — running average across learn sessions (0-100).
  let masteryPct = null;
  try {
    const m = typeof c.mastery === "string" ? JSON.parse(c.mastery) : c.mastery;
    if (m?.avg != null) masteryPct = Math.max(0, Math.min(100, Math.round(m.avg)));
  } catch {}
  const sessPlan = (() => { const p = parseMaybeJSON(c.review_plan); return Array.isArray(p?.sessions) ? p.sessions.length : 0; })();
  const testsDone = jsonCount(c.tests_results);
  const attCount = attIds(c.linked_files).length || attIds(c.attachements_id).length;
  const methodsCount = jsonCount(c.methods);
  const gapsList = (() => { const g = parseMaybeJSON(c.gaps); return Array.isArray(g) ? g.filter(Boolean) : []; })();
  // Flashcards dues (SM-2): unscheduled cards count as due.
  const fcDue = (() => {
    const cards = parseMaybeJSON(c.flashcards)?.cards;
    if (!Array.isArray(cards) || !cards.length) return 0;
    const t = dayKeyOf(new Date());
    return cards.filter((x) => {
      const d = /^\d{4}-\d{2}-\d{2}$/.test(x?.due || "") ? x.due : t;
      return d <= t;
    }).length;
  })();

  return [
    c.lesson_scope === "global" ? `<span class="ws-chip ws-chip-global" title="Leçon globale — permanente toute l'année">leçon globale</span>` : "",
    c.is_method ? `<span class="ws-chip ws-chip-method">méthode</span>` : "",
    c.is_yearly ? `<span class="ws-chip">annuel</span>` : "",
    c.awaiting_evaluation ? `<span class="ws-chip ws-chip-evalwait">éval en attente</span>` : "",
    c.tests_date ? `<span class="ws-chip ws-chip-due">test ${esc(String(c.tests_date).slice(0, 10))}</span>` : "",
    c.session_date ? `<span class="ws-chip">séance ${esc(String(c.session_date).slice(0, 10))}</span>` : "",
    hasBody ? `<span class="ws-chip ws-chip-course">cours ${uiIcon("check", 11)}</span>` : `<span class="ws-chip">pas de cours</span>`,
    hasFlash ? `<span class="ws-chip ws-chip-flash">flashcards</span>` : "",
    fcDue ? `<span class="ws-chip ws-chip-due" title="${fcDue} flashcard${fcDue > 1 ? "s" : ""} à réviser (répétition espacée)">${uiIcon("zap", 11)} ${fcDue}</span>` : "",
    masteryPct != null ? `<span class="ws-chip ws-chip-mastery ${masteryPct < 40 ? "lo" : masteryPct < 65 ? "mid" : "hi"}" title="Maîtrise moyenne des notions">${masteryPct} %</span>` : "",
    gapsList.length ? `<span class="ws-chip ws-chip-gap" title="Lacunes : ${esc(gapsList.slice(0, 6).join(" · "))}${gapsList.length > 6 ? " …" : ""}">${uiIcon("warning", 11)} ${gapsList.length} lacune${gapsList.length > 1 ? "s" : ""}</span>` : "",
    sessPlan ? `<span class="ws-chip" title="${sessPlan} séance${sessPlan > 1 ? "s" : ""} de révision planifiée${sessPlan > 1 ? "s" : ""}">${uiIcon("refresh", 11)} ${sessPlan}</span>` : "",
    testsDone ? `<span class="ws-chip" title="${testsDone} test${testsDone > 1 ? "s" : ""} passé${testsDone > 1 ? "s" : ""}">${uiIcon("edit", 11)} ${testsDone}</span>` : "",
    attCount ? `<span class="ws-chip" title="${attCount} pièce${attCount > 1 ? "s" : ""} jointe${attCount > 1 ? "s" : ""}">${uiIcon("paperclip", 11)} ${attCount}</span>` : "",
    methodsCount ? `<span class="ws-chip" title="${methodsCount} méthode${methodsCount > 1 ? "s" : ""} associée${methodsCount > 1 ? "s" : ""}">${uiIcon("brain", 11)} ${methodsCount}</span>` : "",
    c.teacher_notes ? `<span class="ws-chip" title="Attentes de la prof renseignées">${uiIcon("graduation", 11)}</span>` : "",
  ].join("");
}

function chapterRowHTML(c) {
  return `
    <div class="ws-task ws-chapter" data-id="${c.lesson_id}">
      <div class="ws-task-main">
        <div class="ws-task-title">${esc(c.lesson_name || "Sans titre")}</div>
        ${c.lesson_description ? `<div class="ws-task-sub">${esc(String(c.lesson_description).slice(0, 110))}${String(c.lesson_description).length > 110 ? "…" : ""}</div>` : ""}
        <div class="ws-task-meta">${chapterChipsHTML(c)}</div>
      </div>
      <button class="ws-icon-btn ws-task-del" type="button" title="Supprimer le chapitre">${uiIcon("trash", 14)}</button>
    </div>`;
}

// Book/reading row — same card shape as a chapter but labelled as a lecture.
function bookRowHTML(c) {
  const hasBody = !!(c.body && String(c.body).trim());
  return `
    <div class="ws-task ws-book" data-id="${c.lesson_id}">
      <div class="ws-task-main">
        <div class="ws-task-title">${esc(c.lesson_name || "Sans titre")}</div>
        ${c.lesson_description ? `<div class="ws-task-sub">${esc(String(c.lesson_description).slice(0, 110))}${String(c.lesson_description).length > 110 ? "…" : ""}</div>` : ""}
        <div class="ws-task-meta">
          <span class="ws-chip ws-chip-book">lecture</span>
          ${hasBody ? `<span class="ws-chip ws-chip-course">contenu ${uiIcon("check", 11)}</span>` : `<span class="ws-chip">vide</span>`}
        </div>
      </div>
      <button class="ws-icon-btn ws-task-del" type="button" title="Supprimer la lecture">${uiIcon("trash", 14)}</button>
    </div>`;
}

// Reading view — same reader as a chapter course, but book-appropriate:
// no generation, no evaluation/quiz framing, "lecture" wording.
function openBookReading(chapter) {
  openChapterCourse(chapter, { book: true });
}

// ================= Task views =================
function rowsForView() {
  const view = TASK_VIEWS[state.view];
  if (!view) return [];
  const rows = [];
  // Subtasks stay reachable via their parent detail — hide them from the
  // flat list (except trash, where they can still be restored).
  const hiddenSubs = state.view === "trash" ? new Set() : activeSubtaskIds();
  for (const t of view.tables) {
    for (const row of state.tables[t] || []) {
      if (hiddenSubs.has(Number(row.task_id))) continue;
      if (!matchesQText(
        row.title,
        isTaskFieldVisible("text_body") ? row.text_body : "",
        isTaskFieldVisible("subject_id") && row.subject_id ? subjectName(row.subject_id) : "",
        isTaskFieldVisible("path") ? row.path : "",
        isTaskFieldVisible("comments") ? row.comments : "",
      )) continue;
      if (view.filter && !view.filter(row, t)) continue;
      if (!attrFilterMatch(row)) continue;
      if (!durMatch(row)) continue;
      if (state.dayFilter && state.view === "recurring" && !rowOccursOn(row, t, state.dayFilter)) continue;
      rows.push({ table: t, row });
    }
  }
  return rows;
}

// Day-filtered agenda: selected day + rest of its week + rest of its month,
// grouped by period. Recurring rows appear once per group at their earliest
// occurrence inside it; dated rows outside the month land in "Autres dates".
const AGENDA_ORDER = ["day", "week", "month", "other", "nodate"];

function renderDayAgenda() {
  const groupsEl = $("#taskGroups");
  const D = state.dayFilter;
  const [Y, M, DD] = D.split("-").map(Number);
  const d0 = new Date(Y, M - 1, DD);
  const weekStart = new Date(d0); weekStart.setDate(d0.getDate() - ((d0.getDay() + 6) % 7)); // Monday
  const weekEnd = new Date(weekStart); weekEnd.setDate(weekStart.getDate() + 6);
  const monthStart = new Date(Y, M - 1, 1);
  const monthEnd = new Date(Y, M, 0);
  const winStart = new Date(weekStart); winStart.setDate(winStart.getDate() - 14);
  const winEnd = new Date(monthEnd); winEnd.setDate(winEnd.getDate() + 14);

  const wkS = dayKeyOf(weekStart), wkE = dayKeyOf(weekEnd);
  const moS = dayKeyOf(monthStart), moE = dayKeyOf(monthEnd);
  const periodOf = (k) =>
    k === D ? "day" : k >= wkS && k <= wkE ? "week" : k >= moS && k <= moE ? "month" : "other";

  const groups = new Map(AGENDA_ORDER.map((k) => [k, []]));
  const seen = new Set(); // dedupe recurring rows per group (earliest occurrence wins)
  const hiddenSubs = activeSubtaskIds();

  for (const t of TASK_VIEWS[state.view].tables) {
    for (const row of state.tables[t] || []) {
      if (hiddenSubs.has(Number(row.task_id))) continue;
      if (!matchesQText(
        row.title,
        isTaskFieldVisible("text_body") ? row.text_body : "",
        isTaskFieldVisible("subject_id") && row.subject_id ? subjectName(row.subject_id) : "",
        isTaskFieldVisible("path") ? row.path : "",
        isTaskFieldVisible("comments") ? row.comments : "",
      )) continue;
      if (TASK_VIEWS[state.view].filter && !TASK_VIEWS[state.view].filter(row, t)) continue;
      if (!attrFilterMatch(row)) continue;
      if (!durMatch(row)) continue;
      const keys = occurrenceDaysInWindow(row, t, winStart, winEnd);
      if (!keys.length) {
        groups.get("nodate").push({ table: t, row });
        continue;
      }
      const sorted = keys.filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort();
      for (const k of sorted) {
        const g = periodOf(k);
        const dedupeKey = `${t}:${row.task_id}:${g}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        groups.get(g).push({ table: t, row, occKey: k });
      }
    }
  }

  const total = AGENDA_ORDER.reduce((n, k) => n + groups.get(k).length, 0);
  if (!total) {
    const [t, s] = TASK_VIEWS[state.view].empty;
    return showEmpty(state.q ? "Aucun résultat" : t, state.q ? `Rien ne correspond à « ${state.q} ». ` : s);
  }

  const labels = {
    day: fmtFilterDay(D),
    week: "Cette semaine",
    month: "Ce mois-ci",
    other: "Autres dates",
    nodate: "Sans date",
  };

  groupsEl.innerHTML = AGENDA_ORDER.filter((k) => groups.get(k).length).map((k) => {
    const items = groups.get(k).slice().sort(compareItems);
    return `
      <div class="ws-group">
        <div class="ws-group-head"><span>${esc(labels[k])}</span><span class="ws-group-count">${items.length}</span></div>
        <div class="ws-group-items">${items.map((it) => taskRowHTMLTracked(it)).join("")}</div>
      </div>`;
  }).join("");

  bindTaskRowEvents(groupsEl);
}

function renderTaskGroups() {
  const groupsEl = $("#taskGroups");
  if (state.dayFilter && !["trash", "recurring", "afterclass"].includes(state.view)) return renderDayAgenda();
  const rows = rowsForView();
  if (!rows.length) {
    const [t, s] = TASK_VIEWS[state.view].empty;
    return showEmpty(state.q ? "Aucun résultat" : t, state.q ? `Rien ne correspond à « ${state.q} ». ` : s);
  }

  const groups = groupItems(rows, state.view);

  groupsEl.innerHTML = groups.map((g) => `
      <div class="ws-group">
        ${g.label ? `<div class="ws-group-head"><span>${g.color ? `<i class="ws-group-dot" style="background:${esc(g.color)}"></i>` : ""}${esc(g.label)}</span><span class="ws-group-count">${g.items.length}</span></div>` : ""}
        <div class="ws-group-items">${g.items.map((it) => taskRowHTMLTracked(it)).join("")}</div>
      </div>`).join("");

  bindTaskRowEvents(groupsEl);
}

function animateTaskCompletion(el) {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return Promise.resolve();

  el.style.maxHeight = `${el.offsetHeight}px`;
  void el.offsetHeight;
  el.classList.add("is-completing");
  el.style.maxHeight = "0px";
  return new Promise((resolve) => setTimeout(resolve, 300));
}

function bindTaskRowEvents(groupsEl) {
  groupsEl.querySelectorAll(".ws-task").forEach((el) => {
    el.addEventListener("click", (e) => {
      const { table, id } = el.dataset;
      const chip = e.target.closest("[data-goto]");
      if (chip) { e.stopPropagation(); gotoFromChip(chip, { table, id }); return; }
      if (e.target.closest(".ws-task-check")) return;
      const row = (state.tables[table] || []).find((r) => String(r.task_id) === id);
      if (row) openDetail({ kind: "task", table, row: { ...row } });
    });
    const check = el.querySelector(".ws-task-check");
    check?.addEventListener("click", async () => {
      const { table, id, occ } = el.dataset;
      if (check.disabled) return;
      const wasDone = el.classList.contains("is-done");
      check.disabled = true;
      check.classList.add("spin");
      try {
        const payload = { table, task_id: Number(id), today: dayKeyOf(new Date()) };
        if (occ) payload.date = occ;
        await toggleTaskAndSyncEd(payload);
        check.classList.remove("spin");
        if (!wasDone) await animateTaskCompletion(el);
        await loadAll();
        if (el.isConnected) renderTaskGroups();
      }
      catch (e) {
        toast(e.message);
        if (el.isConnected) renderTaskGroups();
      }
    });
    const del = el.querySelector(".ws-task-del");
    del?.addEventListener("click", async (e) => {
      e.stopPropagation();
      const { table, id } = el.dataset;
      try {
        if (table.startsWith("trash_")) await apiTasks("purge", { table, task_id: Number(id) });
        else await apiTasks("delete", { table, task_id: Number(id) });
        toast(table.startsWith("trash_") ? "Supprimé définitivement" : "Déplacé à la corbeille");
        if (state.selected?.kind === "task" && state.selected.table === table && String(state.selected.row.task_id) === id) closeDetail();
        await loadAll();
      } catch (err) { toast(err.message); }
    });
  });
}

// Chip navigation — a click on a task-row chip goes straight to its target:
// subject/chapter → their detail, links → the URLs, view:* → the matching tab,
// filter:* → a quick attribute filter shown as an active pill in the toolbar.
function gotoFromChip(chip, { table, id }) {
  const row = (state.tables[table] || []).find((r) => String(r.task_id) === String(id));
  const action = chip.dataset.goto;

  if (action === "subject") {
    const s = state.subjects.find((x) => String(x.subject_id) === String(chip.dataset.gotoId));
    if (s) { state.currentSubject = s; state.view = "subject"; state.currentChapter = null; state.template = null; closeDetail(); renderAll(); }
    return;
  }
  if (action === "chapter") {
    const c = state.chapters.find((x) => String(x.lesson_id) === String(chip.dataset.gotoId));
    if (c) openChapterPage(c);
    return;
  }
  if (action === "detail") {
    if (row) openDetail({ kind: "task", table, row: { ...row } });
    return;
  }
  if (action === "links") {
    const urls = (() => {
      const p = parseMaybeJSON(row?.urls);
      const arr = Array.isArray(p) ? p : String(row?.urls ?? "").split("\n");
      return arr.map((u) => String(u).trim()).filter((u) => /^https?:\/\//i.test(u) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(u));
    })();
    if (urls.length === 1) {
      const u = urls[0];
      window.open(/^https?:\/\//i.test(u) ? u : `https://${u}`, "_blank", "noopener");
    } else if (row) {
      openDetail({ kind: "task", table, row: { ...row } });
    }
    return;
  }
  if (action.startsWith("view:")) {
    const v = action.slice(5);
    if (TASK_VIEWS[v]) { state.view = v; state.dayFilter = ""; state.attrFilter = null; closeDetail(); renderAll(); updateAttrFilterBtn(); }
    return;
  }
  if (action.startsWith("filter:")) {
    const field = action.slice(7);
    const value = chip.dataset.gotoValue ?? "";
    const label = chip.textContent.trim();
    state.attrFilter = state.attrFilter?.field === field && String(state.attrFilter.value) === String(value)
      ? null // click again → clear
      : { field, value, label };
    renderAll();
    updateAttrFilterBtn();
  }
}

// Active attribute filter pill in the toolbar (set by clicking a task chip).
function updateAttrFilterBtn() {
  const btn = $("#attrFilterBtn");
  if (!btn) return;
  const f = state.attrFilter;
  const inTasks = section() === "tasks";
  btn.hidden = !(f && inTasks);
  btn.style.display = inTasks ? "" : "none";
  const lbl = $("#attrFilterLabel");
  if (lbl && f) lbl.textContent = `Filtre : ${f.label}`;
}

function tableKind(table) {
  return table.includes("events") ? "event" : "task";
}

// Signature par ligne : le HTML généré EST la signature. Une ligne n'est
// animée (wsRowIn) que si elle est nouvelle ou si son contenu a changé —
// les rebuilds innerHTML de loadAll() ne font plus « clignoter » toute la liste.
const taskRowSigs = new Map();
function taskRowHTMLTracked(it) {
  const html = taskRowHTML(it);
  const key = `${it.table}:${it.row.task_id}:${it.occKey || ""}`;
  const prev = taskRowSigs.get(key);
  taskRowSigs.set(key, html);
  return prev === undefined || prev !== html
    ? html.replace('class="ws-task', 'class="ws-task ws-row-anim')
    : html;
}

function taskRowHTML({ table, row, occKey }) {
  const isRepeat = table.includes("repeat");
  // Repeat rows track done state per occurrence day (done_dates JSON) — a row
  // is "done" only for the occurrence being displayed (occKey), or today in
  // plain lists. next_date is the nearest occurrence still to do.
  const doneSet = isRepeat
    ? new Set((() => { const p = parseMaybeJSON(row.done_dates); return Array.isArray(p) ? p.map(String) : []; })())
    : null;
  const done = isRepeat
    ? (occKey ? doneSet.has(occKey) : !row.next_date)
    : !!row.is_done;
  const isTrash = table.startsWith("trash_");
  const isEvent = tableKind(table) === "event";
  // In agenda mode occKey is the actual occurrence day (may differ from the
  // recurrence anchor remind_date); elsewhere it's undefined → remind_date.
  const dueDate = occKey ? new Date(`${occKey}T12:00:00`) : (isRepeat ? row.next_date : row.remind_date);
  // occKey is a bare day (agenda view) — show the date only, no fake "12:00".
  const due = occKey
    ? (dueDate && !isNaN(dueDate) ? dueDate.toLocaleDateString("fr-FR", { day: "numeric", month: "short" }) : "")
    : fmtDate(dueDate);
  const bucket = dueBucket(dueDate);
  const pri = Number(row.priority_id) || 0;
  const priColor = PRIORITY_COLORS[pri] || lookupColor("priorities", "priority_id", pri);
  const subName = row.subject_id ? subjectName(row.subject_id) : "";
  const chapName = row.chapter_id ? chapterName(row.chapter_id) : "";
  const urlCount = (() => { const p = parseMaybeJSON(row.urls); return Array.isArray(p) ? p.length : (row.urls ? 1 : 0); })();
  const attCount = attIds(row.attachements_id).length || attIds(row.linked_files).length;
  const stepsCount = jsonCount(row.steps);
  const edCount = (() => { const ad = parseMaybeJSON(row.additional_data); return Array.isArray(ad?.ed_blocks) ? ad.ed_blocks.length : 0; })();
  const showKind = ["all", "recurring", "trash"].includes(state.view);
  // A recurring row can only be checked on its nearest pending occurrence
  // (next_date) — occurrences must be validated in order — and unchecked on
  // any already-done occurrence. next_date is maintained >= UTC-yesterday by
  // the backend, so it can legitimately be "yesterday" for the client's local
  // day — that still means a pending (overdue) occurrence, not a stale one.
  // Only an empty next_date means the schedule has nothing left to check.
  const nextDate = String(row.next_date || "");
  const hasPending = !!nextDate;
  const recCheckable = !isRepeat || (occKey
    ? (doneSet.has(occKey) || (hasPending && occKey === nextDate))
    : hasPending);

  // Attribute chips — colored lookups (labels, flags, methods, type, attention, path).
  const labelRow = lookupRow("labels", "label_id", row.labels_id);
  const flagRow = lookupRow("flags", "flag_id", row.flags_id);
  const methodRow = lookupRow("methods", "method_id", row.methods_id);
  const typeRow = lookupRow("types", "type_id", row.type_id);
  const attRow = lookupRow("attention", "attention_level_id", row.attention_level_id);
  const priRow = lookupRow("priorities", "priority_id", row.priority_id);
  const folderRow = row.path && row.path !== "/" ? (state.meta.folders || []).find((f) => f.path === row.path) : null;

  // Clickable chips — each one navigates or filters directly to its target.
  const go = (action, label, { cls = "", id = "", value = "", title = "", style = "" } = {}) =>
    `<span class="ws-chip ws-chip-go ${cls}" role="button" tabindex="0" data-goto="${action}" ${id ? `data-goto-id="${esc(id)}"` : ""} ${value !== "" ? `data-goto-value="${esc(value)}"` : ""} ${title ? `title="${esc(title)}"` : ""} ${style ? `style="${style}"` : ""}>${label}</span>`;

  const chips = [
    showKind ? go(isEvent ? "view:events" : "view:all", isEvent ? "événement" : "tâche", { cls: `ws-chip-kind ${isEvent ? "is-event" : ""}`, title: isEvent ? "Voir les événements" : "Voir toutes les tâches" }) : "",
    isTaskFieldVisible("subject_id") && subName ? go("subject", esc(subName), { cls: "ws-chip-subject", id: row.subject_id, title: "Ouvrir la matière" }) : "",
    isTaskFieldVisible("chapter_id") && chapName ? go("chapter", esc(chapName), { cls: "ws-chip-chapter", id: row.chapter_id, title: "Ouvrir le chapitre" }) : "",
    isTaskFieldVisible("remind_date") && due && !isTrash ? `<span class="ws-chip ws-chip-due ${bucket}">${esc(due)}</span>` : "",
    isTaskFieldVisible("is_homework") && row.is_homework ? go("filter:is_homework", "DM", { cls: "ws-chip-homework", value: "1", title: "Filtrer : devoirs" }) : "",
    isTaskFieldVisible("after_class") && row.after_class ? go("view:afterclass", "après-cours", { cls: "ws-chip-afterclass", title: "Filtrer : après-cours" }) : "",
  ].join("");

  const attrs = [
    isTaskFieldVisible("labels_id") && labelRow ? go("filter:labels_id", esc(labelRow.name), { value: row.labels_id, style: `--chip:${esc(labelRow.color || "")}`, title: "Filtrer par cette étiquette" }) : "",
    isTaskFieldVisible("flags_id") && flagRow ? go("filter:flags_id", `${uiIcon(ICON_NAMES.includes(flagRow.icon) ? flagRow.icon : "flag", 11)} ${esc(flagRow.name)}`, { value: row.flags_id, style: `--chip:${esc(flagRow.color || "")}`, title: "Filtrer par ce drapeau" }) : "",
    isTaskFieldVisible("methods_id") && methodRow ? go("filter:methods_id", `${uiIcon("brain", 11)} ${esc(methodRow.name)}`, { value: row.methods_id, style: `--chip:${esc(methodRow.color || "")}`, title: "Filtrer par cette méthode" }) : "",
    isTaskFieldVisible("type_id") && typeRow ? go("filter:type_id", esc(typeRow.name), { value: row.type_id, style: `--chip:${esc(typeRow.color || "")}`, title: "Filtrer par ce type" }) : "",
    isTaskFieldVisible("attention_level_id") && attRow ? go("filter:attention_level_id", `${uiIcon("warning", 11)} ${esc(attRow.name)}`, { value: row.attention_level_id, style: `--chip:${esc(attRow.color || "")}`, title: "Filtrer par ce niveau d'attention" }) : "",
    isTaskFieldVisible("priority_id") && priRow?.name ? go("filter:priority_id", esc(priRow.name), { value: row.priority_id, style: `--chip:${esc(priRow.color || priColor || "")}`, title: "Filtrer par cette priorité" }) : "",
    isTaskFieldVisible("path") && folderRow ? go("filter:path", esc(folderRow.name || row.path), { value: row.path, style: `--chip:${esc(folderRow.color || "")}`, title: `Filtrer le dossier ${esc(row.path)}` }) : "",
  ].join("");

  const counters = [
    isTaskFieldVisible("steps") && stepsCount ? go("detail", `${uiIcon("list", 11)} ${stepsCount}`, { cls: "ws-chip-count", title: `${stepsCount} étape${stepsCount > 1 ? "s" : ""} — ouvrir le détail` }) : "",
    isTaskFieldVisible("attachements_id") && attCount ? go("detail", `${uiIcon("paperclip", 11)} ${attCount}`, { cls: "ws-chip-count", title: `${attCount} pièce${attCount > 1 ? "s" : ""} jointe${attCount > 1 ? "s" : ""} — ouvrir le détail` }) : "",
    isTaskFieldVisible("urls") && urlCount ? go("links", `${uiIcon("link", 11)} ${urlCount}`, { cls: "ws-chip-link", title: `${urlCount} lien${urlCount > 1 ? "s" : ""} — ouvrir${urlCount > 1 ? "s" : ""}` }) : "",
    isTaskFieldVisible("ed_blocks") && edCount ? go("detail", `ED ${edCount}`, { cls: "ws-chip-ed", title: `${edCount} interaction${edCount > 1 ? "s" : ""} ÉcoleDirecte — ouvrir le détail` }) : "",
    isTaskFieldVisible("reminder") && row.remind ? go("detail", uiIcon("bell", 12), { cls: "ws-chip-remind", title: "Rappel actif — ouvrir le détail" }) : "",
    isTaskFieldVisible("push_tasks") && row.push_tasks ? go("detail", uiIcon("smartphone", 12), { cls: "ws-chip-push", title: "Notification push — ouvrir le détail" }) : "",
    isTaskFieldVisible("duration") && row.duration ? go("detail", `${uiIcon("timer", 11)} ${fmtDur(row.duration)}`, { cls: "ws-chip-dur", title: `Durée estimée ${fmtDur(row.duration)} — ouvrir le détail` }) : "",
  ].join("");

  return `
    <div class="ws-task ${done ? "is-done" : ""} ${isTrash ? "is-trash" : ""}" data-table="${table}" data-id="${row.task_id}" data-occ="${occKey || ""}">
      <button class="ws-task-check ${done ? "is-done" : ""} ${recCheckable ? "" : "is-locked"}" type="button" ${recCheckable ? "" : "disabled"} title="${!recCheckable ? "Récurrente — seule la prochaine occurrence est cochable" : done ? "Marquer à faire" : "Marquer comme fait"}">${done ? uiIcon("check", 12) : ""}</button>
      <div class="ws-task-main">
        <div class="ws-task-title">${esc(row.title || "Sans titre")}</div>
        ${row.text_body ? `<div class="ws-task-sub">${esc(String(row.text_body).slice(0, 90))}${String(row.text_body).length > 90 ? "…" : ""}</div>` : ""}
        <div class="ws-task-meta">
          ${priColor ? `<span class="ws-pri-dot" style="background:${priColor}" title="Priorité${priRow?.name ? ` · ${esc(priRow.name)}` : ""}"></span>` : ""}
          ${chips}
          ${isRepeat ? go("view:recurring", uiIcon("refresh", 11), { cls: "ws-chip-repeat", title: `Récurrent${row.frequency ? ` · ${esc(row.frequency)}` : ""} — voir les récurrentes` }) : ""}
          ${counters}
        </div>
        ${attrs ? `<div class="ws-task-attrs">${attrs}</div>` : ""}
      </div>
      <button class="ws-icon-btn ws-task-del" type="button" title="${isTrash ? "Supprimer définitivement" : "Supprimer"}">${uiIcon("trash", 14)}</button>
    </div>`;
}

function lookupColor(key, idKey, id) {
  const row = (state.meta[key] || []).find((r) => String(r[idKey]) === String(id));
  return row?.color || "";
}

// ================= Detail panel =================
function openDetail(sel) {
  state.selected = sel;
  if (sel.kind !== "task") setTaskFullscreen(false);
  const panel = $("#detailPanel");
  panel.hidden = false;
  panel.classList.add("is-open");
  panel.classList.toggle("is-chapter-detail", sel.kind === "chapter");
  renderDetail();
}

function setTaskFullscreen(enabled) {
  const panel = $("#detailPanel");
  panel.classList.toggle("is-fullscreen", enabled);
  document.body.classList.toggle("ws-task-fullscreen", enabled);
  const button = $("#dExpand");
  const label = enabled ? "Quitter le plein écran" : "Afficher la tâche en plein écran";
  button.setAttribute("aria-label", label);
  button.title = label;
}

function closeDetail() {
  state.selected = null;
  setTaskFullscreen(false);
  const panel = $("#detailPanel");
  panel.classList.remove("is-open");
  setTimeout(() => {
    if (state.selected) return;
    panel.hidden = true;
    panel.classList.remove("is-chapter-detail");
  }, 200);
}

function refreshSelected() {
  if (!state.selected) return;
  const sel = state.selected;
  if (sel.kind === "task") {
    const fresh = (state.tables[sel.table] || []).find((r) => r.task_id === sel.row.task_id);
    if (fresh) { sel.row = { ...fresh }; renderDetail(); } else closeDetail();
  } else if (sel.kind === "chapter") {
    const fresh = state.chapters.find((r) => r.lesson_id === sel.row.lesson_id);
    if (fresh) { sel.row = { ...fresh }; renderDetail(); } else closeDetail();
  }
}

function detailConfig() {
  const sel = state.selected;
  if (sel.kind === "task") {
    const isTrash = sel.table.startsWith("trash_");
    return {
      titleKey: "title",
      sections: TASK_SECTIONS,
      isDone: sel.table.includes("repeat") ? false : !!sel.row.is_done,
      isTrash,
      deleteLabel: isTrash ? "Supprimer définitivement" : "Mettre à la corbeille",
      badges: [sel.table.replace("_", "-"),
        sel.table.includes("repeat")
          ? (sel.row.next_date ? `prochaine occurrence ${sel.row.next_date}` : "aucune occurrence à venir")
          : (sel.row.is_done ? "fait" : "à faire"),
        sel.row.frequency ? `répète ${sel.row.frequency}` : "", sel.row.linked_action ? sel.row.linked_action : "", sel.row.after_class ? "après-cours" : ""].filter(Boolean),
    };
  }
  // chapter
  const c = sel.row;
  const badges = [
    c.is_method ? "méthode" : "", c.is_yearly ? "annuel" : "",
    c.body ? "cours" : "pas de cours",
    c.flashcards && c.flashcards !== "[]" ? "flashcards" : "",
    c.awaiting_evaluation ? "éval. en attente" : "",
  ].filter(Boolean);
  return {
    titleKey: "lesson_name",
    hideKeys: ["lesson_name"],
    sections: CHAPTER_SECTIONS,
    isDone: false,
    isTrash: false,
    showDoneToggle: false,
    deleteLabel: "Mettre à la corbeille",
    badges,
    tools: true,
  };
}

function detailHasValue(field, row) {
  const ad = parseMaybeJSON(row.additional_data);
  if (field.type === "reminder") return !!row.remind || !!ad?.reminder_mode && ad.reminder_mode !== "none";
  if (field.type === "recurrence") return !!row.frequency || !!ad?.recurrence;
  if (field.type === "period-ranges") return periodRangeData(row[field.key]).ranges.length > 0;
  if (field.type === "edblocks") return parseEdBlocks(row).length > 0;
  if (field.type === "attachments") return attIds(row[field.key]).length > 0;
  if (field.type === "toggle") return row[field.key] === true || row[field.key] === 1 || row[field.key] === "1";

  const value = row[field.key];
  if (value === null || value === undefined || value === "") return false;
  const parsed = parseMaybeJSON(value);
  if (Array.isArray(parsed)) return parsed.length > 0;
  if (parsed && typeof parsed === "object") return Object.keys(parsed).length > 0;
  return String(value).trim() !== "";
}

function detailValueHTML(field, row) {
  const value = row[field.key];
  if (field.type === "course-days") {
    const days = parseCourseDays(value, row.session_date);
    const dates = Object.keys(days).filter((key) => key !== "legacy").sort().reverse();
    const ordered = [...dates.map((key) => [key, days[key]]), ...(days.legacy ? [["legacy", days.legacy]] : [])];
    return `<div class="ws-course-days">${ordered.map(([day, content]) => `
      <section class="ws-course-day">
        <h4>${day === "legacy" ? "Date de cours inconnue" : esc(new Date(`${day}T12:00:00`).toLocaleDateString())}</h4>
        <div class="ws-course-day-content">${renderCourseMarkup(content)}</div>
      </section>`).join("")}</div>`;
  }
  if (field.type === "toggle") return "Oui";
  if (field.type === "learning-method") {
    const method = learnMethodDef(value);
    return `<div class="ws-detail-value">${esc(method ? `${method.category} — ${method.label}` : value || "—")}</div>`;
  }
  if (field.type === "chips") {
    const selected = chipsSelected(field, value);
    const options = chipsOptions(field, { entity: row });
    const labels = [...selected].map((id) => options.find((option) => String(option.value) === id)?.label || id);
    return `<div class="ws-detail-chips">${labels.map((label) => `<span class="ws-detail-chip">${esc(label)}</span>`).join("")}</div>`;
  }
  if (field.type === "list") {
    const parsed = parseMaybeJSON(value);
    const items = Array.isArray(parsed) ? parsed : toLines(value).split(/\r?\n/).filter((line) => line.trim());
    return `<ul class="ws-detail-list">${items.map((item) => {
      const text = item && typeof item === "object" ? item.t ?? item.text ?? JSON.stringify(item) : item;
      const duration = item && typeof item === "object" && Number(item.m) > 0 ? ` <span class="ws-detail-muted">· ${esc(fmtDur(item.m))}</span>` : "";
      return `<li>${esc(text)}${duration}</li>`;
    }).join("")}</ul>`;
  }
  if (field.type === "period-ranges") {
    const ranges = periodRangeData(value).ranges;
    return ranges.length
      ? `<div class="ws-detail-value">${ranges.map((range) => `<span class="ws-detail-chip">${esc(range.start)} → ${esc(range.end)}</span>`).join(" ")}</div>`
      : "—";
  }
  if (field.type === "lines") {
    const lines = toLines(value);
    return field.links ? linkChipsHTML(lines) : `<div class="ws-detail-value">${esc(lines)}</div>`;
  }
  if (field.type === "duration") return `<div class="ws-detail-value">${esc(fmtDur(value) || value)}</div>`;
  if (field.type === "date") {
    const date = String(value).slice(0, 10);
    const parsed = new Date(`${date}T12:00:00`);
    return `<div class="ws-detail-value">${esc(Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleDateString())}</div>`;
  }
  if (field.type === "datetime") {
    const parsed = new Date(value);
    return `<div class="ws-detail-value">${esc(Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString())}</div>`;
  }
  if (field.type === "reminder") {
    const ad = parseMaybeJSON(row.additional_data) || {};
    const labels = { none: "Aucun", day_before: "La veille", same_day: "Le jour même", custom: "Personnalisé" };
    const mode = ad.reminder_mode || (row.remind ? "same_day" : "none");
    const time = mode === "custom" && ad.reminder_time ? ` · ${ad.reminder_time}` : "";
    return `<div class="ws-detail-value">${esc(`${labels[mode] || mode}${time}`)}</div>`;
  }
  if (field.type === "recurrence") {
    const ad = parseMaybeJSON(row.additional_data) || {};
    const recurrence = ad.recurrence || {};
    const labels = { daily: "Quotidienne", weekly: "Hebdomadaire", monthly: "Mensuelle", yearly: "Annuelle", custom: "Personnalisée" };
    const parts = [labels[row.frequency || recurrence.freq] || row.frequency || recurrence.freq];
    if ((row.frequency || recurrence.freq) === "weekly" && Array.isArray(recurrence.days)) {
      const days = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
      parts.push(recurrence.days.map((day) => days[Number(day)]).filter(Boolean).join(", "));
    } else if ((row.frequency || recurrence.freq) === "monthly") {
      const doms = Array.isArray(recurrence.doms) && recurrence.doms.length ? recurrence.doms : [recurrence.dom].filter(Boolean);
      if (doms.length) parts.push(`le ${doms.join(", ")}`);
    } else if ((row.frequency || recurrence.freq) === "yearly" && recurrence.month && recurrence.day) {
      parts.push(`le ${recurrence.day} ${REC_MONTHS[Number(recurrence.month) - 1] || ""}`.trim());
    }
    if (recurrence.time) parts.push(`à ${recurrence.time}`);
    const skip = recurrence.skip && typeof recurrence.skip === "object" ? recurrence.skip : {};
    const excl = [];
    if (skip.weekend) excl.push("hors week-end");
    if (skip.holidays) excl.push("hors jours fériés");
    if (Array.isArray(skip.course_days) && skip.course_days.length) excl.push("hors jours de cours");
    if (excl.length) parts.push(excl.join(", "));
    return `<div class="ws-detail-value">${esc(parts.filter(Boolean).join(" · "))}</div>`;
  }
  if (field.type === "edblocks") {
    const blocks = parseEdBlocks(row);
    return `<ul class="ws-detail-list">${blocks.map((block) => `<li>${esc(block.title || presetLabel(block.preset))}<span class="ws-detail-muted"> · ${esc(presetLabel(block.preset))} · ${block.mode === "check" ? "sous-cocher" : "lister"}</span></li>`).join("")}</ul>`;
  }
  if (field.type === "edhw") {
    if (!value) return `<div class="ws-detail-value ws-detail-muted">—</div>`;
    const ad = parseMaybeJSON(row.additional_data) || {};
    const label = edHwLabelCache.get(String(value)) || `Devoir ${value}`;
    const sync = ad.ed_sync === true ? ` <span class="ws-detail-muted">· synchronisé sur ÉcoleDirecte</span>` : "";
    return `<div class="ws-detail-value">${esc(label)}${sync}</div>`;
  }
  if (field.type === "attachments") {
    const ids = attIds(value);
    return `<div class="ws-detail-value">${ids.length} fichier${ids.length > 1 ? "s" : ""} joint${ids.length > 1 ? "s" : ""}</div>`;
  }
  if (field.type === "info") {
    return `<div class="ws-detail-value">${esc(INFO_FORMATTERS[field.key]?.(value) ?? value)}</div>`;
  }
  if (field.type === "ai-note" || field.type === "textarea") {
    return `<div class="ws-detail-value">${esc(value)}</div>`;
  }
  return `<div class="ws-detail-value">${esc(value)}</div>`;
}

function detailFieldHTML(field, row) {
  const wide = ["textarea", "lines", "list", "ai-note", "info", "attachments", "edblocks", "course-days"].includes(field.type) ||
    (field.type === "chips" && field.multi);
  return `
    <div class="ws-detail-field${wide ? " is-wide" : ""}">
      <span class="ws-detail-field-label">${esc(field.label)}</span>
      ${detailValueHTML(field, row)}
    </div>`;
}

const ACTIVE_TASK_TABLES = ["tasks", "repeat_tasks", "events", "repeat_events"];

function taskReferenceIds(value) {
  const parsed = parseMaybeJSON(value);
  const values = Array.isArray(parsed)
    ? parsed
    : typeof parsed === "number" ? [parsed]
      : typeof parsed === "string" ? parsed.split(/[,;\s]+/) : [];
  return new Set(values.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0));
}

function taskEntry(taskId) {
  for (const table of ACTIVE_TASK_TABLES) {
    const row = (state.tables[table] || []).find((item) => Number(item.task_id) === Number(taskId));
    if (row) return { table, row };
  }
  return null;
}

function subtasksOf(row) {
  const taskId = Number(row.task_id);
  const linkedIds = taskReferenceIds(row.subtasks_id);
  return ACTIVE_TASK_TABLES.flatMap((table) => (state.tables[table] || [])
    .filter((child) => Number(child.task_id) !== taskId &&
      (Number(child.parenttasks_id) === taskId || linkedIds.has(Number(child.task_id))))
    .map((child) => ({ table, row: child })));
}

// Ids of rows that only exist as subtasks of another ACTIVE task — they are
// reachable through the parent detail and must not render as top-level rows.
// A subtask whose parent is gone (deleted/trash-only) resurfaces normally.
function activeSubtaskIds() {
  const all = ACTIVE_TASK_TABLES.flatMap((t) => state.tables[t] || []);
  const taskIds = new Set(all.map((r) => Number(r.task_id)));
  const out = new Set();
  for (const r of all) {
    const rid = Number(r.task_id);
    const pid = Number(r.parenttasks_id);
    if (pid && pid !== rid && taskIds.has(pid)) out.add(rid);
    for (const cid of taskReferenceIds(r.subtasks_id)) {
      if (cid !== rid && taskIds.has(cid)) out.add(cid);
    }
  }
  return out;
}

function chapterBodyDays(chapter) {
  return parseCourseDays(chapter.body, chapter.session_date);
}

// Cours généré par l'IA — clé réservée "generated" dans le JSON des jours.
function chapterGeneratedText(chapter) {
  return String(chapterBodyDays(chapter).generated || "").trim();
}

// « Le cours » = le cours généré quand il existe, sinon tout le contenu
// rédigé/importé — pour les contextes qui n'ont qu'un seul texte.
function chapterCourseText(chapter) {
  const generated = chapterGeneratedText(chapter);
  if (generated) return generated;
  const days = chapterBodyDays(chapter);
  const dated = Object.keys(days).filter(validCourseDay).sort();
  return [...dated.map((d) => days[d]), days.legacy]
    .map((s) => String(s ?? "").trim())
    .filter(Boolean)
    .join("\n\n");
}

// Contenu importé / rédigé à la main (jours datés + legacy + sources
// brutes) — tout ce qui n'est PAS le cours généré.
function chapterImportedEntries(chapter) {
  const days = chapterBodyDays(chapter);
  const dated = Object.entries(days)
    .filter(([day, content]) => day !== "generated" && day !== "legacy" && String(content || "").trim())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([day, content]) => ({
      label: new Date(`${day}T12:00:00`).toLocaleDateString("fr-FR", { weekday: "long", year: "numeric", month: "long", day: "numeric" }),
      content,
    }));
  const entries = [
    ...dated,
    ...(String(days.legacy || "").trim() ? [{ label: "Date de cours inconnue", content: days.legacy }] : []),
  ];
  if (String(chapter.raw_lessons || "").trim()) entries.push({ label: "Notes de cours importées", content: chapter.raw_lessons });
  if (String(chapter.raw_recorded_lessons || "").trim()) entries.push({ label: "Transcription du cours", content: chapter.raw_recorded_lessons });
  return entries;
}

// Entrées « cours » pour l'aperçu du tableau de bord et l'export : le cours
// généré en premier quand il existe, puis les jours datés / sans date.
function chapterCourseEntries(chapter) {
  const days = chapterBodyDays(chapter);
  const generated = String(days.generated || "").trim();
  const dated = Object.entries(days)
    .filter(([day, content]) => day !== "generated" && day !== "legacy" && String(content || "").trim())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([day, content]) => ({
      label: new Date(`${day}T12:00:00`).toLocaleDateString("fr-FR", { weekday: "long", year: "numeric", month: "long", day: "numeric" }),
      content,
    }));
  const entries = [
    ...dated,
    ...(String(days.legacy || "").trim() ? [{ label: "Date de cours inconnue", content: days.legacy }] : []),
  ];
  return generated ? [{ label: "Cours généré", content: generated }, ...entries] : entries;
}

// Onglet « cours » affiché — mémorisé par chapitre, partagé entre la page
// chapitre et le lecteur de cours.
let courseViewFor = null;
let courseViewTab = "generated";

// Vue « Contenu du cours » : switcher entre le cours généré par l'IA et le
// contenu importé / mis en forme — jamais les deux en même temps.
function chapterCourseViewHTML(chapter) {
  const generated = chapterGeneratedText(chapter);
  const imported = chapterImportedEntries(chapter);
  const hasGen = !!generated;
  const hasImp = imported.length > 0;
  if (!hasGen && !hasImp) return { html: "", hasGen, hasImp };
  if (courseViewFor !== String(chapter.lesson_id)) {
    courseViewFor = String(chapter.lesson_id);
    courseViewTab = hasGen ? "generated" : "imported";
  }
  const active = courseViewTab === "generated" && hasGen ? "generated" : "imported";
  const tabs = hasGen && hasImp ? `
    <div class="ws-segmented ws-subtabs ws-course-view-tabs" role="tablist">
      <button class="ws-seg" type="button" data-course-view="generated" data-active="${active === "generated"}">Cours généré</button>
      <button class="ws-seg" type="button" data-course-view="imported" data-active="${active === "imported"}">Importé / notes</button>
    </div>` : "";
  const body = active === "generated" && hasGen
    ? `<div class="ws-course-day-content">${renderCourseMarkup(generated)}</div>`
    : imported.map((e) => `
      <section class="ws-course-imported-entry">
        <h4 class="ws-course-imported-label">${esc(e.label)}</h4>
        <div class="ws-course-day-content">${renderCourseMarkup(e.content)}</div>
      </section>`).join("");
  // .ws-course-view est en flex-column : le corps (order:1) passe avant les
  // onglets (order:2) → le switcher est affiché en bas du contenu.
  return { html: `<div class="ws-course-view">${tabs}<div class="ws-course-view-body">${body}</div></div>`, hasGen, hasImp, active };
}

function bindCourseViewTabs(host, chapter) {
  host.querySelectorAll("[data-course-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      courseViewTab = btn.dataset.courseView;
      // closest() depuis le bouton : fonctionne que le handler soit bindé sur
      // la modale ou sur le conteneur lui-même (re-bind après re-render).
      const mount = btn.closest("[data-course-view-host]");
      if (!mount) return;
      // Le HTML est ré-engendré en entier (onglets + corps) → les nouveaux
      // boutons doivent être re-bindés, sinon un seul clic fonctionne.
      mount.innerHTML = chapterCourseViewHTML(chapter).html;
      bindCourseViewTabs(mount, chapter);
    });
  });
}

// Manually imported source material — never promoted as "the course".
// Displayed only behind a discreet toggle in the course reader.
function chapterSourceEntries(chapter) {
  const entries = [];
  if (String(chapter.raw_lessons || "").trim()) entries.push({ label: "Notes de cours importées", content: chapter.raw_lessons });
  if (String(chapter.raw_recorded_lessons || "").trim()) entries.push({ label: "Transcription du cours", content: chapter.raw_recorded_lessons });
  return entries;
}

function chapterIcon(name) {
  const paths = {
    book: '<path d="M12 7v14"/><path d="M3 5.5A2.5 2.5 0 0 1 5.5 3H12v18H5.5A2.5 2.5 0 0 0 3 23z"/><path d="M21 5.5A2.5 2.5 0 0 0 18.5 3H12v18h6.5a2.5 2.5 0 0 1 2.5 2z"/>',
    learn: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/><path d="M8 3.8 6.5 2.5M16 3.8l1.5-1.3"/>',
    exercise: '<path d="m14 6 4 4"/><path d="M4 20l4.3-1 10.4-10.4a2.8 2.8 0 0 0-4-4L4.3 15z"/><path d="M13 20h7"/>',
    quiz: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4.5V3h6v1.5M8.5 12l2.2 2.2 4.8-4.8M8.5 17h7"/>',
    cards: '<rect x="4" y="6" width="14" height="15" rx="2"/><path d="M8 3h10a2 2 0 0 1 2 2v12M8 11h6M8 15h6"/>',
    review: '<path d="M20 7v5h-5"/><path d="M20 12a8 8 0 1 0 2 5"/>',
    history: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18M8 14h2M14 14h2M8 17h2"/>',
    message: '<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8z"/>',
    upload: '<path d="M12 16V4m-5 5 5-5 5 5"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
    sparkle: '<path d="m12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z"/><path d="m19 14 1 2.5 2.5 1-2.5 1L19 21l-1-2.5-2.5-1 2.5-1z"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4z"/>',
    arrow: '<path d="M7 17 17 7M7 7h10v10"/>',
    mindmap: '<circle cx="12" cy="5" r="2.2"/><circle cx="5" cy="19" r="2.2"/><circle cx="19" cy="19" r="2.2"/><path d="M12 7.2v3.8M10.6 8.8 6.6 16.8M13.4 8.8l3.8 8M7.2 19h9.6"/>',
    diagram: '<rect x="3" y="4" width="7" height="6" rx="1.5"/><rect x="14" y="14" width="7" height="6" rx="1.5"/><path d="M6.5 10v4a2 2 0 0 0 2 2h5.5v-3.5"/><path d="M14 8.5V10a2 2 0 0 1-2 2"/>',
    definitions: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/><path d="M9 8h7M9 12h5"/>',
    translate: '<path d="M4 5h9M8.5 3v2c0 4.5-2 8.5-5 11"/><path d="M6 9.5c1.5 2.5 3.5 4.5 6 6"/><path d="m13 21 4.5-11L22 21"/><path d="M14.5 17h6"/>',
    calculator: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8.5 7h7M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 15.5h.01M12 15.5h.01M15.5 15.5h.01M8.5 19h.01M12 19h.01M15.5 19h.01"/>',
    converter: '<path d="M7 8h13l-3.5-3.5M17 16H4l3.5 3.5"/>',
    bookopen: '<path d="M2 5.5A2.5 2.5 0 0 1 4.5 3H11v16H4.5A2.5 2.5 0 0 0 2 21.5z"/><path d="M22 5.5A2.5 2.5 0 0 0 19.5 3H13v16h6.5a2.5 2.5 0 0 1 2.5 2.5z"/><path d="M11 12h2"/>',
    export: '<path d="M12 3v12m0 0l-4.5-4.5M12 15l4.5-4.5"/><path d="M4 17v2.5A2.5 2.5 0 0 0 6.5 22h11a2.5 2.5 0 0 0 2.5-2.5V17"/>',
  };
  return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths[name] || paths.sparkle}</svg>`;
}

function chapterActionHTML(tool, icon, title, description, className = "") {
  return `<button class="ws-dashboard-action${className ? ` ${className}` : ""}" type="button" data-tool="${tool}">
    <span class="ws-dashboard-action-icon">${chapterIcon(icon)}</span>
    <span class="ws-dashboard-action-copy"><strong>${esc(title)}</strong><small>${esc(description)}</small></span>
  </button>`;
}

function chapterMethodLibraryHTML() {
  const categoryIcons = ["learn", "review", "book", "quiz", "book", "exercise", "cards", "cards", "history", "target", "history"];
  const methodCount = REVIEW_CATEGORIES.reduce((count, category) => count + category.methods.length, 0);
  return `
    <section class="ws-dashboard-panel ws-method-library" id="chapterMethodLibrary">
      <header class="ws-dashboard-panel-head ws-method-library-head">
        <div><span class="ws-dashboard-eyebrow">BIBLIOTHÈQUE</span><h3>Toutes les méthodes</h3></div>
        <span>${REVIEW_CATEGORIES.length} objectifs · ${methodCount} méthodes</span>
      </header>
      <div class="ws-method-browser">
        <nav class="ws-method-categories" role="tablist" aria-label="Objectifs de travail" aria-orientation="vertical">
          ${REVIEW_CATEGORIES.map((category, index) => {
            const title = category.title.replace(/^\d+\s*·\s*/, "");
            return `<button class="ws-method-category${index === 0 ? " is-active" : ""}" type="button" role="tab" id="ws-method-tab-${index}" aria-selected="${index === 0}" aria-controls="ws-method-panel-${index}" data-method-category="${index}">
              <span class="ws-method-category-icon">${chapterIcon(categoryIcons[index] || "learn")}</span>
              <span class="ws-method-category-copy"><strong>${esc(title)}</strong><small>${category.methods.length} méthodes</small></span>
              <span class="ws-method-category-arrow" aria-hidden="true">›</span>
            </button>`;
          }).join("")}
        </nav>
        <div class="ws-method-panels">
          ${REVIEW_CATEGORIES.map((category, index) => {
            const title = category.title.replace(/^\d+\s*·\s*/, "");
            return `<section class="ws-method-panel" role="tabpanel" id="ws-method-panel-${index}" aria-labelledby="ws-method-tab-${index}" data-method-panel="${index}" ${index === 0 ? "" : "hidden"}>
              <header><div><h4>${esc(title)}</h4><p>Choisis la méthode adaptée à ton objectif.</p></div><span>${category.methods.length} options</span></header>
              <div class="ws-method-grid">
                ${category.methods.map((method) => `<button class="ws-method-card" type="button" data-method-key="${esc(method.key)}">
                  <span class="ws-method-card-icon">${chapterIcon(categoryIcons[index] || "learn")}</span>
                  <span class="ws-method-card-copy"><strong>${esc(method.label)}</strong><small>${esc(method.desc)}</small></span>
                  <span class="ws-method-card-launch" aria-hidden="true">${chapterIcon("arrow")}</span>
                </button>`).join("")}
              </div>
            </section>`;
          }).join("")}
        </div>
      </div>
    </section>`;
}

function chapterDashboardHTML(chapter) {
  const entries = chapterCourseEntries(chapter);
  const hasSources = chapterSourceEntries(chapter).length > 0;
  const latest = entries[0];
  const cards = parseMaybeJSON(chapter.flashcards)?.cards;
  const activities = parseMaybeJSON(chapter.tests)?.activities;
  const flashcards = Array.isArray(cards) ? cards : [];
  const quizzes = Array.isArray(activities) ? activities : [];
  const today = dayKeyOf(new Date());
  const dueCards = flashcards.filter((card) => !/^\d{4}-\d{2}-\d{2}$/.test(card?.due || "") || card.due <= today).length;
  const mastery = parseMaybeJSON(chapter.mastery);
  const masteryRaw = Number(mastery?.avg);
  const masteryValue = Number.isFinite(masteryRaw) ? Math.max(0, Math.min(100, Math.round(masteryRaw))) : null;
  const masteryWidth = masteryValue ?? 0;
  const awaitingEvaluation = chapter.awaiting_evaluation === true || Number(chapter.awaiting_evaluation) === 1;
  const coursePreview = latest
    ? `${String(latest.content).slice(0, 900)}${String(latest.content).length > 900 ? "…" : ""}`
    : "";
  const testDate = validCourseDay(chapter.tests_date);
  const subject = subjectName(chapter.subject_id);
  const subj = subjectOfChapter(chapter);
  const diagramAllowed = flagOn(subj?.chapters_diagram);
  const foreignLang = flagOn(subj?.is_foreign_language);
  const trCount = foreignLang ? chapterTranslationsData(chapter).items.length : 0;
  // Évaluations à venir — JSON array sur chapters.evaluations.
  const evals = (() => {
    const p = parseMaybeJSON(chapter.evaluations);
    return (Array.isArray(p) ? p : []).filter((e) => e && e.date)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  })();
  const todayKey = dayKeyOf(new Date());
  const evalsHTML = evals.length ? evals.map((ev) => {
    const past = ev.date < todayKey;
    const d = new Date(`${ev.date}T12:00:00`);
    const label = isNaN(d) ? ev.date : d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
    return `<div class="ws-eval-row${past ? " is-past" : ""}">
      <span class="ws-eval-date">${esc(label)}</span>
      <span class="ws-eval-title">${esc(ev.title || "Évaluation")}${ev.coefficient ? ` <em>· coef ${esc(ev.coefficient)}</em>` : ""}</span>
      ${ev.notes ? `<span class="ws-eval-notes" title="${esc(ev.notes)}">${esc(String(ev.notes).slice(0, 60))}${String(ev.notes).length > 60 ? "…" : ""}</span>` : ""}
    </div>`;
  }).join("") : `<p class="ws-dashboard-empty">Aucune évaluation planifiée.</p>`;

  return `
    <section class="ws-chapter-dashboard" aria-label="Tableau de bord du chapitre">
      <section class="ws-chapter-overview">
        <div class="ws-chapter-overview-copy">
          <span class="ws-dashboard-eyebrow">${esc(subject || "Matière")} <span>/</span> ESPACE DE TRAVAIL</span>
          <p>${esc(chapter.lesson_description || "Retrouve ici le cours, ton parcours d’apprentissage et les résultats de ce chapitre.")}</p>
        </div>
        <button class="ws-course-launch" type="button" data-tool="course-view">
          <span class="ws-course-launch-icon">${chapterIcon("book")}</span>
          <span><strong>Ouvrir le cours</strong><small>${latest ? `${entries.length} contenu${entries.length > 1 ? "s" : ""} · lecture plein écran` : "Lire les notes ou générer le cours"}</small></span>
          <span class="ws-course-launch-arrow" aria-hidden="true">${uiIcon("external", 14)}</span>
        </button>
      </section>

      <section class="ws-chapter-metrics" aria-label="Indicateurs du chapitre">
        <article class="ws-chapter-metric ws-metric-mastery">
          <span>Maîtrise</span><strong>${masteryValue == null ? "—" : `${masteryValue} %`}</strong>
          <div class="ws-metric-track"><span style="width:${masteryWidth}%"></span></div>
        </article>
        <article class="ws-chapter-metric">
          <span>Séances</span><strong data-session-count>—</strong><small><span data-session-points>—</span> points cumulés</small>
        </article>
        <button class="ws-chapter-metric ws-metric-flash" type="button" data-tool="flashcards-review">
          <span>Flashcards dues</span><strong>${dueCards}</strong>
          <small>${flashcards.length ? `${flashcards.length} cartes · ouvrir la révision` : "Aucune carte — à générer"}</small>
        </button>
        <article class="ws-chapter-metric">
          <span>Quiz disponibles</span><strong>${quizzes.length}</strong><small>${quizzes.length ? "Activités prêtes à lancer" : "Activités à générer"}</small>
        </article>
      </section>

      <div class="ws-chapter-dashboard-grid">
        <div class="ws-chapter-dashboard-main">
          <section class="ws-dashboard-panel ws-dashboard-course">
            <header class="ws-dashboard-panel-head">
              <div><span class="ws-dashboard-eyebrow">CONTENU</span><h3>Cours récent</h3></div>
              ${latest ? `<span class="ws-dashboard-date">${esc(latest.label)}</span>` : ""}
            </header>
            ${coursePreview
              ? `<div class="ws-course-preview">${renderCourseMarkup(coursePreview)}</div>`
              : `<div class="ws-course-empty"><p>Aucun cours généré pour ce chapitre.${hasSources ? " Tes notes importées sont conservées — elles restent accessibles dans le lecteur de cours." : ""}</p></div>`}
            <div class="ws-course-tools">
              <span class="ws-dashboard-eyebrow">CONTENU & SUPPORTS</span>
              <div class="ws-course-tools-grid">
                ${chapterActionHTML("import", "upload", "Importer le cours", "PDF, photos avec OCR, vocal ou texte")}
                ${chapterActionHTML("course", "sparkle", "Construire le cours", "Organiser et compléter le contenu")}
                ${chapterActionHTML("flashcards", "cards", "Générer des flashcards", "Créer les cartes à partir du cours")}
                ${chapterActionHTML("activities", "quiz", "Générer des exercices", "Créer quiz et activités")}
                ${chapterActionHTML("export", "export", "Exporter", "Cours, visuels, lexique, exercices en PNG/JPG/PDF/DOCX")}
              </div>
            </div>
            <div class="ws-course-tools">
              <span class="ws-dashboard-eyebrow">VISUALISATIONS</span>
              <div class="ws-course-tools-grid">
                ${chapterActionHTML("mindmap", "mindmap", "Carte mentale", chapter.mind_card ? "Schéma arborescent du chapitre" : "Générée avec le cours")}
                ${diagramAllowed ? chapterActionHTML("diagram", "diagram", "Schéma animé", chapter.diagram ? "Diagramme du chapitre" : "Généré avec le cours") : ""}
                ${foreignLang ? chapterActionHTML("translations", "translate", "Traductions", trCount ? `${trCount} termes traduits` : "Lexique traduit + outil") : ""}
                ${hasLexicon(chapter) ? chapterActionHTML("definitions", "definitions", "Lexique", `${chapterLexicon(chapter).total} termes, notions et traductions`) : ""}
                ${chapterActionHTML("visuals-refresh", "sparkle", "Régénérer les visuels", "Carte mentale + schéma + lexique")}
              </div>
            </div>
          </section>

          <section class="ws-dashboard-panel ws-learning-path">
            <header class="ws-dashboard-panel-head">
              <div><span class="ws-dashboard-eyebrow">PARCOURS</span><h3>Travailler ce chapitre</h3></div>
              <button class="ws-inline-link" type="button" data-dashboard-scroll="chapterMethodLibrary">Toutes les méthodes <span aria-hidden="true">${uiIcon("arrow", 12)}</span></button>
            </header>
            <div class="ws-learning-path-grid">
              ${chapterActionHTML("learn", "learn", "Apprendre", "Tutorat guidé, notion par notion", "ws-path-learn")}
              ${chapterActionHTML("session-exercise", "exercise", "S’entraîner", "Exercices avec corrections", "ws-path-exercise")}
              ${chapterActionHTML("session-review", "cards", "Mémoriser", "Flashcards à réviser", "ws-path-review")}
              ${chapterActionHTML("quiz", "quiz", "Se tester", "Quiz et évaluation du cours", "ws-path-quiz")}
              ${chapterActionHTML("lumaquiz", "sparkle", "Quiz en direct", "LumaQuiz multijoueur — code à 6 chiffres", "ws-path-lumaquiz")}
            </div>
          </section>
        </div>

        <aside class="ws-chapter-dashboard-side">
          <section class="ws-dashboard-panel ws-dashboard-evaluation">
            <header class="ws-dashboard-panel-head">
              <div><span class="ws-dashboard-eyebrow">OBJECTIF</span><h3>Évaluation</h3></div>
              <span class="ws-dashboard-panel-icon">${chapterIcon("target")}</span>
            </header>
            <p>${testDate ? `Prochain contrôle : ${new Date(`${testDate}T12:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })}` : "Aucun contrôle n’est planifié."}</p>
            <div class="ws-eval-list">${evalsHTML}</div>
            <div class="ws-dashboard-button-row">
              <button class="ws-btn ws-btn-ghost" type="button" data-tool="evaluations">${chapterIcon("edit")} Gérer</button>
              <button class="ws-btn ws-btn-ghost" type="button" data-tool="examplan">${chapterIcon("calendar")} Planifier</button>
              <button class="ws-btn ws-btn-ghost${awaitingEvaluation ? " is-active" : ""}" type="button" data-tool="eval">${awaitingEvaluation ? "En attente" : "À évaluer"}</button>
            </div>
          </section>

          <section class="ws-dashboard-panel ws-dashboard-activity">
            <header class="ws-dashboard-panel-head">
              <div><span class="ws-dashboard-eyebrow">SUIVI</span><h3>Séances récentes</h3></div>
              <button class="ws-inline-link" type="button" data-tool="session-dashboard">Historique <span aria-hidden="true">${uiIcon("arrow", 12)}</span></button>
            </header>
            <div class="ws-dashboard-session-list" data-session-list><p class="ws-dashboard-empty">Chargement de l’activité…</p></div>
          </section>

          <section class="ws-dashboard-panel ws-dashboard-resources">
            <header class="ws-dashboard-panel-head">
              <div><span class="ws-dashboard-eyebrow">ASSISTANCE</span><h3>Aide & gestion</h3></div>
            </header>
            <div class="ws-resource-actions">
              ${chapterActionHTML("graph", "diagram", "Grapheur", "Fonctions, suites, dérivées et intégrales")}
              ${chapterActionHTML("translator", "translate", "Traducteur", "Navigateur local ou Gemini selon les réglages")}
              ${chapterActionHTML("ask", "message", "Questionner l’IA", "À propos du cours")}
              ${chapterActionHTML("editai", "sparkle", "Améliorer le cours", "Réécriture assistée")}
              ${chapterActionHTML("edit", "edit", "Modifier les données", "Matière et paramètres")}
            </div>
          </section>
        </aside>
      </div>
      ${chapterMethodLibraryHTML()}
    </section>`;
}

function openChapterCourse(chapter, { book = false } = {}) {
  const root = $("#modalRoot");
  const subject = subjectOfChapter(chapter);
  const isBook = book || flagOn(chapter.is_book);
  const diagramAllowed = flagOn(subject?.chapters_diagram);
  const foreignLang = flagOn(subject?.is_foreign_language);
  const kindLabel = isBook ? "Lecture" : "Cours";
  const courseText = chapterCourseText(chapter);
  const courseView = chapterCourseViewHTML(chapter);
  const hasAnyContent = courseView.hasGen || courseView.hasImp;
  const courseHTML = hasAnyContent
    ? `<div data-course-view-host>${courseView.html}</div>${!courseView.hasGen && !isBook
        ? `<div class="ws-course-reader-empty"><button class="ws-btn ws-btn-primary" type="button" data-generate-course>${chapterIcon("sparkle")} Générer le cours</button></div>`
        : ""}`
    : isBook
      ? `<div class="ws-course-reader-empty"><h3>Lecture vide</h3><p>Importe le contenu du livre depuis les réglages du chapitre.</p></div>`
      : `<div class="ws-course-reader-empty"><h3>Aucun cours généré</h3><p>Le cours affiché ici est celui construit par l'IA à partir de tes notes importées.</p><button class="ws-btn ws-btn-primary" type="button" data-generate-course>${chapterIcon("sparkle")} Générer le cours</button></div>`;

  root.hidden = false;
  root.innerHTML = `
    <div class="ws-modal-backdrop">
      <section class="ws-modal ws-modal-full ws-course-reader${isBook ? " ws-course-reader-book" : ""}" role="dialog" aria-modal="true" aria-label="${kindLabel} — ${esc(chapter.lesson_name || (isBook ? "Lecture" : "Chapitre"))}">
        <header class="ws-modal-head">
          <div class="ws-course-reader-title">
            <h2>${esc(chapter.lesson_name || kindLabel)}</h2>
            <p>${esc([subject?.subject_name, isBook ? "Lecture" : "", courseText ? "" : isBook ? "" : "Cours non généré"].filter(Boolean).join(" · "))}</p>
          </div>
          <button class="ws-icon-btn" type="button" data-close aria-label="Fermer ${kindLabel.toLowerCase()}">${uiIcon("x", 13)}</button>
        </header>
        <div class="ws-modal-body ws-course-reader-body">${courseHTML}${chapterDiagramCard(chapter)}</div>
        <footer class="ws-modal-foot">
          <span>${isBook ? "Lecture du livre" : "Lecture du cours"}</span>
          <span class="ws-course-reader-actions">
            <button class="ws-btn ws-btn-ghost" type="button" data-mindmap>Carte mentale</button>
            ${isBook ? "" : `<button class="ws-btn ws-btn-ghost" type="button" data-editai title="Décris la modification — l'IA réécrit uniquement le nécessaire (cours, texte importé, flashcards)">Modifier avec l'IA</button>`}
            ${isBook || !hasAnyContent ? "" : `<button class="ws-btn ws-btn-ghost" type="button" data-regen title="Remplace entièrement le cours par une nouvelle version générée — la version actuelle est archivée">Régénérer</button>`}
            ${diagramAllowed ? `<button class="ws-btn ws-btn-ghost" type="button" data-diagram>Schéma</button>` : ""}
            ${foreignLang ? `<button class="ws-btn ws-btn-ghost" type="button" data-translations>Traductions</button>` : ""}
            ${hasLexicon(chapter) ? `<button class="ws-btn ws-btn-ghost" type="button" data-definitions>Lexique (${chapterLexicon(chapter).total})</button>` : ""}
            <button class="ws-btn ws-btn-ghost" type="button" data-export>Exporter</button>
          </span>
          <button class="ws-btn ws-btn-ghost" type="button" data-close>Fermer</button>
        </footer>
      </section>
    </div>`;
  const close = () => { root.hidden = true; root.innerHTML = ""; };
  root.querySelectorAll("[data-close]").forEach((button) => button.addEventListener("click", close));
  root.querySelector(".ws-modal-backdrop").addEventListener("click", (event) => {
    if (event.target.classList.contains("ws-modal-backdrop")) close();
  });
  root.querySelector("[data-generate-course]")?.addEventListener("click", () => onChapterTool("course", chapter));
  bindCourseViewTabs(root, chapter);
  root.querySelector("[data-mindmap]")?.addEventListener("click", () => openMindMap(chapter));
  root.querySelector("[data-editai]")?.addEventListener("click", () => openEditCourseModal(chapter));
  root.querySelector("[data-regen]")?.addEventListener("click", () => onChapterTool("course", chapter));
  root.querySelector("[data-diagram]")?.addEventListener("click", () => openChapterDiagram(chapter));
  root.querySelector("[data-translations]")?.addEventListener("click", () =>
    openChapterTranslations(chapter, { subject, toast }));
  root.querySelector("[data-definitions]")?.addEventListener("click", () => openChapterDefinitions(chapter));
  root.querySelector("[data-export]")?.addEventListener("click", () => openChapterExport(chapter, {
    courseEntries: chapterCourseEntries(chapter),
    subjectName: subject?.subject_name || "",
    toast,
  }));
  // Le schéma embarqué dans le lecteur : ajuste la fonte des nœuds pour que
  // le texte ne soit jamais caché par les bords des blocs.
  requestAnimationFrame(() => fitDiagramText(root));
  setTimeout(() => { if (root.isConnected) fitDiagramText(root); }, 900);
}

function bindChapterDashboardTools(wrap, chapter) {
  wrap.querySelectorAll("[data-tool]").forEach((b) => b.addEventListener("click", () => onChapterTool(b.dataset.tool, chapter)));
  wrap.querySelectorAll("[data-dashboard-scroll]").forEach((button) => button.addEventListener("click", () => {
    wrap.querySelector(`#${button.dataset.dashboardScroll}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }));
  wrap.querySelectorAll("[data-method-category]").forEach((button) => button.addEventListener("click", () => {
    const selected = button.dataset.methodCategory;
    wrap.querySelectorAll("[data-method-category]").forEach((tab) => {
      const isSelected = tab.dataset.methodCategory === selected;
      tab.classList.toggle("is-active", isSelected);
      tab.setAttribute("aria-selected", String(isSelected));
    });
    wrap.querySelectorAll("[data-method-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.methodPanel !== selected;
    });
  }));
  wrap.querySelectorAll("[data-method-key]").forEach((button) => button.addEventListener("click", () => {
    const key = button.dataset.methodKey;
    if (key === "flashcards") return onChapterTool("session-review", chapter);
    if (key === "activities") return onChapterTool("quiz", chapter);
    startReviewMethod(chapter, key);
  }));
  apiLearning("sessions", { lesson_id: chapter.lesson_id }).then((data) => {
    if (!wrap.isConnected) return;
    const active = Array.isArray(data.sessions) ? data.sessions : [];
    const history = Array.isArray(data.history) ? data.history : [];
    wrap.querySelector("[data-session-count]").textContent = String(Number(data.session_count) || 0);
    wrap.querySelector("[data-session-points]").textContent = String(Number(data.points_total) || 0);
    const activityNames = { exercise: "Exercices", review: "Flashcards", test: "Quiz", guided: "Apprentissage guidé" };
    const recent = [
      ...active.map((session) => ({ session, active: true })),
      ...history.map((session) => ({ session, active: false })),
    ].slice(0, 4);
    wrap.querySelector("[data-session-list]").innerHTML = recent.length
      ? recent.map(({ session, active: isActive }) => {
        const date = session.saved_at || session.completed_at || session.created_at || "";
        const score = session.score == null || !Number.isFinite(Number(session.score)) ? "" : `${Math.round(Number(session.score))}%`;
        const status = isActive ? (session.status === "awaiting_save" ? "Bilan à enregistrer" : "À reprendre") : String(date).slice(0, 10);
        return `<article class="ws-dashboard-session">
          <span class="ws-dashboard-session-marker${isActive ? " is-active" : ""}"></span>
          <span class="ws-dashboard-session-copy"><strong>${esc(activityNames[session.activity_type] || session.method || "Séance")}</strong><small>${esc(status)}</small></span>
          <span class="ws-dashboard-session-score">${esc(score)}</span>
        </article>`;
      }).join("")
      : `<p class="ws-dashboard-empty">Aucune séance enregistrée pour ce chapitre.</p>`;
  }).catch((error) => {
    if (!wrap.isConnected) return;
    wrap.querySelector("[data-session-list]").innerHTML = `<p class="ws-dashboard-empty">Progression indisponible : ${esc(error.message)}</p>`;
  });
}

function renderDetail() {
  const sel = state.selected;
  const cfg = detailConfig();
  const row = sel.row;

  $("#dExpand").style.display = sel.kind === "chapter" ? "none" : "";
  $("#dEdit").title = sel.kind === "chapter" ? "Modifier le chapitre" : "Modifier tous les champs";
  $("#dTitle").textContent = row[cfg.titleKey] || "Sans titre";
  const doneBtn = $("#dToggleDone");
  doneBtn.style.display = cfg.showDoneToggle === false ? "none" : "";
  const isRepDetail = sel.kind === "task" && sel.table.includes("repeat");
  doneBtn.innerHTML = isRepDetail ? (row.next_date ? uiIcon("check", 14) : "—") : (row.is_done ? uiIcon("rotate-ccw", 14) : uiIcon("check", 14));
  doneBtn.classList.toggle("is-done", !isRepDetail && !!row.is_done);
  doneBtn.disabled = isRepDetail && !row.next_date;
  $("#dDelete").textContent = cfg.deleteLabel;
  $("#dDelete").classList.toggle("is-danger", cfg.isTrash);
  $("#dBadges").innerHTML = cfg.badges.map((b) => `<span class="ws-badge">${esc(b)}</span>`).join("");

  const wrap = $("#dFields");
  let html = cfg.sections.map((sec) => {
    const items = sec.fields.filter((f) =>
      detailHasValue(f, row) &&
      isTaskFieldVisible(f.key) &&
      (f.key in row || f.type === "reminder" || f.type === "recurrence" || f.type === "edblocks") &&
      (!f.tables || f.tables.includes(sel.table)) &&
      !(f.scope === "school" && row.scope === "extra") &&
      !(cfg.hideKeys || []).includes(f.key)
    ).map((f) => detailFieldHTML(f, row)).join("");
    return items ? `<div class="ws-dsec" data-detail-section="${esc(sec.title)}"><h3>${sec.title}</h3><div class="ws-dsec-body"><div class="ws-dsec-in"><div class="ws-dgrid">${items}</div></div></div></div>` : "";
  }).join("");

  if (cfg.tools) {
    html = `${chapterDashboardHTML(row)}${html}`;
    wrap.innerHTML = html;
    bindChapterDashboardTools(wrap, sel.row);
    return;
  }
  if (sel.kind === "task" && !cfg.isTrash) {
    const ch = row.chapter_id ? state.chapters.find((c) => String(c.lesson_id) === String(row.chapter_id)) : null;
    const subj = row.subject_id ? state.subjects.find((x) => String(x.subject_id) === String(row.subject_id)) : null;
    const lm = learnMethodDef(row.learn_method);
    const act = row.linked_action ? LINKED_ACTIONS.find((a) => a.value === row.linked_action) : null;
    if (ch || subj || lm || act) {
      const precise = ch && lm;
      html += `
      <div class="ws-dsec">
        <h3>Lien d’apprentissage</h3>
        <div class="ws-dsec-body"><div class="ws-dsec-in">
        <div class="ws-tools">
          ${precise ? `<button class="ws-btn ws-btn-primary" type="button" data-task-launch>${uiIcon("play", 13)} ${esc(lm.label)} — ${esc(ch.lesson_name || "chapitre")}</button>` : ""}
          ${ch ? `<button class="ws-btn ws-btn-ghost" type="button" data-goto-chapter>Ouvrir le chapitre — ${esc(ch.lesson_name || "chapitre")}</button>` : ""}
          ${!ch && subj ? `<button class="ws-btn ws-btn-ghost" type="button" data-goto-subject>Ouvrir la matière — ${esc(subj.subject_name || "matière")}</button>` : ""}
          ${act && ch ? `<button class="ws-btn ws-btn-ghost" type="button" data-linked-action>${esc(act.label)} — ${esc(ch.lesson_name || "chapitre")}</button>` : ""}
        </div>
        <p class="ws-tools-hint">${precise
          ? "Lance directement la séance avec la méthode choisie — la tâche sera cochée automatiquement à l'enregistrement."
          : ch ? "Ouvre le chapitre lié pour choisir une méthode ou un outil."
          : subj ? "Ouvre la matière liée pour choisir un chapitre."
          : "Choisis une méthode ou un chapitre pour rendre cette tâche lançable."}</p>
        </div></div>
      </div>`;
    }
  }
  if (sel.kind === "task" && !cfg.isTrash) {
    const parent = taskEntry(row.parenttasks_id);
    if (parent) {
      html += `
        <div class="ws-dsec">
          <h3>Tâche parente</h3>
          <div class="ws-dsec-body"><div class="ws-dsec-in">
            <div class="ws-subtask-list">
              <button class="ws-subtask-open ws-subtask-parent" type="button" data-parent-open data-table="${esc(parent.table)}" data-id="${Number(parent.row.task_id)}">
                <span class="ws-subtask-title">${esc(parent.row.title || "Sans titre")}</span>
                <span class="ws-subtask-meta">Ouvrir la tâche parente</span>
              </button>
            </div>
          </div></div>
        </div>`;
    }

    const children = subtasksOf(row);
    const childRows = children.map(({ table, row: child }) => {
        const isRepeat = table.includes("repeat");
        const done = isRepeat ? !child.next_date : Number(child.is_done) === 1;
        const date = child.next_date || child.remind_date;
        const meta = [
          table.startsWith("repeat_") ? "Récurrente" : table.includes("event") ? "Événement" : "Tâche",
          date ? String(date).slice(0, 10) : "",
        ].filter(Boolean).join(" · ");
        const canUnlink = Number(child.parenttasks_id) === Number(row.task_id) &&
          !taskReferenceIds(row.subtasks_id).has(Number(child.task_id));
        return `
          <div class="ws-subtask-row">
            <button class="ws-subtask-check${done ? " is-done" : ""}" type="button" data-subtask-toggle data-table="${esc(table)}" data-id="${Number(child.task_id)}" aria-label="${done ? "Marquer à faire" : "Marquer comme terminée"}" ${isRepeat && !child.next_date ? "disabled" : ""}>${done ? uiIcon("check", 12) : uiIcon("square", 11)}</button>
            <button class="ws-subtask-open" type="button" data-subtask-open data-table="${esc(table)}" data-id="${Number(child.task_id)}">
              <span class="ws-subtask-title${done ? " is-done" : ""}">${esc(child.title || "Sans titre")}</span>
              <span class="ws-subtask-meta">${esc(meta)}</span>
            </button>
            ${canUnlink ? `<button class="ws-icon-btn ws-subtask-unlink" type="button" data-subtask-unlink data-table="${esc(table)}" data-id="${Number(child.task_id)}" title="Détacher de cette tâche" aria-label="Détacher la sous-tâche">${uiIcon("external", 13)}</button>` : ""}
          </div>`;
      }).join("");
    html += `
      <div class="ws-dsec">
        <h3>Sous-tâches · ${children.length}</h3>
        <div class="ws-dsec-body"><div class="ws-dsec-in">
          <div class="ws-subtask-list">${childRows}</div>
          <div class="ws-subtask-actions">
            <button class="ws-btn ws-btn-ghost" type="button" data-subtask-add>+ Ajouter une sous-tâche</button>
            <button class="ws-btn ws-btn-ghost" type="button" data-subtask-gen>${uiIcon("sparkles", 13)} Générer des sous-tâches…</button>
          </div>
        </div></div>
      </div>`;
  }
  wrap.innerHTML = html;
  wrap.querySelector("[data-subtask-add]")?.addEventListener("click", () => {
    openEntityModal("task", null, null, {
      table: "tasks",
      useTemplate: false,
      hiddenFields: { parenttasks_id: Number(row.task_id) },
    });
  });
  wrap.querySelector("[data-subtask-gen]")?.addEventListener("click", () => {
    openSubtaskGenerator(row);
  });
  wrap.querySelectorAll("[data-subtask-open],[data-parent-open]").forEach((button) => {
    button.addEventListener("click", () => {
      const entry = taskEntry(Number(button.dataset.id));
      if (entry) openDetail({ kind: "task", ...entry, row: { ...entry.row } });
    });
  });
  wrap.querySelectorAll("[data-subtask-toggle]").forEach((button) => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await toggleTaskAndSyncEd({
          table: button.dataset.table,
          task_id: Number(button.dataset.id),
          today: dayKeyOf(new Date()),
        });
        await loadAll();
      } catch (e) {
        toast(e.message);
        button.disabled = false;
      }
    });
  });
  wrap.querySelectorAll("[data-subtask-unlink]").forEach((button) => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await apiTasks("update", {
          table: button.dataset.table,
          task_id: Number(button.dataset.id),
          fields: { parenttasks_id: null },
        });
        await loadAll();
      } catch (e) {
        toast(e.message);
        button.disabled = false;
      }
    });
  });
  wrap.querySelector("[data-task-launch]")?.addEventListener("click", () => {
    const ch = state.chapters.find((c) => String(c.lesson_id) === String(row.chapter_id));
    const lm = learnMethodDef(row.learn_method);
    if (ch && lm) startReviewMethod(ch, lm.key, { task_id: Number(row.task_id) });
  });
  wrap.querySelector("[data-goto-chapter]")?.addEventListener("click", () => {
    const ch = state.chapters.find((c) => String(c.lesson_id) === String(row.chapter_id));
    if (!ch) return;
    openChapterPage(ch);
  });
  wrap.querySelector("[data-goto-subject]")?.addEventListener("click", () => {
    const subj = state.subjects.find((x) => String(x.subject_id) === String(row.subject_id));
    if (!subj) return;
    state.currentSubject = subj;
    state.view = "subject";
    state.currentChapter = null;
    state.template = null;
    closeDetail();
    renderAll();
  });
  wrap.querySelector("[data-linked-action]")?.addEventListener("click", () => {
    const ch = state.chapters.find((c) => String(c.lesson_id) === String(row.chapter_id));
    if (ch && row.linked_action) onChapterTool(row.linked_action, ch);
  });
}

// Parse a chips field's stored value into a Set of selected option values.
function chipsSelected(f, value) {
  if (f.multi) {
    if (f.json) {
      const p = parseMaybeJSON(value);
      return new Set(Array.isArray(p) ? p.map(String) : []);
    }
    if (f.join) return new Set(String(value ?? "").split(",").map((s) => s.trim()).filter(Boolean));
    const p = parseMaybeJSON(value);
    if (Array.isArray(p)) return new Set(p.map(String));
    return value ? new Set([String(value)]) : new Set();
  }
  return new Set(value === null || value === undefined || value === "" ? [] : [String(value)]);
}

function chipsOptions(f, ctx) {
  let opts = f.optionsFrom ? (LOOKUP_FIELDS[f.optionsFrom]?.() || []) : (f.options || []);
  if (f.excludeSelf && ctx?.entity?.lesson_id) {
    opts = opts.filter((o) => String(o.value) !== String(ctx.entity.lesson_id));
  }
  return opts;
}

function fieldHTML(f, value, ctx = {}) {
  const id = `f_${f.key}`;
  const wide = ["textarea", "lines", "list", "period-ranges", "ai-note", "reminder", "info", "attachments", "course-days"].includes(f.type) || (f.type === "chips" && f.multi);
  let input = "";

  if (f.type === "course-days") {
    const days = ctx.entity?.courseDays || {};
    const currentDay = ctx.entity?.courseDate || "legacy";
    const dayKeys = Object.keys(days).sort((a, b) => a === "legacy" ? 1 : b === "legacy" ? -1 : a.localeCompare(b));
    if (currentDay !== "legacy" && !dayKeys.includes(currentDay)) dayKeys.push(currentDay);
    dayKeys.sort((a, b) => a === "legacy" ? 1 : b === "legacy" ? -1 : a.localeCompare(b));
    input = `<div data-course-body data-course-date="${esc(currentDay)}" data-course-days="${esc(JSON.stringify(days))}">
      <div class="ws-fchips cd-days" data-cd-days>${dayKeys.map((d) => `
        <button type="button" class="ws-fchip${d === currentDay ? " is-sel" : ""}" data-cd-day="${esc(d)}">${esc(d === "legacy" ? "Sans date" : d)}</button>`).join("")}</div>
      <div class="cd-add">
        <input type="date" data-cd-new aria-label="Date du jour de cours">
        <button class="ws-btn ws-btn-ghost" type="button" data-cd-add>+ Ajouter un jour</button>
        <button class="ws-btn ws-btn-ghost" type="button" data-cd-rename title="Déplace le jour affiché vers la date choisie — fonctionne pour tout contenu, importé ou non">Renommer la date</button>
      </div>
      <textarea id="${id}" rows="${f.rows || 10}" placeholder="${esc(f.placeholder || "")}">${esc(value ?? "")}</textarea>
      <span class="ws-field-hint">Choisissez un jour pour ajouter ou modifier le cours de cette journée — « + Ajouter un jour » crée une date, « Renommer la date » déplace le jour affiché vers la date saisie. Les autres dates restent conservées.</span>
    </div>`;
  } else if (f.type === "textarea") {
    input = `<textarea id="${id}" rows="${f.rows || 3}" placeholder="${esc(f.placeholder || "")}">${esc(value ?? "")}</textarea>`;
  } else if (f.type === "learning-method") {
    const selected = String(value ?? "");
    const methods = REVIEW_CATEGORIES.flatMap((cat) => cat.methods);
    const selectedIsKnown = methods.some((method) => String(method.key) === selected);
    input = `<select id="${id}" class="ws-learning-method-select">
      <option value="">Aucune méthode</option>
      ${selected && !selectedIsKnown ? `<option value="${esc(selected)}" selected>${esc(selected)}</option>` : ""}
      ${REVIEW_CATEGORIES.map((cat) => `<optgroup label="${esc(cat.title.replace(/^\d+\s*·\s*/, ""))}">${cat.methods.map((method) => `<option value="${esc(method.key)}" ${String(method.key) === selected ? "selected" : ""}>${esc(method.label)}</option>`).join("")}</optgroup>`).join("")}
    </select>
    <span class="ws-field-hint">${REVIEW_CATEGORIES.reduce((count, cat) => count + cat.methods.length, 0)} méthodes, regroupées par catégorie.</span>`;
  } else if (f.type === "icon-picker") {
    const sel = subjectIconId(value);
    const cells = SUBJECT_ICON_PICKER.map((id) =>
      `<button type="button" class="ws-icon-opt${sel === id ? " is-sel" : ""}" data-icon="${id}" title="Icône ${id}"><img src="${subjectIconURL(id)}" alt="" loading="lazy"></button>`);
    return `
      <div class="ws-field ws-field-wide">
        <span class="ws-field-label">${esc(f.label)}</span>
        <div class="ws-icon-picker" data-icon-picker="${f.key}">
          <button type="button" class="ws-icon-opt ws-icon-none${sel ? "" : " is-sel"}" data-icon="" title="Aucune icône">—</button>
          ${cells.join("")}
        </div>
      </div>`;
  } else if (f.type === "toggle") {
    const on = !!value;
    return `
      <div class="ws-field ws-field-check">
        <button type="button" class="ws-bool${on ? " is-on" : ""}" data-bool="${f.key}" aria-pressed="${on}">
          <span class="ws-bool-ico" aria-hidden="true">${uiIcon("check", 12)}</span><span class="ws-bool-txt">${esc(f.label)}</span>
        </button>
        ${f.hint ? `<span class="ws-field-hint">${esc(f.hint)}</span>` : ""}
      </div>`;
  } else if (f.type === "chips") {
    const opts = chipsOptions(f, ctx);
    const sel = chipsSelected(f, value);
    const extra = !f.multi && opts.length && !opts.some((o) => sel.has(String(o.value))) && sel.size
      ? [{ value: [...sel][0], label: [...sel][0] }] : [];
    const all = [...opts, ...extra];
    // Single-select chips for frequency-like fields: keep an unknown current value visible.
    const merged = f.options && !f.multi && value && !all.some((o) => String(o.value) === String(value))
      ? [...all, { value: String(value), label: String(value) }] : all;
    input = `<div class="ws-fchips" data-chips="${f.key}" data-multi="${f.multi ? "1" : "0"}">${merged.map((o) => `
      <button type="button" class="ws-fchip${sel.has(String(o.value)) ? " is-sel" : ""}" data-value="${esc(o.value)}" ${o.color ? `style="--chip:${esc(o.color)}"` : ""}>${o.color ? '<i class="ws-fchip-dot" aria-hidden="true"></i>' : ""}${esc(o.label)}</button>`).join("")}</div>`;
    if (!merged.length) input += `<span class="ws-field-hint">Aucune option pour le moment — gérez-les dans Réglages → Workspace.</span>`;
    return `
      <div class="ws-field ${wide ? "ws-field-wide" : ""}">
        <span class="ws-field-label">${esc(f.label)}</span>
        ${input}
      </div>`;
  } else if (f.type === "duration") {
    const mins = value === null || value === undefined || value === "" ? null : Math.round(Number(value));
    const has = mins !== null && Number.isFinite(mins) && mins > 0;
    input = `
      <div class="ws-dur">
        <input type="number" id="${id}_h" min="0" max="999" step="1" value="${has ? Math.floor(mins / 60) : ""}" placeholder="0">
        <span class="ws-dur-sep">h</span>
        <input type="number" id="${id}_m" min="0" max="59" step="1" value="${has ? mins % 60 : ""}" placeholder="0">
        <span class="ws-dur-sep">min</span>
      </div>
      <span class="ws-field-hint">Temps de travail estimé — facultatif.</span>`;
  } else if (f.type === "list") {
    const p = parseMaybeJSON(value);
    let items = Array.isArray(p) ? p : null;
    if (!items) {
      const t = toLines(value).trim();
      items = t ? t.split("\n").map((s) => s.trim()).filter(Boolean) : [];
    }
    // Steps may carry a per-item duration: { t: "texte", m: minutes }.
    items = items.map((x) => {
      if (x && typeof x === "object" && !Array.isArray(x)) {
        return { text: String(x.t ?? x.text ?? ""), mins: Number(x.m) > 0 ? Math.round(Number(x.m)) : null };
      }
      return { text: typeof x === "string" ? x : JSON.stringify(x), mins: null };
    });
    if (!items.length) items = [{ text: "", mins: null }];
    input = `<div class="ws-list" data-list="${f.key}">${items.map((v) => `
      <div class="ws-list-row${f.withDuration ? " has-dur is-sortable" : ""}">
        ${f.withDuration ? '<button type="button" class="ws-list-grip" data-step-grip aria-label="Déplacer l’étape" title="Glisser pour réordonner">⠿</button>' : ""}
        <input type="text" value="${esc(v.text)}" placeholder="${esc(f.placeholder || "")}">
        ${f.withDuration ? `<input type="number" class="ws-list-min" data-list-min min="0" max="9999" step="1" value="${v.mins ?? ""}" placeholder="min" title="Durée estimée de cette étape (minutes)">` : ""}
        <button type="button" class="ws-icon-btn" data-list-del title="Retirer">${uiIcon("x", 12)}</button>
      </div>`).join("")}
      <button type="button" class="ws-list-add" data-list-add>+ Ajouter</button>
    </div>`;
  } else if (f.type === "period-ranges") {
    return `
      <div class="ws-field ws-field-wide">
        <span class="ws-field-label">${esc(f.label)}</span>
        ${periodRangesHTML(value, f.key)}
      </div>`;
  } else if (f.type === "recurrence") {
    return `
      <div class="ws-field ws-field-wide">
        <span class="ws-field-label">${esc(f.label)}</span>
        ${recurrenceHTML(ctx.entity)}
      </div>`;
  } else if (f.type === "reminder") {
    const ad = parseMaybeJSON(ctx.entity?.additional_data);
    const adObj = ad && typeof ad === "object" && !Array.isArray(ad) ? ad : {};
    const mode = adObj.reminder_mode || (ctx.entity?.remind ? "same_day" : "none");
    const rtime = adObj.reminder_time || "";
    input = `
      <div class="ws-segmented ws-remseg" data-remseg>
        <button type="button" class="ws-seg" data-rem="none" data-active="${mode === "none"}">Aucun</button>
        <button type="button" class="ws-seg" data-rem="day_before" data-active="${mode === "day_before"}">La veille</button>
        <button type="button" class="ws-seg" data-rem="same_day" data-active="${mode === "same_day"}">Le jour même</button>
        <button type="button" class="ws-seg" data-rem="custom" data-active="${mode === "custom"}">Personnalisé</button>
      </div>
      <input type="time" class="ws-rem-time" data-rem-time value="${esc(rtime)}" ${mode === "custom" ? "" : "hidden"}>`;
  } else if (f.type === "ai-note") {
    const entityId = f.aiKind === "chapter" ? ctx.entity?.lesson_id : f.aiKind === "subject" ? ctx.entity?.subject_id : null;
    input = `
      <div class="ws-ainote-bar">
        <button type="button" class="ws-btn ws-btn-ghost" data-ai-gen data-ai-kind="${f.aiKind}" ${entityId ? `data-ai-id="${entityId}"` : ""}>${uiIcon("wand", 13)} Générer avec l'IA</button>
        <span class="ws-ainote-hint">Basé sur les informations du ${f.aiKind === "subject" ? "matière et ses chapitres" : "chapitre et sa matière"} — vous pouvez modifier le résultat.</span>
      </div>
      <textarea id="${id}" rows="3" placeholder="Laissez vide puis générez, ou écrivez votre propre note…">${esc(value ?? "")}</textarea>`;
  } else if (f.type === "edblocks") {
    return `
      <div class="ws-field ws-field-wide">
        <span class="ws-field-label">${esc(f.label)}</span>
        ${edBlocksFieldHTML(ctx.entity)}
      </div>`;
  } else if (f.type === "attachments") {
    return `
      <div class="ws-field ws-field-wide">
        <span class="ws-field-label">${esc(f.label)}</span>
        ${attFieldHTML(f, value, f.attKind || "items")}
      </div>`;
  } else if (f.type === "info") {
    const txt = INFO_FORMATTERS[f.key]?.(value) ?? "—";
    return `
      <div class="ws-field ws-field-wide">
        <span class="ws-field-label">${esc(f.label)}</span>
        <div class="ws-info">${esc(txt)}</div>
      </div>`;
  } else if (f.type === "datetime") {
    input = lumarisDateField({ id, value: toLocalInput(value), mode: "datetime" });
  } else if (f.type === "date") {
    input = lumarisDateField({ id, value: String(value ?? "").slice(0, 10), mode: "date" });
  } else if (f.type === "lines") {
    const raw = toLines(value);
    input = `${f.links ? linkChipsHTML(raw) : ""}<textarea id="${id}" rows="3" placeholder="${esc(f.placeholder || "")}">${esc(raw)}</textarea>`;
  } else if (f.type === "edsubject") {
    const ent = ctx.entity || {};
    return `
      <div class="ws-field ws-field-wide">
        <span class="ws-field-label">${esc(f.label)}</span>
        <div class="ws-edsubj" data-edsubj
          data-id="${esc(ent.ed_subject_id ?? "")}"
          data-code="${esc(ent.ed_subject_code ?? "")}"
          data-name="${esc(ent.ed_subject_name ?? "")}">
          <select data-edsubj-select><option value="">Chargement des matières…</option></select>
        </div>
        <span class="ws-field-hint">Associez cette matière Lumaris à une matière ÉcoleDirecte. Cela ne crée ni ne renomme aucune matière.</span>
      </div>`;
  } else if (f.type === "edhw") {
    const ad = parseMaybeJSON(ctx.entity?.additional_data);
    const adObj = ad && typeof ad === "object" && !Array.isArray(ad) ? ad : {};
    const syncOn = adObj.ed_sync === true;
    return `
      <div class="ws-field ws-field-wide">
        <span class="ws-field-label">${esc(f.label)}</span>
        <div class="ws-edhw" data-edhw data-current="${esc(value ?? "")}">
          <select data-edhw-select><option value="">Chargement des devoirs…</option></select>
          <label class="ws-edhw-sync"><input type="checkbox" data-edhw-sync ${syncOn ? "checked" : ""}> Synchroniser sur ÉcoleDirecte</label>
          <span class="ws-field-hint">Cocher la tâche coche/décoche le devoir sur ÉcoleDirecte — uniquement si la synchronisation est activée ici.</span>
        </div>
      </div>`;
  } else {
    input = `<input type="${f.type === "number" ? "number" : "text"}" id="${id}" value="${esc(value ?? "")}" placeholder="${esc(f.placeholder || "")}" ${f.type === "number" ? 'step="any"' : ""}>`;
  }

  return `
    <label class="ws-field ${wide ? "ws-field-wide" : ""}">
      <span class="ws-field-label">${esc(f.label)}</span>
      ${input}
    </label>`;
}

// Show/hide fields driven by the task table AND the scope (scolaire/extrascolaire)
// chips. Works in the creation/edit modal and in the detail panel.
function applyFieldVisibility(container) {
  const scopeVal = container.querySelector('[data-chips="scope"] .ws-fchip.is-sel')?.dataset.value || "";
  const table = container.closest("#modalRoot")?.dataset.taskTable || state.selected?.table || "";
  container.querySelectorAll(".ws-fcond").forEach((w) => {
    const ft = w.dataset.ftables ? w.dataset.ftables.split(",").filter(Boolean) : [];
    const tableOk = ft.length === 0 || ft.includes(table);
    const scopeOk = !(w.dataset.fscope === "school" && scopeVal === "extra");
    w.hidden = !(tableOk && scopeOk && isTaskFieldVisible(w.dataset.fkey));
  });
}

function collectFields(sections, titleKey, titleEl, root = document, prev = {}) {
  const fields = {};
  for (const sec of sections) {
    for (const f of sec.fields) {
      if (f.type === "info") continue; // AI-managed columns are never written back
      if (f.type === "course-days") {
        const editor = root.querySelector("[data-course-body]");
        if (!editor) continue;
        const days = parseMaybeJSON(editor.dataset.courseDays) || {};
        const date = editor.dataset.courseDate || "legacy";
        const text = root.querySelector(`#f_${f.key}`)?.value || "";
        if (text.trim()) days[date] = text;
        else delete days[date];
        fields[f.key] = serializeCourseDays(days);
        continue;
      }
      // Field filtered out for this table/scope — keep the stored value rather
      // than overwriting it with whatever the hidden input happens to hold.
      const cond = root.querySelector(`.ws-fcond[data-fkey="${f.key}"]`);
      if (cond?.hidden) continue;
      if (f.type === "toggle") {
        const b = root.querySelector(`[data-bool="${f.key}"]`);
        if (b) fields[f.key] = b.classList.contains("is-on") ? 1 : 0;
        continue;
      }
      if (f.type === "icon-picker") {
        const sel = root.querySelector(`[data-icon-picker="${f.key}"] .ws-icon-opt.is-sel`)?.dataset.icon;
        fields[f.key] = sel || null;
        continue;
      }
      if (f.type === "learning-method") {
        const select = root.querySelector(`#f_${f.key}`);
        if (select) fields[f.key] = select.value || null;
        continue;
      }
      if (f.type === "period-ranges") {
        const wrap = root.querySelector(`[data-period-ranges="${f.key}"]`);
        if (!wrap) continue;
        let legacy = [];
        try { legacy = JSON.parse(wrap.dataset.periodLegacy || "[]"); } catch { legacy = []; }
        const ranges = [...wrap.querySelectorAll(".ws-period-range")].map((row) => {
          const start = validCourseDay(row.querySelector("[data-period-start]")?.value);
          const end = validCourseDay(row.querySelector("[data-period-end]")?.value);
          if (!start || !end) return null;
          return start <= end ? { start, end } : { start: end, end: start };
        }).filter(Boolean);
        const entries = [...(Array.isArray(legacy) ? legacy : []), ...ranges];
        fields[f.key] = entries.length ? JSON.stringify(entries) : "";
        continue;
      }
      if (f.type === "chips") {
        const wrap = root.querySelector(`[data-chips="${f.key}"]`);
        if (!wrap) continue; // field filtered out of the DOM — keep stored value
        const sel = [...(wrap.querySelectorAll(".ws-fchip.is-sel") || [])].map((b) => b.dataset.value);
        if (f.multi) {
          if (f.json) fields[f.key] = JSON.stringify(sel.map((v) => (/^\d+$/.test(v) ? Number(v) : v)));
          else if (f.join) fields[f.key] = sel.join(f.join);
          else fields[f.key] = JSON.stringify(sel);
        } else {
          fields[f.key] = sel[0] !== undefined ? sel[0] : null;
        }
        continue;
      }
      if (f.type === "list") {
        const listEl = root.querySelector(`[data-list="${f.key}"]`);
        if (!listEl) continue; // field filtered out for this table — keep stored value
        const withDur = !!listEl.querySelector("[data-list-min]");
        const rows = [...listEl.querySelectorAll(".ws-list-row")].map((r) => {
          const text = r.querySelector("input[type='text']")?.value.trim() || "";
          if (!withDur) return text;
          const m = Number(r.querySelector("[data-list-min]")?.value);
          return m > 0 ? { t: text, m: Math.round(m) } : text;
        }).filter((x) => (typeof x === "string" ? x : x.t));
        fields[f.key] = JSON.stringify(rows);
        continue;
      }
      if (f.type === "duration") {
        const h = Number(root.querySelector(`#f_${f.key}_h`)?.value) || 0;
        const m = Number(root.querySelector(`#f_${f.key}_m`)?.value) || 0;
        fields[f.key] = h > 0 || m > 0 ? h * 60 + m : null;
        continue;
      }
      if (f.type === "recurrence") {
        const wrap = root.querySelector("[data-recurrence]");
        if (!wrap) continue; // not rendered for this table — keep stored values
        const freq = wrap.dataset.freq || "custom";
        fields.frequency = freq;
        // Merge onto additional_data already collected by the reminder field
        // (it runs earlier in the same form and writes the same key).
        const prevAd = parseMaybeJSON(fields.additional_data ?? prev.additional_data);
        const ad = prevAd && typeof prevAd === "object" && !Array.isArray(prevAd) ? { ...prevAd } : {};
        if (freq === "custom") {
          delete ad.recurrence;
        } else {
          const rec = { freq };
          const h = wrap?.querySelector("[data-rec-h]")?.value;
          const m = wrap?.querySelector("[data-rec-m]")?.value;
          if (h !== undefined && h !== "") rec.time = `${String(h).padStart(2, "0")}:${String(m ?? "0").padStart(2, "0")}`;
          if (freq === "weekly") {
            const days = [...(wrap?.querySelectorAll("[data-wd].is-sel") || [])].map((b) => Number(b.dataset.wd)).sort((a, b) => a - b);
            if (days.length) rec.days = days;
          } else if (freq === "monthly") {
            const mdoms = [...(wrap?.querySelectorAll("[data-dom].is-sel") || [])].map((b) => Number(b.dataset.dom)).sort((a, b) => a - b);
            if (mdoms.length === 1) rec.dom = mdoms[0];
            else if (mdoms.length) rec.doms = mdoms;
          } else if (freq === "yearly") {
            if (wrap?.querySelector("[data-rec-yearly-override]")?.checked) {
              const mo = Number(wrap.querySelector("[data-rec-month]")?.value);
              const dy = Number(wrap.querySelector("[data-rec-day]")?.value);
              if (mo >= 1 && mo <= 12) rec.month = mo;
              if (dy >= 1 && dy <= 31) rec.day = dy;
            }
          }
          // Exclusions (week-end / fériés / jours de cours) — partagées par
          // tous les moteurs d'occurrence (web, cron, iOS).
          const exclWrap = wrap?.querySelector("[data-recexcl]");
          if (exclWrap && !exclWrap.hidden) {
            const skip = {};
            if (exclWrap.querySelector('[data-excl="weekend"]')?.classList.contains("is-sel")) skip.weekend = true;
            if (exclWrap.querySelector('[data-excl="holidays"]')?.classList.contains("is-sel")) skip.holidays = true;
            const cdBox = exclWrap.querySelector('[data-excl="course_days"]');
            const cdDays = cdBox?.classList.contains("is-sel")
              ? String(cdBox.dataset.exclDays || "").split(",").map(Number).filter((n) => n >= 0 && n <= 6)
              : [];
            if (cdDays.length) skip.course_days = [...new Set(cdDays)].sort((a, b) => a - b);
            if (Object.keys(skip).length) rec.skip = skip;
          }
          ad.recurrence = rec;
        }
        fields.additional_data = Object.keys(ad).length ? JSON.stringify(ad) : "";
        continue;
      }
      if (f.type === "edblocks") {
        const hidden = root.querySelector("[data-edblocks] [data-ed-json]");
        if (!hidden) continue; // filtered out — keep stored value
        let blocks = [];
        try { blocks = JSON.parse(hidden.value || "[]"); } catch { blocks = []; }
        // Merge onto additional_data already written by reminder/recurrence
        // (they run earlier in section order and share the same key).
        const prevAd = parseMaybeJSON(fields.additional_data ?? prev.additional_data);
        const ad = prevAd && typeof prevAd === "object" && !Array.isArray(prevAd) ? { ...prevAd } : {};
        if (blocks.length) ad.ed_blocks = blocks; else delete ad.ed_blocks;
        fields.additional_data = Object.keys(ad).length ? JSON.stringify(ad) : "";
        continue;
      }
      if (f.type === "edsubject") {
        const wrap = root.querySelector("[data-edsubj]");
        const sel = wrap?.querySelector("[data-edsubj-select]");
        // Only write when the ED list actually loaded — a failed fetch must
        // never wipe the stored ed_subject_* values on save.
        if (!wrap || !sel || wrap.dataset.loaded !== "1") continue;
        let entry = null;
        try { entry = sel.value ? JSON.parse(sel.value) : null; } catch { entry = null; }
        fields.ed_subject_id = entry?.id ?? null;
        fields.ed_subject_code = entry?.code ?? null;
        fields.ed_subject_name = entry?.name ?? null;
        continue;
      }
      if (f.type === "edhw") {
        const wrap = root.querySelector("[data-edhw]");
        if (!wrap) continue; // filtered out — keep stored value
        fields.homeworks_id = wrap.querySelector("[data-edhw-select]")?.value || null;
        const sync = wrap.querySelector("[data-edhw-sync]")?.checked === true;
        // Merge onto additional_data written by earlier fields (reminder…).
        const prevAd = parseMaybeJSON(fields.additional_data ?? prev.additional_data);
        const ad = prevAd && typeof prevAd === "object" && !Array.isArray(prevAd) ? { ...prevAd } : {};
        if (sync) ad.ed_sync = true; else delete ad.ed_sync;
        fields.additional_data = Object.keys(ad).length ? JSON.stringify(ad) : "";
        continue;
      }
      if (f.type === "attachments") {
        const hid = root.querySelector(`[data-att-field="${f.key}"] [data-att-ids]`);
        if (!hid) continue; // filtered out — keep stored value
        fields[f.key] = attJSON(hid.value);
        continue;
      }
      if (f.type === "reminder") {
        const seg = root.querySelector("[data-remseg]");
        const mode = seg?.querySelector('.ws-seg[data-active="true"]')?.dataset.rem || "none";
        fields.remind = mode === "none" ? 0 : 1;
        const prevAd = parseMaybeJSON(prev.additional_data);
        const ad = prevAd && typeof prevAd === "object" && !Array.isArray(prevAd) ? { ...prevAd } : {};
        if (mode === "none") {
          delete ad.reminder_mode; delete ad.reminder_time;
        } else {
          ad.reminder_mode = mode;
          if (mode === "custom") ad.reminder_time = root.querySelector("[data-rem-time]")?.value || "";
          else delete ad.reminder_time;
        }
        fields.additional_data = Object.keys(ad).length ? JSON.stringify(ad) : "";
        continue;
      }
      const el = root.querySelector(`[id="f_${f.key}"]`);
      if (!el) continue;
      if (f.type === "checkbox") fields[f.key] = el.checked ? 1 : 0;
      else if (f.type === "number") fields[f.key] = el.value === "" ? null : Number(el.value);
      else if (f.type === "datetime") fields[f.key] = fromLocalInput(el.value);
      else if (f.type === "lines") fields[f.key] = fromLines(el.value);
      else fields[f.key] = el.value;
    }
  }
  if (titleKey && titleEl) fields[titleKey] = titleEl.value;
  return fields;
}

// Accepts minutes (number), "90", "1h30", "1h 30", "2h", "45min" → minutes.
function parseDurValue(v) {
  if (v === null || v === undefined || v === "") return 0;
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? Math.round(v) : 0;
  const s = String(v).trim().toLowerCase();
  const hm = s.match(/(?:(\d+(?:[.,]\d+)?)\s*h(?:eure?s?)?)?\s*(?:(\d+(?:[.,]\d+)?)\s*(?:min|m)?)?/);
  if (hm && (hm[1] || hm[2])) {
    const h = hm[1] ? parseFloat(hm[1].replace(",", ".")) : 0;
    const m = hm[2] ? parseFloat(hm[2].replace(",", ".")) : 0;
    return Math.round(h * 60 + m);
  }
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

// Reinject AI-estimated values into an open form (modal or detail panel).
// Writes the DOM controls only — nothing is submitted.
function applyAiFields(root, fields) {
  let applied = 0;
  for (const [key, v] of Object.entries(fields || {})) {
    if (v === undefined || v === null || v === "") continue;
    const k = CSS.escape(key);

    const boolEl = root.querySelector(`[data-bool="${k}"]`);
    if (boolEl) {
      const on = v === true || v === 1 || v === "1" || v === "true";
      boolEl.classList.toggle("is-on", on);
      boolEl.setAttribute("aria-pressed", on);
      applied++;
      continue;
    }

    const wrap = root.querySelector(`[data-chips="${k}"]`);
    if (wrap) {
      const vals = (Array.isArray(v) ? v : [v]).map(String);
      wrap.querySelectorAll(".ws-fchip").forEach((c) => c.classList.toggle("is-sel", vals.includes(c.dataset.value)));
      if (wrap.dataset.chips === "scope") applyFieldVisibility(root);
      applied++;
      continue;
    }

    const listEl = root.querySelector(`[data-list="${k}"]`);
    if (listEl) {
      const hasDur = listEl.dataset.list === "steps" || !!listEl.querySelector("[data-list-min]");
      const raw = Array.isArray(v) ? v : String(v).split("\n");
      const items = raw.map((x) => {
        if (x && typeof x === "object" && !Array.isArray(x)) return { text: String(x.t ?? x.text ?? ""), mins: Number(x.m) > 0 ? Math.round(Number(x.m)) : null };
        const m = String(x).match(/^(.*?)\s*[·|]\s*(\d+)\s*min?$/i);
        return m ? { text: m[1].trim(), mins: Number(m[2]) } : { text: String(x).trim(), mins: null };
      }).filter((x) => x.text);
      const addBtn = listEl.querySelector("[data-list-add]");
      listEl.querySelectorAll(".ws-list-row").forEach((r) => r.remove());
      for (const it of items) {
        const row = document.createElement("div");
        row.className = `ws-list-row${hasDur ? " has-dur is-sortable" : ""}`;
        row.innerHTML = `${hasDur ? '<button type="button" class="ws-list-grip" data-step-grip aria-label="Déplacer l’étape" title="Glisser pour réordonner">⠿</button>' : ""}<input type="text" value="${esc(it.text)}">${hasDur ? `<input type="number" class="ws-list-min" data-list-min min="0" max="9999" step="1" value="${it.mins ?? ""}" placeholder="min">` : ""}<button type="button" class="ws-icon-btn" data-list-del title="Retirer">${uiIcon("x", 12)}</button>`;
        listEl.insertBefore(row, addBtn);
      }
      applied++;
      continue;
    }

    const durH = root.querySelector(`#f_${k}_h`);
    if (durH) {
      const mins = parseDurValue(v);
      durH.value = mins ? Math.floor(mins / 60) : "";
      const durM = root.querySelector(`#f_${k}_m`);
      if (durM) durM.value = mins ? mins % 60 : "";
      applied++;
      continue;
    }

    const el = root.querySelector(`#f_${k}`);
    if (el) {
      const lp = el.closest("[data-lp-wrap]");
      if (lp) {
        // Date pickers store a local "YYYY-MM-DD[THH:mm]" in a hidden input.
        let s = String(v);
        if (lp.dataset.lpMode === "datetime" && /^\d{4}-\d{2}-\d{2}$/.test(s)) s += "T12:00";
        if (lp.dataset.lpMode === "date" && s.length > 10) s = s.slice(0, 10);
        el.value = s;
      } else {
        el.value = Array.isArray(v) ? v.join("\n") : String(v);
      }
      applied++;
    }
  }
  refreshDatePickerLabels(root);
  return applied;
}

// ================= Field interactions (delegated: modal + detail panel) =================
function collectAiContext(scope, kind) {
  const parts = [];
  scope.querySelectorAll("input[id^='f_'], textarea[id^='f_'], select[id^='f_']").forEach((el) => {
    const v = (el.value || "").trim();
    if (!v) return;
    const key = el.id.slice(2);
    parts.push(`${key}: ${v.length > 6000 ? `${v.slice(0, 6000)}…` : v}`);
  });
  if (kind === "chapter") {
    const sid = scope.querySelector('[data-chips="subject_id"] .ws-fchip.is-sel')?.dataset.value;
    const sub = state.subjects.find((s) => String(s.subject_id) === String(sid));
    if (sub?.subject_name) parts.unshift(`subject_name: ${sub.subject_name}`);
    if (sub?.teacher_notes) parts.unshift(`subject_teacher_notes: ${sub.teacher_notes}`);
  }
  return parts.join("\n").slice(0, 14000);
}

async function runAiComment(btn) {
  const field = btn.closest(".ws-field");
  const ta = field?.querySelector("textarea");
  const scope = btn.closest(".ws-modal, #detailPanel") || document;
  const { aiKind: kind, aiId: id } = btn.dataset;
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = "Génération…";
  try {
    let payload;
    if (kind === "chapter" && id) payload = { lesson_id: Number(id) };
    else if (kind === "subject" && id) payload = { subject_id: Number(id) };
    else payload = { context: collectAiContext(scope, kind) };
    const res = await apiLearning("ai-comment", payload);
    if (ta) { ta.value = res.comment || ""; ta.focus(); }
    toast("Commentaire généré");
  } catch (e) { toast(e.message); }
  btn.disabled = false; btn.textContent = old;
}

function bindFieldInteractions() {
  document.addEventListener("change", (e) => {
    const target = e.target;
    const wrap = target.closest?.("[data-recurrence]");
    if (target.matches?.("[data-rec-yearly-override]") && wrap) {
      const dateRow = wrap.querySelector("[data-rec-yearly-date]");
      if (dateRow) dateRow.hidden = !target.checked;
      if (target.checked) {
        const container = target.closest(".ws-modal") || target.closest("#detailPanel");
        const anchorInput = container?.querySelector("#f_remind_date");
        const date = anchorInput?.value ? taskDate(anchorInput.value) : null;
        if (date && !isNaN(date)) {
          const month = wrap.querySelector("[data-rec-month]");
          const day = wrap.querySelector("[data-rec-day]");
          if (month) month.value = String(date.getMonth() + 1);
          if (day) day.value = String(date.getDate());
        }
      }
      return;
    }
    if (target.id === "f_remind_date") {
      const container = target.closest(".ws-modal") || target.closest("#detailPanel") || document;
      container.querySelectorAll("[data-recurrence] [data-rec-yearly-override]:not(:checked)").forEach((toggle) => {
        const recWrap = toggle.closest("[data-recurrence]");
        const date = target.value ? taskDate(target.value) : null;
        if (!recWrap || !date || isNaN(date)) return;
        const month = recWrap.querySelector("[data-rec-month]");
        const day = recWrap.querySelector("[data-rec-day]");
        if (month) month.value = String(date.getMonth() + 1);
        if (day) day.value = String(date.getDate());
      });
    }
    if (target.matches?.("[data-period-start], [data-period-end]")) {
      const row = target.closest(".ws-period-range");
      const start = row?.querySelector("[data-period-start]");
      const end = row?.querySelector("[data-period-end]");
      if (start?.value && end?.value && start.value > end.value) {
        if (target.matches("[data-period-start]")) end.value = start.value;
        else start.value = end.value;
        refreshDatePickerLabels(row);
      }
    }
  });
  document.addEventListener("click", (e) => {
    const gen = e.target.closest("[data-ai-gen]");
    if (gen) { e.preventDefault(); runAiComment(gen); return; }

    const chip = e.target.closest(".ws-fchip");
    if (chip && chip.closest("[data-chips]")) {
      const wrap = chip.closest("[data-chips]");
      const taskForm = chip.closest(".ws-modal-form")?.dataset.formKind === "task";
      if (wrap.dataset.multi === "1") chip.classList.toggle("is-sel");
      else if (chip.classList.contains("is-sel") && (taskForm || wrap.dataset.chips === "methods_id")) {
        chip.classList.remove("is-sel");
      } else {
        wrap.querySelectorAll(".ws-fchip.is-sel").forEach((c) => c.classList.remove("is-sel"));
        chip.classList.add("is-sel");
      }
      if (wrap.dataset.chips === "scope") {
        const container = chip.closest(".ws-modal") || chip.closest("#detailPanel") || document;
        applyFieldVisibility(container);
      }
      return;
    }

    const bool = e.target.closest("[data-bool]");
    if (bool) {
      bool.classList.toggle("is-on");
      bool.setAttribute("aria-pressed", bool.classList.contains("is-on"));
      return;
    }

    const iconOpt = e.target.closest(".ws-icon-opt");
    if (iconOpt && iconOpt.closest("[data-icon-picker]")) {
      const wrap = iconOpt.closest("[data-icon-picker]");
      wrap.querySelectorAll(".ws-icon-opt.is-sel").forEach((o) => o.classList.remove("is-sel"));
      iconOpt.classList.add("is-sel");
      return;
    }

    const rf = e.target.closest("[data-rf]");
    if (rf) {
      const wrap = rf.closest("[data-recurrence]");
      wrap.dataset.freq = rf.dataset.rf;
      wrap.querySelectorAll("[data-rf]").forEach((s) => s.setAttribute("data-active", s === rf ? "true" : "false"));
      wrap.querySelectorAll("[data-recfreq]").forEach((c) => { c.hidden = c.dataset.recfreq !== rf.dataset.rf; });
      const options = wrap.querySelector("[data-rec-options]");
      if (options) options.hidden = rf.dataset.rf === "custom";
      return;
    }

    const exclBox = e.target.closest("[data-excl]");
    if (exclBox) {
      // « Jours de cours » → résout les weekdays depuis l'emploi du temps
      // (matière sélectionnée, sinon tous les cours) au premier cochage.
      const enable = !exclBox.classList.contains("is-sel");
      if (exclBox.dataset.excl === "course_days" && enable && !exclBox.dataset.exclDays) {
        const container = exclBox.closest(".ws-modal") || exclBox.closest("#detailPanel") || document;
        const sid = container.querySelector('[data-chips="subject_id"] .ws-fchip.is-sel')?.dataset.value;
        const subj = sid ? state.subjects.find((s) => String(s.subject_id) === String(sid)) : null;
        exclBox.disabled = true;
        classDaysFor(subj?.subject_name || "")
          .then((days) => {
            if (!days.size) {
              toast("Aucun jour de cours trouvé dans l'emploi du temps");
              return;
            }
            const sorted = [...days].sort((a, b) => a - b);
            exclBox.dataset.exclDays = sorted.join(",");
            const lbl = exclBox.querySelector(".ws-rec-excl-days");
            if (lbl) lbl.textContent = ` (${sorted.map((d) => ["dim", "lun", "mar", "mer", "jeu", "ven", "sam"][d]).join(", ")})`;
            exclBox.classList.add("is-sel");
            exclBox.setAttribute("aria-pressed", "true");
            toast(`${days.size} jour${days.size > 1 ? "s" : ""} de cours exclus${subj ? ` — ${subj.subject_name}` : ""}`);
          })
          .catch((err) => {
            toast(err?.message || "Emploi du temps indisponible");
          })
          .finally(() => { exclBox.disabled = false; });
      } else {
        exclBox.classList.toggle("is-sel", enable);
        exclBox.setAttribute("aria-pressed", String(enable));
      }
      return;
    }

    const periodAdd = e.target.closest("[data-period-add]");
    if (periodAdd) {
      const list = periodAdd.closest("[data-period-ranges]")?.querySelector(".ws-period-range-list");
      if (list) {
        list.insertAdjacentHTML("beforeend", periodRangeRowHTML());
        refreshDatePickerLabels(list);
      }
      return;
    }

    const periodDel = e.target.closest("[data-period-del]");
    if (periodDel) { periodDel.closest(".ws-period-range")?.remove(); return; }

    const wd = e.target.closest("[data-wd],[data-dom]");
    if (wd) { wd.classList.toggle("is-sel"); return; }

    const recPreset = e.target.closest("[data-rec-preset]");
    if (recPreset) {
      const wrap = recPreset.closest("[data-recurrence]");
      const days = recPreset.dataset.recPreset === "weekend" ? [0, 6] : [1, 2, 3, 4, 5];
      wrap?.querySelectorAll("[data-wd]").forEach((c) => c.classList.toggle("is-sel", days.includes(Number(c.dataset.wd))));
      return;
    }

    const recClass = e.target.closest("[data-rec-classdays]");
    if (recClass) {
      const wrap = recClass.closest("[data-recurrence]");
      const container = recClass.closest(".ws-modal") || recClass.closest("#detailPanel") || document;
      const sid = container.querySelector('[data-chips="subject_id"] .ws-fchip.is-sel')?.dataset.value;
      const subj = sid ? state.subjects.find((s) => String(s.subject_id) === String(sid)) : null;
      recClass.disabled = true;
      const old = recClass.textContent;
      recClass.textContent = "Chargement…";
      classDaysFor(subj?.subject_name || "")
        .then((days) => {
          if (!days.size) { toast("Aucun jour de cours trouvé dans l'emploi du temps"); return; }
          wrap?.querySelectorAll("[data-wd]").forEach((c) => c.classList.toggle("is-sel", days.has(Number(c.dataset.wd))));
          toast(`${days.size} jour${days.size > 1 ? "s" : ""} de cours coché${days.size > 1 ? "s" : ""}${subj ? ` — ${subj.subject_name}` : ""}`);
        })
        .catch((err) => toast(err?.message || "Emploi du temps indisponible"))
        .finally(() => { recClass.disabled = false; recClass.textContent = old; });
      return;
    }

    const seg = e.target.closest("[data-remseg] .ws-seg");
    if (seg) {
      const segWrap = seg.closest("[data-remseg]");
      const taskForm = seg.closest(".ws-modal-form")?.dataset.formKind === "task";
      const deselect = taskForm && seg.getAttribute("data-active") === "true";
      segWrap.querySelectorAll(".ws-seg").forEach((s) => s.setAttribute("data-active", String(!deselect && s === seg)));
      const time = segWrap.parentElement?.querySelector("[data-rem-time]");
      if (time) time.hidden = deselect || seg.dataset.rem !== "custom";
      return;
    }

    const del = e.target.closest("[data-list-del]");
    if (del) { del.closest(".ws-list-row")?.remove(); return; }

    const add = e.target.closest("[data-list-add]");
    if (add) {
      const list = add.closest("[data-list]");
      const hasDur = list.dataset.list === "steps" || !!list.querySelector("[data-list-min]");
      const row = document.createElement("div");
      row.className = `ws-list-row${hasDur ? " has-dur is-sortable" : ""}`;
      const ph = list.querySelector(".ws-list-row input")?.placeholder || "";
      row.innerHTML = `${hasDur ? '<button type="button" class="ws-list-grip" data-step-grip aria-label="Déplacer l’étape" title="Glisser pour réordonner">⠿</button>' : ""}<input type="text" placeholder="${esc(ph)}">${hasDur ? `<input type="number" class="ws-list-min" data-list-min min="0" max="9999" step="1" placeholder="min" title="Durée estimée de cette étape (minutes)">` : ""}<button type="button" class="ws-icon-btn" data-list-del title="Retirer">${uiIcon("x", 12)}</button>`;
      list.insertBefore(row, add);
      row.querySelector("input")?.focus();
      return;
    }

    // ----- ÉcoleDirecte interaction blocks -----
    const edAdd = e.target.closest("[data-ed-add]");
    if (edAdd) {
      const field = edAdd.closest("[data-edblocks]");
      const rows = field?.querySelector(".ed-rows");
      if (rows) {
        const tmp = document.createElement("div");
        tmp.innerHTML = edBlockRowHTML(newEdBlock());
        const rowEl = tmp.firstElementChild;
        rows.appendChild(rowEl);
        syncEdBlocks(field);
        hydrateEdBlocks(field);
        rowEl.querySelector("[data-ed-title]")?.focus();
      }
      return;
    }

    const edDel = e.target.closest("[data-ed-del]");
    if (edDel) {
      const row = edDel.closest("[data-edrow]");
      const field = edDel.closest("[data-edblocks]");
      row?.remove();
      if (field) syncEdBlocks(field);
      return;
    }
  });

  // ED block editor inputs → keep the hidden JSON in sync; preset/mode
  // changes also refresh the live region.
  const onEdEdit = (e) => {
    const t = e.target;
    if (!t.matches("[data-ed-title], [data-ed-preset], [data-ed-mode]")) return;
    const field = t.closest("[data-edblocks]");
    if (!field) return;
    syncEdBlocks(field);
    if (t.matches("[data-ed-preset], [data-ed-mode]")) hydrateEdBlocks(field);
  };
  document.addEventListener("input", onEdEdit);
  document.addEventListener("change", onEdEdit);
}

// idDevoir → human label, filled by hydrateEdhw for the detail panel.
const edHwLabelCache = new Map();

// Populate every ED devoir picker ([data-edhw]) inside a rendered form.
// Options come from edHomeworkOptions() (D1 mirror first, ED feed fallback).
async function hydrateEdhw(root) {
  const wraps = [...(root.querySelectorAll?.("[data-edhw]") || [])];
  if (!wraps.length) return;
  let opts = [];
  try { opts = await edHomeworkOptions(); } catch { opts = []; }
  for (const o of opts || []) edHwLabelCache.set(String(o.value), o.label);
  for (const wrap of wraps) {
    const sel = wrap.querySelector("[data-edhw-select]");
    if (!sel) continue;
    const cur = String(wrap.dataset.current || "");
    const options = (opts || []).map((o) => ({
      value: String(o.value),
      label: `${o.label}${o.done ? " (fait)" : ""}`,
    }));
    if (cur && !options.some((o) => o.value === cur)) {
      options.unshift({ value: cur, label: `Devoir ${cur} (hors liste)` });
    }
    sel.innerHTML = `<option value="">${options.length ? "— Aucun devoir —" : "Aucun devoir ED connu —"}</option>` +
      options.map((o) => `<option value="${esc(o.value)}"${o.value === cur ? " selected" : ""}>${esc(o.label)}</option>`).join("");
  }
}

// Populate every ED subject picker ([data-edsubj]) inside a rendered form.
// Options are the live ÉcoleDirecte matières ({id, code, name}); selecting one
// writes ed_subject_id/code/name invisibly on collect. dataset.loaded marks a
// successful fetch so collectFields never wipes stored values on failure.
async function hydrateEdsubj(root) {
  const wraps = [...(root.querySelectorAll?.("[data-edsubj]") || [])];
  if (!wraps.length) return;
  let entries = [];
  let loadError = "";
  try {
    const data = await apiEd("subjects");
    if (data?.ok === false || data?.error) throw new Error(data?.error || "Liste des matières ÉcoleDirecte indisponible.");
    entries = data?.subjects || data?.resp?.subjects || (Array.isArray(data) ? data : []);
  } catch (error) {
    entries = null;
    loadError = error?.message || "Impossible de charger les matières ÉcoleDirecte.";
  }
  if (!Array.isArray(entries)) {
    for (const wrap of wraps) {
      const sel = wrap.querySelector("[data-edsubj-select]");
      if (sel) sel.innerHTML = `<option value="">Liste ÉcoleDirecte indisponible</option>`;
      const hint = wrap.closest(".ws-field")?.querySelector(".ws-field-hint");
      if (hint && loadError) hint.textContent = loadError;
    }
    return; // preserve the stored link when the ED mirror is unavailable
  }
  const list = entries
    .map((e) => ({
      id: e?.id ?? e?.idMatiere ?? null,
      code: e?.code ?? e?.codeMatiere ?? null,
      name: String(e?.name ?? e?.libelle ?? "").trim(),
    }))
    .filter((e) => e.name)
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
  for (const wrap of wraps) {
    const sel = wrap.querySelector("[data-edsubj-select]");
    if (!sel) continue;
    const curId = String(wrap.dataset.id || "");
    const curCode = String(wrap.dataset.code || "");
    const curName = String(wrap.dataset.name || "");
    const options = list.map((e) => ({
      ...e,
      value: JSON.stringify({ id: e.id, code: e.code, name: e.name }),
    }));
    let selIdx = -1;
    if (curId) selIdx = options.findIndex((o) => String(o.id) === curId);
    if (selIdx < 0 && curCode) selIdx = options.findIndex((o) => String(o.code) === curCode);
    if (selIdx < 0 && curName) selIdx = options.findIndex((o) => o.name.toLowerCase() === curName.toLowerCase());
    if ((curId || curCode || curName) && selIdx < 0) {
      // Stored ED link doesn't match the live list — keep it selectable so
      // saving the form doesn't silently drop it.
      options.unshift({
        id: curId || null, code: curCode || null, name: curName || "Matière ED actuelle",
        value: JSON.stringify({ id: curId || null, code: curCode || null, name: curName || null }),
        current: true,
      });
      selIdx = 0;
    }
    sel.innerHTML = `<option value="">${list.length ? "— Choisir une matière ED —" : "Aucune matière ED disponible — synchronisez les données ÉcoleDirecte."}</option>` +
      options.map((o, i) => `<option value="${esc(o.value)}"${i === selIdx ? " selected" : ""}>${esc(o.name)}${o.current ? " (actuelle)" : ""}</option>`).join("");
    wrap.dataset.loaded = "1";
    const hint = wrap.closest(".ws-field")?.querySelector(".ws-field-hint");
    if (hint && list.length === 0) hint.textContent = "Synchronisez les notes, devoirs ou le planning ÉcoleDirecte depuis un appareil pour charger la liste des matières.";
  }
}

// ================= Creation / edit modal =================
// opts: { fullscreen, table (task), template }
// ================= ED homework suggestions =================
// The "+" button reveals "✨ Devoirs" on hover: lists undone ÉcoleDirecte
// homeworks and prefills the task form (never submits). The created task
// stores homeworks_id + the matched subject, so toggling it checks the
// devoir on ÉcoleDirecte via the API.

function matchSubjectForDevoir(devoir, subjectName) {
  const matiere = devoir?.matiere ?? {};
  const edId = matiere.id ?? matiere.idMatiere ?? devoir?.idMatiere ?? devoir?.matiereId ?? null;
  const edCode = matiere.code ?? devoir?.codeMatiere ?? null;
  const name = String(subjectName ?? "").trim().toLowerCase();
  let s = state.subjects.find((x) =>
    (edId != null && edId !== "" && String(x.ed_subject_id ?? "") === String(edId)) ||
    (edCode != null && edCode !== "" && String(x.ed_subject_code ?? "") === String(edCode)));
  if (!s && name) {
    s = state.subjects.find((x) => String(x.ed_subject_name ?? "").trim().toLowerCase() === name)
      || state.subjects.find((x) => String(x.subject_name ?? "").trim().toLowerCase() === name);
  }
  return s || null;
}

function applyHomeworkSuggestion(it, syncEd = false) {
  const d = it.devoir || {};
  const matiere = d?.matiere ?? {};
  const matched = matchSubjectForDevoir(d, it.subject);
  const bodyText = typeof d?.contenu === "string" && d.contenu.trim() ? d.contenu.trim().slice(0, 2000) : "";
  const values = {
    title: it.title,
    text_body: bodyText,
    scope: "school",
    is_homework: 1,
    homeworks_id: it.id,
    remind_date: `${it.date}T12:00:00`,
  };
  if (matched) values.subject_id = String(matched.subject_id);
  const ad = {
    ed_homework_id: it.id,
    ed_homework_date: it.date,
    ed_subject_id: matiere?.id ?? matiere?.idMatiere ?? d?.idMatiere ?? d?.matiereId ?? null,
    ed_subject_code: matiere?.code ?? d?.codeMatiere ?? null,
    ed_subject_name: it.subject ?? matiere?.libelle ?? matiere?.nom ?? null,
    suggested_from: "ed",
  };
  if (syncEd) ad.ed_sync = true;
  const hiddenFields = { additional_data: JSON.stringify(ad) };
  const root = $("#modalRoot");
  root.hidden = true;
  root.innerHTML = "";
  openEntityModal("task", null, values, { template: state.template, hiddenFields });
}

async function openHomeworkSuggestions() {
  const root = $("#modalRoot");
  root.hidden = false;
  root.innerHTML = `
    <div class="ws-modal-backdrop">
      <div class="ws-modal ws-modal-form" role="dialog" aria-modal="true">
        <div class="ws-modal-head"><h2>Devoirs</h2><button class="ws-icon-btn" type="button" data-close>${uiIcon("x", 13)}</button></div>
        <div class="ws-suggest-tabs">
          <button class="ws-suggest-tab is-active" type="button" data-tab="suggest">Suggestions ÉcoleDirecte</button>
          <button class="ws-suggest-tab" type="button" data-tab="pending">À valider <span class="ws-suggest-count" data-pending-count hidden></span></button>
          <button class="ws-suggest-tab" type="button" data-tab="d1">Copie D1</button>
        </div>
        <div class="ws-modal-body"><div class="ws-suggest-empty">Chargement…</div></div>
        <div class="ws-modal-foot" data-foot-suggest><label class="ws-edhw-sync"><input type="checkbox" data-suggest-edsync> Synchroniser les devoirs sur ÉcoleDirecte</label></div>
      </div>
    </div>`;
  const close = () => { root.hidden = true; root.innerHTML = ""; };
  root.querySelector("[data-close]").addEventListener("click", close);
  root.querySelector(".ws-modal-backdrop").addEventListener("click", (e) => { if (e.target.classList.contains("ws-modal-backdrop")) close(); });
  const body = root.querySelector(".ws-modal-body");
  const foot = root.querySelector("[data-foot-suggest]");
  const countBadge = root.querySelector("[data-pending-count]");
  let tab = "suggest";

  const setTab = (t) => {
    tab = t;
    root.querySelectorAll(".ws-suggest-tab").forEach((b) => b.classList.toggle("is-active", b.dataset.tab === t));
    foot.hidden = t !== "suggest";
    if (t === "suggest") renderSuggestions();
    else if (t === "pending") renderPending();
    else renderD1Copy();
  };
  root.querySelectorAll(".ws-suggest-tab").forEach((b) => b.addEventListener("click", () => setTab(b.dataset.tab)));

  // --- Tab 1: ED devoir feed (unchanged behaviour) ---
  async function renderSuggestions() {
    body.innerHTML = `<div class="ws-suggest-empty">Chargement des devoirs…</div>`;
    let resp;
    try {
      resp = await apiEd("homeworks", { headers: { filter: "true" } });
    } catch (e) {
      body.innerHTML = `<div class="ws-suggest-empty">Impossible de charger les devoirs (${esc(e.message || "Erreur")}).</div>`;
      return;
    }
    if (resp?.error || resp?.ok === false) {
      body.textContent = "Reconnecte ÉcoleDirecte pour charger les devoirs.";
      return;
    }
    let byDate = resp?.data && typeof resp.data === "object" ? resp.data : {};
    let staleNote = resp?._mirror ? '<p class="edc-note">Devoirs de la dernière synchronisation.</p>' : "";
    const items = [];
    for (const [date, list] of Object.entries(byDate)) {
      if (!Array.isArray(list)) continue;
      for (const d of list) {
        const f = hwFields(d);
        if (f.done || !f.id) continue;
        items.push({ date, devoir: d, ...f });
      }
    }
    items.sort((a, b) => a.date.localeCompare(b.date));
    if (!items.length) {
      body.innerHTML = `${staleNote}<div class="ws-suggest-empty">Aucun devoir en attente.</div>`;
      return;
    }
    body.innerHTML = `${staleNote}<div class="ws-suggest-list">${items.map((it, i) => `
      <button class="ws-suggest-item" type="button" data-i="${i}">
        <span class="ws-suggest-date">${esc(fmtFilterDay(it.date))}</span>
        <span class="ws-suggest-body">
          <span class="ws-suggest-title">${esc(it.title)}</span>
          <span class="ws-suggest-sub">${esc([it.subject, "ÉcoleDirecte"].filter(Boolean).join(" · "))}</span>
        </span>
        <span class="ws-btn ws-btn-ghost">Utiliser</span>
      </button>`).join("")}</div>`;
    body.querySelectorAll(".ws-suggest-item").forEach((btn) => {
      btn.addEventListener("click", () => applyHomeworkSuggestion(
        items[Number(btn.dataset.i)],
        root.querySelector("[data-suggest-edsync]")?.checked === true,
      ));
    });
  }

  // --- Tab 2: AI-enriched ED devoirs awaiting review (validated = 0) ---
  async function renderPending() {
    body.innerHTML = `<div class="ws-suggest-empty">Chargement des devoirs à valider…</div>`;
    let rows = [];
    try {
      const resp = await apiTasks("list", { tables: ["tasks"], unvalidated: true });
      rows = resp?.tables?.tasks || [];
    } catch (e) {
      body.innerHTML = `<div class="ws-suggest-empty">Impossible de charger (${esc(e.message || "Erreur")}).</div>`;
      return;
    }
    countBadge.hidden = !rows.length;
    countBadge.textContent = rows.length;
    if (!rows.length) {
      body.innerHTML = `<div class="ws-suggest-empty">Aucun devoir à valider — les nouveaux devoirs ÉcoleDirecte apparaîtront ici.</div>`;
      return;
    }
    const subjectName = (id) => {
      const s = state.subjects.find((x) => Number(x.subject_id) === Number(id));
      return s?.subject_name || s?.ed_subject_name || "";
    };
    body.innerHTML = `<div class="ws-suggest-list">${rows.map((t, i) => {
      const ad = (() => { try { return JSON.parse(t.additional_data || "{}"); } catch { return {}; } })();
      const date = taskDay(t.remind_date);
      const sub = [subjectName(t.subject_id), ad.ed_homework_id ? "ÉcoleDirecte" : null, ad.ed_evaluation ? "Évaluation" : null].filter(Boolean).join(" · ");
      const snippet = String(t.text_body || "").replace(/\s+/g, " ").trim();
      return `
      <div class="ws-suggest-item ws-pending-item" data-i="${i}">
        <span class="ws-suggest-date">${esc(date ? fmtFilterDay(date) : "—")}</span>
        <span class="ws-suggest-body">
          <span class="ws-suggest-title">${esc(t.title || "Devoir")}</span>
          <span class="ws-suggest-sub">${esc(sub || "—")}${snippet ? ` — ${esc(snippet.slice(0, 80))}${snippet.length > 80 ? "…" : ""}` : ""}</span>
        </span>
        <span class="ws-pending-actions">
          <button class="ws-btn ws-btn-primary" type="button" data-act="validate" title="Valider et ajouter aux tâches">${uiIcon("check", 13)} Valider</button>
          <button class="ws-btn ws-btn-ghost" type="button" data-act="edit" title="Modifier">${uiIcon("edit", 13)}</button>
          <button class="ws-btn ws-btn-ghost" type="button" data-act="delete" title="Supprimer">${uiIcon("trash", 13)}</button>
        </span>
      </div>`;
    }).join("")}</div>`;
    body.querySelectorAll(".ws-pending-item").forEach((el) => {
      const t = rows[Number(el.dataset.i)];
      el.querySelector('[data-act="validate"]').addEventListener("click", async () => {
        try {
          await apiTasks("update", { table: "tasks", task_id: Number(t.task_id), fields: { validated: 1 } });
          toast("Devoir validé");
          await loadAll();
          renderPending();
        } catch (e) { toast(e?.message || "Erreur"); }
      });
      el.querySelector('[data-act="edit"]').addEventListener("click", () => {
        close();
        openEntityModal("task", t.task_id, t, { table: "tasks" });
      });
      el.querySelector('[data-act="delete"]').addEventListener("click", async () => {
        if (!confirm(`Supprimer « ${t.title || "ce devoir"} » ?`)) return;
        try {
          await apiTasks("delete", { table: "tasks", task_id: Number(t.task_id) });
          toast("Devoir supprimé");
          await loadAll();
          renderPending();
        } catch (e) { toast(e?.message || "Erreur"); }
      });
    });
  }

  // This tab reads only the sanitized homework mirror returned from D1. It
  // never starts a browser-to-ÉcoleDirecte request or changes the live feed.
  async function renderD1Copy() {
    body.innerHTML = `<div class="ws-suggest-empty">Lecture de la copie D1…</div>`;
    try {
      const resp = await apiEd("homeworks", { headers: { filter: "true" } });
      if (resp?.ok === false || resp?.error) {
        body.innerHTML = `<div class="ws-suggest-empty">Aucun devoir ÉcoleDirecte n’est encore enregistré dans la D1 de ce compte.</div>`;
        return;
      }
      const byDate = resp?.data && typeof resp.data === "object" ? resp.data : {};
      const items = [];
      for (const [date, list] of Object.entries(byDate)) {
        if (!Array.isArray(list)) continue;
        for (const devoir of list) items.push({ date, devoir, ...hwFields(devoir) });
      }
      items.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, "fr"));
      if (!items.length) {
        body.innerHTML = `<div class="ws-suggest-empty">La D1 ne contient aucun devoir synchronisé.</div>`;
        return;
      }
      const stamp = resp?._synced_at
        ? `<p class="edc-note">Miroir D1 mis à jour le ${esc(new Date(resp._synced_at).toLocaleString("fr-FR"))}. Aucune requête directe à ÉcoleDirecte n’est faite depuis cet onglet.</p>`
        : `<p class="edc-note">Lecture du miroir D1 uniquement — aucune requête directe à ÉcoleDirecte.</p>`;
      body.innerHTML = `${stamp}<div class="ws-ed-d1-homeworks">${items.map((item, index) => {
        const content = typeof item.devoir?.contenu === "string" ? item.devoir.contenu : "";
        const pieces = [item.subject || "Matière non précisée", item.done ? "Fait" : "À faire", item.date].filter(Boolean);
        return `<article class="ws-ed-d1-homework">
          <div class="ws-ed-d1-head"><div><strong>${esc(item.title)}</strong><span>${esc(pieces.join(" · "))}</span></div><span class="ws-ed-d1-state${item.done ? " is-done" : ""}">${item.done ? "Fait" : "À faire"}</span></div>
          ${content ? `<p class="ws-ed-d1-content">${esc(content)}</p>` : ""}
          <details><summary>Données ÉcoleDirecte conservées dans la D1</summary><pre>${esc(JSON.stringify(item.devoir, null, 2))}</pre></details>
        </article>`;
      }).join("")}</div>`;
    } catch (error) {
      body.innerHTML = `<div class="ws-suggest-empty">Lecture de la D1 impossible (${esc(error?.message || "Erreur")}).</div>`;
    }
  }

  renderSuggestions();
}

// ================= Subtask generator =================
// Creates child tasks (parenttasks_id = parent) from ED devoirs over a
// period, the subjects of a timetable day, a subject pick, or a recurring
// weekend task. Devoir children can opt in to remote ÉcoleDirecte sync.

function matchSubjectByName(name) {
  const n = String(name || "").trim().toLowerCase();
  if (!n) return null;
  const exact = (v) => String(v ?? "").trim().toLowerCase() === n;
  return state.subjects.find((x) => exact(x.subject_name) || exact(x.ed_subject_name))
    || state.subjects.find((x) => {
      const s = String(x.subject_name ?? "").toLowerCase();
      return s && (s.includes(n) || n.includes(s));
    })
    || null;
}

const SUBTASK_SOURCES = [
  { value: "ed7", label: "Devoirs ED — 7 prochains jours" },
  { value: "ed30", label: "Devoirs ED — 30 prochains jours" },
  { value: "edt", label: "Matières d'une journée (emploi du temps)" },
  { value: "subjects", label: "Matières au choix" },
  { value: "weekend", label: "Récurrente week-end (sam + dim)" },
];

async function openSubtaskGenerator(parent) {
  const root = $("#modalRoot");
  root.hidden = false;
  root.innerHTML = `
    <div class="ws-modal-backdrop">
      <div class="ws-modal ws-modal-form" role="dialog" aria-modal="true">
        <div class="ws-modal-head"><h2>Sous-tâches de « ${esc(parent.title || "tâche")} »</h2><button class="ws-icon-btn" type="button" data-close>${uiIcon("x", 13)}</button></div>
        <div class="ws-modal-body">
          <div class="ws-field"><span class="ws-field-label">Source</span>
            <select id="sg_source">${SUBTASK_SOURCES.map((s) => `<option value="${s.value}">${esc(s.label)}</option>`).join("")}</select>
          </div>
          <div class="ws-sg-body" data-sg-body></div>
        </div>
        <div class="ws-modal-foot">
          <button class="ws-btn ws-btn-ghost" type="button" data-close>Annuler</button>
          <button class="ws-btn ws-btn-primary" type="button" data-sg-create>Créer les sous-tâches</button>
        </div>
      </div>
    </div>`;
  const close = () => { root.hidden = true; root.innerHTML = ""; };
  root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
  root.querySelector(".ws-modal-backdrop").addEventListener("click", (e) => { if (e.target.classList.contains("ws-modal-backdrop")) close(); });
  const body = root.querySelector("[data-sg-body]");
  const sourceSel = root.querySelector("#sg_source");
  let hwItems = null;
  let edtItems = null;

  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  async function loadEdDevoirs(days) {
    body.innerHTML = `<div class="ws-suggest-empty">Chargement des devoirs…</div>`;
    if (!hwItems) {
      try { hwItems = await edHomeworkOptions(); } catch { hwItems = []; }
    }
    const limit = new Date(); limit.setDate(limit.getDate() + days);
    const limitKey = ymd(limit);
    const items = (hwItems || []).filter((o) => {
      if (o.done) return false;
      const day = String(o.label.split(" · ")[0] || "").slice(0, 10);
      return /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= limitKey;
    });
    if (!items.length) { body.innerHTML = `<div class="ws-suggest-empty">Aucun devoir en attente sur cette période.</div>`; return; }
    body.innerHTML = `
      <label class="ws-edhw-sync" style="margin-bottom:8px"><input type="checkbox" data-sg-edsync> Synchroniser les devoirs sur ÉcoleDirecte</label>
      <div class="ws-suggest-list">${items.slice(0, 60).map((o, i) => `
        <label class="ws-suggest-item" style="cursor:pointer">
          <input type="checkbox" data-sg-item value="${esc(o.value)}" data-label="${esc(o.label)}" checked>
          <span class="ws-suggest-body"><span class="ws-suggest-title">${esc(o.label)}</span></span>
        </label>`).join("")}</div>`;
  }

  async function loadEdtDay() {
    body.innerHTML = `
      <div class="ws-field"><span class="ws-field-label">Date</span>
        <input type="date" data-sg-date value="${ymd(new Date())}">
      </div>
      <button class="ws-btn ws-btn-ghost" type="button" data-sg-load>Charger les matières</button>
      <div data-sg-results></div>`;
    const results = body.querySelector("[data-sg-results]");
    body.querySelector("[data-sg-load]").addEventListener("click", async () => {
      const date = body.querySelector("[data-sg-date]")?.value || ymd(new Date());
      results.innerHTML = `<div class="ws-suggest-empty">Chargement de l'emploi du temps…</div>`;
      try {
        const resp = await apiEd("timetable", { headers: { filter: "true" } });
        const diffDays = (new Date(`${date}T12:00:00`) - new Date(`${ymd(new Date())}T12:00:00`)) / 86400000;
        const week = diffDays > 6 ? resp?.semaineB : (resp?.semaineA || resp?.semaineB);
        const dayName = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"][new Date(`${date}T12:00:00`).getDay()];
        const courses = Array.isArray(week?.[dayName]) ? week[dayName] : [];
        const seen = new Map();
        for (const c of courses) {
          if (c?.isAnnule === true || c?.isAnnule === 1 || c?.isAnnule === "true") continue;
          const name = String(c.matiereEnseignee || c.libelle || c.matiere || "").trim();
          if (!name || seen.has(name.toLowerCase())) continue;
          seen.set(name.toLowerCase(), {
            name,
            time: String(c.horaireDebut || "").slice(0, 5),
            teacher: c.enseignant || c.professeur || "",
          });
        }
        const items = [...seen.values()];
        if (!items.length) { results.innerHTML = `<div class="ws-suggest-empty">Aucun cours ce jour-là.</div>`; return; }
        results.innerHTML = `<div class="ws-suggest-list">${items.map((it, i) => `
          <label class="ws-suggest-item" style="cursor:pointer">
            <input type="checkbox" data-sg-item value="${esc(it.name)}" data-time="${esc(it.time)}" checked>
            <span class="ws-suggest-body">
              <span class="ws-suggest-title">${esc(it.name)}</span>
              <span class="ws-suggest-sub">${esc([it.time, it.teacher].filter(Boolean).join(" · "))}</span>
            </span>
          </label>`).join("")}</div>`;
      } catch (e) {
        results.innerHTML = `<div class="ws-suggest-empty">${esc(e?.message || "Emploi du temps indisponible")}</div>`;
      }
    });
  }

  function loadSubjects() {
    if (!state.subjects.length) { body.innerHTML = `<div class="ws-suggest-empty">Aucune matière.</div>`; return; }
    body.innerHTML = `<div class="ws-fchips" data-sg-chips data-multi="1">${state.subjects.map((s) => `
      <button type="button" class="ws-fchip is-sel" data-value="${s.subject_id}" data-name="${esc(s.subject_name || "")}">${esc(s.subject_name || `Matière ${s.subject_id}`)}</button>`).join("")}</div>
      <p class="ws-field-hint">Une sous-tâche par matière cochée.</p>`;
  }

  function loadWeekend() {
    body.innerHTML = `<p class="ws-field-hint">Crée une sous-tâche récurrente chaque samedi et dimanche, rattachée à cette tâche.</p>`;
  }

  async function renderSource() {
    const v = sourceSel.value;
    if (v === "ed7") return loadEdDevoirs(7);
    if (v === "ed30") return loadEdDevoirs(30);
    if (v === "edt") return loadEdtDay();
    if (v === "subjects") return loadSubjects();
    if (v === "weekend") return loadWeekend();
  }
  sourceSel.addEventListener("change", renderSource);
  renderSource();

  root.querySelector("[data-sg-create]").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const v = sourceSel.value;
    btn.disabled = true; btn.textContent = "Création…";
    try {
      let created = 0;
      if (v === "weekend") {
        // Next Saturday as the recurrence anchor.
        const d = new Date();
        d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7 || 7));
        const anchor = `${ymd(d)}T09:00:00`;
        await apiTasks("create", {
          table: "repeat_tasks",
          fields: {
            title: `${parent.title || "Tâche"} — week-end`,
            scope: "school",
            parenttasks_id: Number(parent.task_id),
            frequency: "weekly",
            remind_date: anchor,
            additional_data: JSON.stringify({ recurrence: { freq: "weekly", days: [0, 6] } }),
          },
        });
        created = 1;
      } else if (v === "subjects") {
        const sel = [...body.querySelectorAll("[data-sg-chips] .ws-fchip.is-sel")];
        for (const chip of sel) {
          const sid = Number(chip.dataset.value);
          const subj = state.subjects.find((s) => Number(s.subject_id) === sid);
          await apiTasks("create", {
            table: "tasks",
            fields: {
              title: subj?.subject_name || "Sous-tâche",
              scope: "school",
              subject_id: sid || null,
              parenttasks_id: Number(parent.task_id),
            },
          });
          created++;
        }
      } else {
        const edSync = v.startsWith("ed") && body.querySelector("[data-sg-edsync]")?.checked === true;
        const items = [...body.querySelectorAll("[data-sg-item]:checked")];
        const edtDate = body.querySelector("[data-sg-date]")?.value || "";
        for (const it of items) {
          const label = it.dataset.label || it.value;
          const fields = {
            title: v === "edt" ? `${label}` : label.split(" · ")[0] || label,
            scope: "school",
            parenttasks_id: Number(parent.task_id),
          };
          if (v === "edt") {
            fields.subject_id = matchSubjectByName(it.value)?.subject_id ?? null;
            const t = String(it.dataset.time || "").slice(0, 5);
            fields.remind_date = `${edtDate}T${/^\d{2}:\d{2}$/.test(t) ? t : "09:00"}:00`;
          } else {
            // Devoir ED
            const day = String(label.split(" · ")[0] || "").slice(0, 10);
            if (/^\d{4}-\d{2}-\d{2}$/.test(day)) fields.remind_date = `${day}T12:00:00`;
            fields.is_homework = 1;
            fields.homeworks_id = it.value;
            const subj = matchSubjectByName(label.split(" · ").slice(1).join(" · "));
            if (subj) fields.subject_id = subj.subject_id;
            const ad = { ed_homework_id: it.value, suggested_from: "ed-gen" };
            if (edSync) ad.ed_sync = true;
            fields.additional_data = JSON.stringify(ad);
          }
          await apiTasks("create", { table: "tasks", fields });
          created++;
        }
      }
      if (!created) { toast("Aucune sous-tâche à créer"); btn.disabled = false; btn.textContent = "Créer les sous-tâches"; return; }
      toast(`${created} sous-tâche${created > 1 ? "s" : ""} créée${created > 1 ? "s" : ""}`);
      close();
      await loadAll();
    } catch (err) {
      toast(err?.message || "Erreur lors de la création");
      btn.disabled = false; btn.textContent = "Créer les sous-tâches";
    }
  });
}

// Brouillon de formulaire — si une soumission (création / modification /
// enregistrement) échoue, les valeurs collectées sont gardées en
// localStorage : rouvrir le même formulaire les restaure, même après un
// rechargement, jusqu'à ce qu'une requête réussisse.
const FORM_DRAFT_PREFIX = "wsdraft:";
function loadFormDraft(key) {
  try {
    const raw = window.localStorage.getItem(FORM_DRAFT_PREFIX + key);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}
function saveFormDraft(key, payload) {
  try { window.localStorage.setItem(FORM_DRAFT_PREFIX + key, JSON.stringify(payload)); } catch {}
}
function clearFormDraft(key) {
  try { window.localStorage.removeItem(FORM_DRAFT_PREFIX + key); } catch {}
}

function bindStepReordering(root) {
  const list = root.querySelector('[data-list="steps"]');
  if (!list) return;
  let drag = null;

  list.addEventListener("pointerdown", (event) => {
    const grip = event.target.closest("[data-step-grip]");
    if (!grip || !event.isPrimary || (event.button !== 0 && event.pointerType === "mouse")) return;
    const row = grip.closest(".ws-list-row");
    if (!row) return;
    event.preventDefault();
    drag = { row, pointerId: event.pointerId };
    row.classList.add("is-dragging");
    try { grip.setPointerCapture(event.pointerId); } catch {}
  });

  list.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest(".ws-list-row");
    if (!target || target === drag.row || !list.contains(target)) return;
    const rect = target.getBoundingClientRect();
    list.insertBefore(drag.row, event.clientY >= rect.top + rect.height / 2 ? target.nextElementSibling : target);
  });

  const finish = (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.row.classList.remove("is-dragging");
    drag = null;
  };
  list.addEventListener("pointerup", finish);
  list.addEventListener("pointercancel", finish);
  list.addEventListener("lostpointercapture", finish);
}

function openEntityModal(kind, id = null, existing = null, opts = {}) {
  const defs = {
    task: { title: id ? "Modifier la tâche" : "Nouvelle tâche", sections: TASK_SECTIONS, titleKey: "title", submit: id ? "Enregistrer" : "Créer la tâche" },
    subject: { title: id ? "Modifier la matière" : "Nouvelle matière", sections: SUBJECT_SECTIONS, titleKey: null, submit: id ? "Enregistrer" : "Créer la matière" },
    chapter: { title: id ? "Modifier le chapitre" : "Nouveau chapitre", sections: CHAPTER_SECTIONS, titleKey: null, submit: id ? "Enregistrer" : "Créer le chapitre" },
  }[kind];
  if (!defs) return;

  const root = $("#modalRoot");
  root.hidden = false;

  // Template defaults apply only on creation; existing values always win.
  const tpl = opts.useTemplate === false ? null : opts.template || state.template;
  const values = { ...(tpl?.payload || {}), ...(existing || {}) };
  delete values.task_id; delete values.lesson_id;
  // Brouillon d'une soumission échouée — il prime sur le modèle et sur les
  // valeurs existantes : c'est l'état exact où l'utilisateur s'était arrêté.
  const draftKey = `${kind}:${id ? `e${id}` : "n"}`;
  const draft = loadFormDraft(draftKey);
  const draftTable = draft?.table && typeof draft.table === "string" ? draft.table : null;
  if (draft?.fields && typeof draft.fields === "object") {
    Object.assign(values, draft.fields);
  }
  if (kind === "chapter" && !values.subject_id && state.currentSubject) values.subject_id = state.currentSubject.subject_id;
  if (kind === "chapter") {
    const courseDays = parseCourseDays(values.body, values.session_date);
    if (!id && !validCourseDay(values.session_date)) {
      values.session_date = dayKeyOf(new Date());
    }
    let courseDate = courseDayForEdit(courseDays, values.session_date);
    if (!courseDate && validCourseDay(values.session_date)) courseDate = validCourseDay(values.session_date);
    if (validCourseDay(courseDate)) values.session_date = courseDate;
    values.courseDays = courseDays;
    values.courseDate = courseDate || "legacy";
    values.body = courseDays[values.courseDate] || "";
  }

  // Table the form targets — fixed for edits, selectable for creations.
  const initialTable =
    opts.table || opts.presetTable ||
    (state.view === "recurring" ? "repeat_tasks" : state.view === "events" ? "events" : "tasks");
  const formTable = () =>
    opts.table ||
    root.querySelector("#m_kind")?.value ||
    initialTable;

  const fieldVisible = (f, table, scopeVal) =>
    isTaskFieldVisible(f.key) &&
    (!f.tables || f.tables.includes(table)) &&
    !(f.scope === "school" && scopeVal === "extra");

  const bodyHtml = defs.sections.map((sec) => {
    const entity = { ...values, lesson_id: values.lesson_id ?? (kind === "chapter" ? id : undefined), subject_id: values.subject_id ?? (kind === "subject" ? id : undefined) };
    const items = sec.fields.map((f) => `
      <div class="ws-fcond" data-fkey="${f.key}" data-ftables="${(f.tables || []).join(",")}" data-fscope="${f.scope || ""}" ${fieldVisible(f, initialTable, values.scope) ? "" : "hidden"}>
        ${fieldHTML(f, values[f.key], { entity })}
      </div>`).join("");
    return `<div class="ws-dsec"><h3>${sec.title}</h3><div class="ws-dsec-body"><div class="ws-dsec-in"><div class="ws-dgrid">${items}</div></div></div></div>`;
  }).join("");

  root.innerHTML = `
    <div class="ws-modal-backdrop">
      <div class="ws-modal ws-modal-form ${opts.fullscreen ? "ws-modal-full" : ""}" data-form-kind="${kind}" role="dialog" aria-modal="true">
        <div class="ws-modal-head">
          <h2>${defs.title}</h2>
          <button class="ws-icon-btn" type="button" data-close>${uiIcon("x", 13)}</button>
        </div>
        <div class="ws-modal-body">
          ${kind === "chapter" ? `
          <div class="ws-course-import">
            <div>
              <strong>Importer le contenu du cours</strong>
              <span>Texte, PDF, photo ou image avec OCR, fichier, ou dictée vocale.</span>
            </div>
            <button class="ws-btn ws-btn-ghost" type="button" data-import-course>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4m0 0L7 9m5-5 5 5"/><path d="M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5"/></svg>
              Importer un cours
            </button>
          </div>` : ""}
          ${kind === "task" ? `<label class="ws-field ws-field-wide"><span class="ws-field-label">Titre</span><input type="text" id="m_title" value="${esc(values.title || "")}" placeholder="Titre de la tâche"></label>` : ""}
          ${kind === "task" && !id && !opts.table && ["all", "recurring", "events", "afterclass"].includes(state.view) ? `
          <label class="ws-field ws-field-wide"><span class="ws-field-label">Type</span>
            <select id="m_kind">
              ${state.view === "all" || state.view === "afterclass" ? `<option value="tasks">Tâche</option><option value="events">Événement</option>` : ""}
              ${state.view === "recurring" ? `<option value="repeat_tasks">Tâche récurrente</option><option value="repeat_events">Événement récurrent</option>` : ""}
              ${state.view === "events" ? `<option value="events">Événement</option><option value="repeat_events">Événement récurrent</option>` : ""}
            </select>
          </label>` : ""}
          ${bodyHtml}
        </div>
        <div class="ws-modal-foot">
          <button class="ws-btn ws-btn-primary" type="button" data-submit>${defs.submit}</button>
          <button class="ws-btn ws-btn-ghost" type="button" data-save-tpl title="Enregistrer les valeurs actuelles comme modèle réutilisable">${uiIcon("template", 13)} Enregistrer comme modèle</button>
          <span class="ws-modal-foot-spacer"></span>
          ${kind === "subject" && id ? `<button class="ws-btn ws-btn-ghost is-danger" type="button" data-delete-entity>Supprimer</button>` : ""}
          <button class="ws-btn ws-btn-ghost" type="button" data-close>Annuler</button>
          <button class="ws-btn ws-btn-primary" type="button" data-ai-fill title="L'IA estime et remplit les champs à partir du titre et du contenu — rien n'est enregistré">${uiIcon("sparkles", 13)} Compléter avec l'IA</button>
        </div>
      </div>
    </div>`;
  bindStepReordering(root);

  const close = () => { root.hidden = true; root.innerHTML = ""; };
  root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
  // No backdrop-close: this form holds unsaved input — only Annuler/✕/Escape-safe buttons close it.

  let chapterDayCtl = null;
  if (kind === "chapter") {
    const editor = root.querySelector("[data-course-body]");
    const bodyField = root.querySelector("#f_body");
    const chipsWrap = root.querySelector("[data-cd-days]");
    const newDayInput = root.querySelector("[data-cd-new]");
    const addDayBtn = root.querySelector("[data-cd-add]");
    if (editor && bodyField && chipsWrap) {
      let days = parseMaybeJSON(editor.dataset.courseDays) || {};
      let currentDay = editor.dataset.courseDate || "legacy";
      const dayKeys = () => {
        const keys = Object.keys(days);
        if (!keys.includes(currentDay)) keys.push(currentDay);
        // "generated" = cours généré par l'IA — affiché en premier, jamais
        // confondu avec un jour daté.
        return keys.sort((a, b) =>
          a === "generated" ? -1 : b === "generated" ? 1 :
          a === "legacy" ? 1 : b === "legacy" ? -1 : a.localeCompare(b));
      };
      const dayLabel = (d) => d === "legacy" ? "Sans date" : d === "generated" ? "Cours généré" : d;
      const renderChips = () => {
        chipsWrap.innerHTML = dayKeys().map((d) => `
          <button type="button" class="ws-fchip${d === currentDay ? " is-sel" : ""}" data-cd-day="${esc(d)}">${esc(dayLabel(d))}</button>`).join("");
        chipsWrap.querySelectorAll("[data-cd-day]").forEach((chip) => {
          chip.addEventListener("click", () => switchDay(chip.dataset.cdDay));
        });
      };
      const persist = () => {
        editor.dataset.courseDays = JSON.stringify(days);
        editor.dataset.courseDate = currentDay;
      };
      const switchDay = (nextDay) => {
        if (nextDay === currentDay) return;
        const content = bodyField.value;
        if (content.trim()) days[currentDay] = content;
        else delete days[currentDay];
        if (currentDay === "legacy" && nextDay !== "legacy" && days.legacy) {
          if (!days[nextDay]) days[nextDay] = days.legacy;
          delete days.legacy;
        }
        currentDay = nextDay;
        bodyField.value = days[currentDay] || "";
        persist();
        renderChips();
      };
      chapterDayCtl = {
        // Append imported text to a specific course day — creates the day if needed.
        importIntoDay(date, text) {
          const d = validCourseDay(date);
          if (!d) return false;
          switchDay(d);
          const merged = bodyField.value.trim() ? `${bodyField.value.replace(/\s+$/, "")}\n\n${text}` : text;
          bodyField.value = merged;
          days[d] = merged;
          persist();
          renderChips();
          return true;
        },
        // Replace an imported segment in place (background AI cleanup) — only
        // swaps the raw text that was appended, preserving prior content and
        // any edits made since.
        updateDay(date, rawText, content) {
          const d = validCourseDay(date);
          if (!d || !rawText) return;
          const cur = bodyField.value;
          if (cur.trim()) days[currentDay] = cur; else delete days[currentDay];
          let dayText = String(days[d] || "");
          if (dayText.endsWith(rawText)) {
            dayText = dayText.slice(0, dayText.length - rawText.length) + content;
          } else {
            const idx = dayText.lastIndexOf(rawText);
            if (idx < 0) return; // user edited the day — leave it alone
            dayText = dayText.slice(0, idx) + content + dayText.slice(idx + rawText.length);
          }
          days[d] = dayText;
          if (currentDay === d) bodyField.value = dayText;
          persist();
          renderChips();
        },
        currentDay: () => currentDay,
      };
      addDayBtn?.addEventListener("click", () => {
        const d = validCourseDay(newDayInput?.value || "");
        if (!d) { toast("Choisis une date valide pour le nouveau jour."); return; }
        if (dayKeys().includes(d)) { toast(`Le jour ${d} existe déjà — il est sélectionné.`); switchDay(d); return; }
        switchDay(d);
        if (newDayInput) newDayInput.value = "";
      });
      // Renommer la date du jour affiché : le contenu est déplacé sous la
      // nouvelle clé — fusionné si le jour cible existe déjà. Marche pour
      // « Sans date » aussi (lui donne une vraie date) ; jamais pour le cours
      // généré qui n'a pas de date.
      const renameDayBtn = root.querySelector("[data-cd-rename]");
      renameDayBtn?.addEventListener("click", () => {
        if (currentDay === "generated") { toast("Le cours généré n'a pas de date — régénère-le depuis les sources."); return; }
        const target = validCourseDay(newDayInput?.value || "");
        if (!target) { toast("Choisis la nouvelle date dans le champ date."); return; }
        if (target === currentDay) { toast("Cette date est déjà celle du jour affiché."); return; }
        const content = String(bodyField.value || days[currentDay] || "").trim();
        delete days[currentDay];
        if (content) {
          days[target] = days[target] && String(days[target]).trim()
            ? `${String(days[target]).replace(/\s+$/, "")}\n\n${content}`
            : content;
        }
        currentDay = target;
        bodyField.value = days[target] || "";
        if (newDayInput) newDayInput.value = "";
        persist();
        renderChips();
        toast(`Jour déplacé au ${target}`);
      });
      newDayInput?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addDayBtn?.click(); } });
      renderChips();
    }
  }

  if (opts.presetTable) {
    const sel = root.querySelector("#m_kind");
    if (sel && [...sel.options].some((o) => o.value === opts.presetTable)) sel.value = opts.presetTable;
  }
  // Table du brouillon échoué (création de tâche) — sauf si l'appelant a
  // imposé une table précise.
  if (draftTable && !opts.table && !opts.presetTable) {
    const sel = root.querySelector("#m_kind");
    if (sel && [...sel.options].some((o) => o.value === draftTable)) sel.value = draftTable;
  }
  root.dataset.taskTable = initialTable;
  applyFieldVisibility(root);
  hydrateEdBlocks(root);
  hydrateEdhw(root);
  hydrateEdsubj(root);
  bindAttachments(root);

  let importedCourseSource = false;
  let importedCourseTarget = "";
  let importedCourseInstructions = "";
  let importedCourseWebSearch = "";
  let importedFlashcardsRequested = false;
  root.querySelector("[data-import-course]")?.addEventListener("click", () => openImportModal({
    initialSessionDate: root.querySelector("#f_session_date")?.value || dayKeyOf(new Date()),
    subject: subjectOfChapter({ subject_id: values.subject_id || state.currentSubject?.subject_id }),
    aiContext: { lesson_id: id || undefined, subject_id: values.subject_id || state.currentSubject?.subject_id || undefined },
    draftKey: `lumaris-import:${id ?? `new-${values.subject_id || state.currentSubject?.subject_id || "x"}`}`,
    onImport: async (target, text, meta = {}) => {
      if (target === "body") {
        // Direct course-day import — the session date picks/creates the day.
        // The raw text lands immediately (optimistic); the AI cleanup then
        // replaces it in the background since `body` can't go through the
        // submit-time field cleanup (it's the serialized day map).
        const day = validCourseDay(meta.session_date) || (validCourseDay(chapterDayCtl?.currentDay()) ? chapterDayCtl.currentDay() : "");
        if (!chapterDayCtl?.importIntoDay(day, text)) {
          throw new Error("Choisis une date de séance valide — elle détermine le jour de cours.");
        }
        const dateField = root.querySelector("#f_session_date");
        if (day && dateField && !dateField.value) { dateField.value = day; dateField.dispatchEvent(new Event("input", { bubbles: true })); }
        importedCourseSource = true;
        importedCourseTarget = "";
        importedCourseInstructions = "";
        importedCourseWebSearch = meta.web_search || "";
        importedFlashcardsRequested = false;
        toast(`Cours ajouté au ${day} — nettoyage IA en cours…`);
        apiLearning("clean-lesson", {
          text, instructions: meta.instructions || "", source: "chapter-form-import",
          lesson_id: id || undefined, subject_id: values.subject_id || state.currentSubject?.subject_id || undefined,
          web_search: meta.web_search || "",
        }).then((cleaned) => {
          if (cleaned?.text?.trim()) {
            chapterDayCtl?.updateDay(day, text, cleaned.text);
            toast("Texte du cours nettoyé par l'IA");
          }
        }).catch(() => { /* raw text stays */ });
        return;
      }
      const input = root.querySelector(`#f_${target}`);
      if (!input) throw new Error("Le champ de destination du cours est introuvable.");
      const current = input.value.trim();
      input.value = current ? `${current}\n\n${text}` : text;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      const dateField = root.querySelector("#f_session_date");
      if (meta.session_date && dateField) {
        dateField.value = meta.session_date;
        dateField.dispatchEvent(new Event("input", { bubbles: true }));
        dateField.dispatchEvent(new Event("change", { bubbles: true }));
      }
      importedCourseSource = true;
      importedCourseTarget = target;
      importedCourseInstructions = meta.instructions || "";
      importedCourseWebSearch = meta.web_search || "";
      importedFlashcardsRequested = !!meta.gen_flashcards;
      toast("Contenu ajouté au formulaire — enregistre le chapitre pour le conserver.");
    },
  }));

  // Show/hide table-specific fields when the creation type changes.
  const kindSel = root.querySelector("#m_kind");
  kindSel?.addEventListener("change", () => {
    root.dataset.taskTable = kindSel.value;
    applyFieldVisibility(root);
  });

  const collect = () => collectFields(defs.sections, kind === "task" ? "title" : null, kind === "task" ? root.querySelector("#m_title") : null, root.querySelector(".ws-modal"), values);

  root.querySelector("[data-save-tpl]").addEventListener("click", async () => {
    const fields = collect();
    const name = await lumarisPrompt("Nom du modèle :", kind === "task" ? (fields.title || "Modèle de tâche") : `Modèle ${kind === "subject" ? "de matière" : "de chapitre"}`);
    if (!name?.trim()) return;
    try {
      await apiTasks("template-save", { kind, name: name.trim(), payload: fields });
      toast("Modèle enregistré");
      await loadAll();
    } catch (e) { toast(e.message); }
  });

  root.querySelector("[data-ai-fill]")?.addEventListener("click", async () => {
    const btn = root.querySelector("[data-ai-fill]");
    const old = btn.textContent;
    btn.disabled = true; btn.textContent = "IA en cours…";
    try {
      const modal = root.querySelector(".ws-modal");
      const table = formTable();
      const scopeVal = modal.querySelector('[data-chips="scope"] .ws-fchip.is-sel')?.dataset.value || "";
      const spec = [];
      for (const sec of defs.sections) {
        for (const f of sec.fields) {
          if (!fieldVisible(f, table, scopeVal)) continue;
          if (["info", "ai-note", "reminder", "recurrence", "attachments", "edblocks"].includes(f.type)) continue;
          const options = f.type === "chips"
            ? chipsOptions(f, { entity: values }).map((o) => ({ value: o.value, label: o.label }))
            : f.type === "learning-method"
              ? LEARN_METHOD_OPTIONS
            : undefined;
          spec.push({ key: f.key, label: f.label, type: f.type, multi: !!f.multi, options });
        }
      }
      const res = await apiLearning("ai-fill", {
        kind,
        title: kind === "task" ? (root.querySelector("#m_title")?.value || "") : "",
        context: collectAiContext(modal, kind),
        fields: spec,
        values: collect(),
      });
      const n = applyAiFields(modal, res.fields || {});
      toast(n ? `${n} champ${n > 1 ? "s" : ""} complété${n > 1 ? "s" : ""} par l'IA` : "L'IA n'a rien pu estimer");
    } catch (e) {
      toast(e.message);
    }
    btn.disabled = false; btn.textContent = old;
  });

  let lastFields = null;
  root.querySelector("[data-submit]").addEventListener("click", async () => {
    const btn = root.querySelector("[data-submit]");
    btn.disabled = true; btn.textContent = "Enregistrement…";
    try {
      const fields = collect();
      lastFields = fields;
      if (kind === "task") {
        const fallback = state.view === "recurring" ? "repeat_tasks" : state.view === "events" ? "events" : "tasks";
        const table = opts.table || root.querySelector("#m_kind")?.value || fallback;
        if (id) {
          await apiTasks("update", { table, task_id: id, fields });
        } else {
          // Link the new row to its template so deleting the template can trash it later.
          if (tpl?.template_id) {
            let ad = {};
            try { ad = JSON.parse(fields.additional_data || "{}"); } catch { ad = {}; }
            if (typeof ad !== "object" || ad === null) ad = {};
            ad.template_id = String(tpl.template_id);
            ad.template_name = tpl.name || "";
            fields.additional_data = JSON.stringify(ad);
          }
          // Invisible fields injected by callers (e.g. ED homework suggestions):
          // merged after collection so they survive hidden/filtered inputs.
          if (opts.hiddenFields) {
            for (const [k, v] of Object.entries(opts.hiddenFields)) {
              if (k === "additional_data" && v) {
                const cur = parseMaybeJSON(fields.additional_data);
                const add = parseMaybeJSON(v);
                fields.additional_data = JSON.stringify({
                  ...(cur && typeof cur === "object" && !Array.isArray(cur) ? cur : {}),
                  ...(add && typeof add === "object" && !Array.isArray(add) ? add : {}),
                });
              } else {
                fields[k] = v;
              }
            }
          }
          await apiTasks("create", { table, fields });
        }
      } else if (kind === "subject") {
        if (id) await apiSubjects("update-subject", { subject_id: id, fields });
        else await apiSubjects("create-subject", { fields });
      } else if (kind === "chapter") {
        if (!fields.subject_id && state.currentSubject) fields.subject_id = state.currentSubject.subject_id;
        // Fire-and-forget: the modal closes as soon as the work is launched and
        // the outcome arrives as a toast — no blocking spinner on save.
        const saveChapter = (async () => {
          if (id) {
            if (importedCourseSource && importedCourseTarget && fields[importedCourseTarget]?.trim()) {
              try {
                const cleaned = await apiLearning("clean-lesson", {
                  text: fields[importedCourseTarget], instructions: importedCourseInstructions, source: "chapter-form-import",
                  lesson_id: id, subject_id: fields.subject_id,
                  web_search: importedCourseWebSearch,
                });
                if (cleaned?.text?.trim()) fields[importedCourseTarget] = cleaned.text;
              } catch (e) {
                toast(`Nettoyage IA indisponible — texte brut conservé : ${e.message}`);
              }
            }
            await apiSubjects("update-chapter", { lesson_id: id, fields });
            if (importedCourseSource && importedFlashcardsRequested && fields[importedCourseTarget]?.trim()) {
              toast("Chapitre enregistré — génération des flashcards en cours…");
              apiLearning("flashcards", { lesson_id: id, append: true })
                .then((r) => { toast(`${r.added ?? r.count} flashcards générées`); loadAll(); })
                .catch((e) => toast(`Flashcards : ${e.message}`));
            }
            // Chaque import de cours déclenche aussi les visuels : carte
            // mentale toujours, schéma si la matière l'autorise — le mode
            // « update » actualise l'existant au lieu de tout régénérer.
            // À la toute fin du processus : génération automatique du cours
            // si le chapitre n'en a pas encore (jamais de régénération auto).
            if (importedCourseSource) {
              apiLearning("chapter-visuals", { lesson_id: id, update: true })
                .then((r) => { if (r?.updated?.length) { toast("Carte mentale et schéma mis à jour"); loadAll(); } })
                .catch(() => {})
                .finally(() => maybeAutoGenerateCourse(id, {
                  ...existing,
                  subject_id: fields.subject_id,
                  body: fields.body ?? existing?.body,
                  session_date: fields.session_date ?? existing?.session_date,
                }));
            }
          } else {
            // AI cleanup on pasted lesson text before saving — fixes recognition
            // errors and arranges sentences. Falls back to the raw text.
            const importedTargetHasText = importedCourseTarget && fields[importedCourseTarget]?.trim();
            const srcKey = importedTargetHasText ? importedCourseTarget : (fields.raw_lessons?.trim() ? "raw_lessons" : (fields.raw_recorded_lessons?.trim() ? "raw_recorded_lessons" : null));
            if (srcKey) {
              try {
                const cleaned = await apiLearning("clean-lesson", {
                  text: fields[srcKey], instructions: importedCourseInstructions, source: "chapter-form",
                  subject_id: fields.subject_id,
                  web_search: importedCourseWebSearch,
                });
                if (cleaned?.text?.trim()) fields[srcKey] = cleaned.text;
              } catch (e) {
                toast(`Nettoyage IA indisponible — texte brut conservé : ${e.message}`);
              }
            }
            const res = await apiSubjects("create-chapter", { fields });
            const newId = res?.chapter?.lesson_id;
            const hasSource = !!srcKey;
            const shouldGenerateFlashcards = importedCourseSource
              ? importedFlashcardsRequested && !!fields[importedCourseTarget]?.trim()
              : hasSource;
            if (newId && shouldGenerateFlashcards) {
              toast("Chapitre créé — génération des flashcards en cours…");
              apiLearning("flashcards", { lesson_id: newId })
                .then((r) => { toast(`${r.count} flashcards générées`); loadAll(); })
                .catch((e) => toast(`Flashcards : ${e.message}`));
            }
            // Visuels après création : carte mentale + schéma, actualisés si
            // le chapitre en avait déjà (ex. modèle prérempli). À la toute
            // fin : génération automatique du cours s'il n'existe pas encore.
            if (newId && (importedCourseSource || hasSource)) {
              apiLearning("chapter-visuals", { lesson_id: newId, update: true })
                .then((r) => { if (r?.updated?.length) { toast("Carte mentale et schéma générés"); loadAll(); } })
                .catch(() => {})
                .finally(() => maybeAutoGenerateCourse(newId, {
                  subject_id: fields.subject_id,
                  body: fields.body,
                  session_date: fields.session_date,
                }));
            }
          }
        })();
        state.template = null;
        // Le chapitre part en arrière-plan : le brouillon est écrit tout de
        // suite et n'est effacé que si la sauvegarde aboutit — une erreur
        // réseau laisse le formulaire rouvrable prérempli.
        saveFormDraft(draftKey, { fields, table: formTable() });
        close();
        toast(id ? "Enregistrement du cours…" : "Ajout du cours…");
        saveChapter
          .then(() => { clearFormDraft(draftKey); toast(id ? "Cours enregistré" : "Cours ajouté"); loadAll(); })
          .catch((e) => toast(`${e.message || "Échec — le cours n'a pas été enregistré"}`));
        return;
      }
      state.template = null;
      clearFormDraft(draftKey);
      toast(id ? "Enregistré" : "Créé");
      close();
      await loadAll();
    } catch (e) {
      // Requête en échec : on garde une copie des valeurs saisies pour
      // préremplir le formulaire à la prochaine ouverture.
      if (lastFields) saveFormDraft(draftKey, { fields: lastFields, table: formTable() });
      toast(e.message);
      btn.disabled = false; btn.textContent = defs.submit;
    }
  });

  root.querySelector("[data-delete-entity]")?.addEventListener("click", async () => {
    const s = state.subjects.find((x) => String(x.subject_id) === String(id));
    const chCount = chaptersOf(id).length;
    const ok = await lumarisConfirm(
      `Supprimer la matière « ${s?.subject_name || values.subject_name || "Sans titre"} » ?` +
      (chCount ? ` Ses ${chCount} chapitre${chCount > 1 ? "s" : ""} seront déplacés à la corbeille.` : "")
    );
    if (!ok) return;
    try {
      await apiSubjects("delete-subject", { subject_id: Number(id) });
      toast("Matière supprimée");
      close();
      if (state.currentSubject && String(state.currentSubject.subject_id) === String(id)) {
        state.currentSubject = null;
        state.view = "subjects";
      }
      await loadAll();
      renderAll();
    } catch (e) { toast(e.message); }
  });
}

// ================= Subject exam templates =================
// subjects.exam_templates : JSON [{name, items:[{title,desc,offset,action,method}]}]
// offset = jours relatifs à la date de l'évaluation (négatif = avant le jour J).
function openSubjectTemplatesModal(subject) {
  const root = $("#modalRoot");
  root.hidden = false;
  let templates = parseExamTemplates(subject.exam_templates);
  let view = "list"; // "list" | template index
  const methods = state.meta.methods || [];

  const close = () => { root.hidden = true; root.innerHTML = ""; };
  const persist = async () => {
    const json = JSON.stringify(templates);
    subject.exam_templates = json;
    await apiSubjects("update-subject", { subject_id: subject.subject_id, fields: { exam_templates: json } });
    const fresh = state.subjects.find((x) => Number(x.subject_id) === Number(subject.subject_id));
    if (fresh) fresh.exam_templates = json;
  };

  const itemRowHTML = (it, i, count) => `
    <div class="ct-exam-row" data-trow>
      <div class="ct-exam-row-main">
        <input type="text" class="ct-exam-title" data-f="title" value="${esc(it.title)}" placeholder="Titre de l'étape">
        <label class="ws-field" style="width:110px"><span class="ws-field-label">Jour</span>
          <input type="number" class="ct-exam-offset" data-f="offset" value="${it.offset ?? 0}" step="1" title="Décalage en jours par rapport à l'évaluation (ex. -7 = une semaine avant)"></label>
      </div>
      <input type="text" class="ct-exam-desc" data-f="desc" value="${esc(it.desc)}" placeholder="Détails pour la tâche (optionnel)">
      <div class="ct-exam-row-meta">
        <select class="ct-exam-action" data-f="action" title="Action chapitre liée">
          <option value="">Action —</option>
          ${LINKED_ACTIONS.map((a) => `<option value="${esc(a.value)}" ${a.value === it.action ? "selected" : ""}>${esc(a.label)}</option>`).join("")}
        </select>
        <select class="ct-exam-method" data-f="method" title="Méthode">
          <option value="">Méthode —</option>
          ${methods.map((m) => `<option value="${esc(m.method_id)}" ${String(m.method_id) === String(it.method) ? "selected" : ""}>${esc(m.name || `#${m.method_id}`)}</option>`).join("")}
        </select>
        <button class="ws-icon-btn ct-exam-move" type="button" data-trow-move="-1" aria-label="Déplacer l’étape vers le haut" title="Déplacer vers le haut" ${i === 0 ? "disabled" : ""}>↑</button>
        <button class="ws-icon-btn ct-exam-move" type="button" data-trow-move="1" aria-label="Déplacer l’étape vers le bas" title="Déplacer vers le bas" ${i === count - 1 ? "disabled" : ""}>↓</button>
        <button class="ws-icon-btn" type="button" data-trow-del title="Retirer l'étape">${uiIcon("x", 13)}</button>
      </div>
    </div>`;

  const collectItems = (rowsEl) => [...rowsEl.querySelectorAll("[data-trow]")].map((row) => ({
    title: row.querySelector('[data-f="title"]').value.trim(),
    desc: row.querySelector('[data-f="desc"]').value.trim(),
    offset: Number(row.querySelector('[data-f="offset"]').value) || 0,
    action: row.querySelector('[data-f="action"]').value,
    method: row.querySelector('[data-f="method"]').value,
  })).filter((r) => r.title);

  const renderList = () => {
    view = "list";
    root.innerHTML = `
      <div class="ws-modal-backdrop">
        <div class="ws-modal ws-modal-form" role="dialog" aria-modal="true">
          <div class="ws-modal-head">
            <h2>Templates de préparation — ${esc(subject.subject_name || "matière")}</h2>
            <button class="ws-icon-btn" type="button" data-close>${uiIcon("x", 13)}</button>
          </div>
          <div class="ws-modal-body">
            ${templates.length ? templates.map((t, i) => `
              <div class="ws-group ws-tplcard" style="margin-bottom:10px">
                <div class="ws-tpl-head">
                  <input type="text" class="ws-tpl-name tt-name" data-tt-name="${i}" value="${esc(t.name)}" placeholder="Nom du template">
                  <span class="ws-group-count">${t.items?.length || 0} étape${(t.items?.length || 0) > 1 ? "s" : ""}</span>
                </div>
                <div class="ws-tools" style="gap:6px">
                  <button class="ws-btn ws-btn-ghost" type="button" data-tt-edit="${i}">Modifier les étapes</button>
                  <button class="ws-btn ws-btn-ghost" type="button" data-tt-dup="${i}">Dupliquer</button>
                  <button class="ws-btn ws-btn-ghost" type="button" data-tt-del="${i}">Supprimer</button>
                </div>
              </div>`).join("")
            : `<p class="ws-tools-hint">Aucun template — le template basique (réglages Lumaris) sera proposé à la création d'évaluation.</p>`}
            <div class="ws-tools"><button class="ws-btn ws-btn-ghost" type="button" data-tt-add>+ Nouveau template</button></div>
          </div>
          <div class="ws-modal-foot">
            <button class="ws-btn ws-btn-primary" type="button" data-close>Fermer</button>
          </div>
        </div>
      </div>`;
    bindList();
  };

  const bindList = () => {
    root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
    root.querySelector(".ws-modal-backdrop").addEventListener("click", (e) => { if (e.target.classList.contains("ws-modal-backdrop")) close(); });
    root.querySelectorAll("[data-tt-name]").forEach((inp) => inp.addEventListener("change", async () => {
      templates[Number(inp.dataset.ttName)].name = inp.value.trim() || `Template ${Number(inp.dataset.ttName) + 1}`;
      inp.value = templates[Number(inp.dataset.ttName)].name;
      await persist().catch((e) => toast(e.message));
    }));
    root.querySelector("[data-tt-add]")?.addEventListener("click", async () => {
      templates.push({ name: `Template ${templates.length + 1}`, items: [] });
      await persist().catch((e) => toast(e.message)); renderList();
    });
    root.querySelectorAll("[data-tt-edit]").forEach((b) => b.addEventListener("click", () => renderEditor(Number(b.dataset.ttEdit))));
    root.querySelectorAll("[data-tt-dup]").forEach((b) => b.addEventListener("click", async () => {
      const i = Number(b.dataset.ttDup);
      templates.splice(i + 1, 0, JSON.parse(JSON.stringify(templates[i])));
      templates[i + 1].name = `${templates[i].name} (copie)`;
      await persist().catch((e) => toast(e.message)); renderList();
    }));
    root.querySelectorAll("[data-tt-del]").forEach((b) => b.addEventListener("click", async () => {
      const i = Number(b.dataset.ttDel);
      if (!(await lumarisConfirm(`Supprimer le template « ${templates[i].name} » ?`))) return;
      templates.splice(i, 1);
      await persist().catch((e) => toast(e.message)); renderList();
    }));
  };

  const renderEditor = (idx) => {
    view = idx;
    const t = templates[idx];
    if (!t) return renderList();
    root.innerHTML = `
      <div class="ws-modal-backdrop">
        <div class="ws-modal ws-modal-form" role="dialog" aria-modal="true">
          <div class="ws-modal-head">
            <h2>${esc(t.name)} — étapes</h2>
            <button class="ws-icon-btn" type="button" data-close>${uiIcon("x", 13)}</button>
          </div>
          <div class="ws-modal-body">
            <p class="ws-tools-hint">Chaque étape devient une tâche datée avant l'évaluation — « Jour » est le décalage en jours (ex. -7 = une semaine avant, 0 = le jour J). Les dates exactes se choisissent à la création de l'évaluation.</p>
            <div class="ct-exam">
              <div class="ct-exam-head">
                <span class="ws-field-label">Étapes du template</span>
                <button class="ws-btn ws-btn-ghost" type="button" data-tadd>+ Ajouter une étape</button>
              </div>
              <div class="ct-exam-list" data-trows>${(t.items || []).map((item, i, items) => itemRowHTML(item, i, items.length)).join("")}</div>
            </div>
          </div>
          <div class="ws-modal-foot">
            <button class="ws-btn ws-btn-ghost" type="button" data-back>← Méthodes</button>
            <button class="ws-btn ws-btn-primary" type="button" data-tsave>Enregistrer</button>
          </div>
        </div>
      </div>`;
    const rowsEl = root.querySelector("[data-trows]");
    root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
    root.querySelector(".ws-modal-backdrop").addEventListener("click", (e) => { if (e.target.classList.contains("ws-modal-backdrop")) close(); });
    root.querySelector("[data-back]").addEventListener("click", renderList);
    root.querySelector("[data-tadd]").addEventListener("click", () => {
      const count = rowsEl.querySelectorAll("[data-trow]").length;
      rowsEl.insertAdjacentHTML("beforeend", itemRowHTML({ title: "", desc: "", offset: -1, action: "", method: "" }, count, count + 1));
      rowsEl.querySelectorAll("[data-trow-move]").forEach((button) => {
        const row = button.closest("[data-trow]");
        const rows = [...rowsEl.querySelectorAll("[data-trow]")];
        const index = rows.indexOf(row);
        button.disabled = button.dataset.trowMove === "-1" ? index === 0 : index === rows.length - 1;
      });
    });
    rowsEl.addEventListener("click", (e) => {
      const del = e.target.closest("[data-trow-del]");
      if (del) {
        del.closest("[data-trow]")?.remove();
      } else {
        const move = e.target.closest("[data-trow-move]");
        const row = move?.closest("[data-trow]");
        if (!row) return;
        if (Number(move.dataset.trowMove) < 0 && row.previousElementSibling) rowsEl.insertBefore(row, row.previousElementSibling);
        if (Number(move.dataset.trowMove) > 0 && row.nextElementSibling) rowsEl.insertBefore(row.nextElementSibling, row);
      }
      rowsEl.querySelectorAll("[data-trow]").forEach((row, i, rows) => {
        row.querySelector('[data-trow-move="-1"]').disabled = i === 0;
        row.querySelector('[data-trow-move="1"]').disabled = i === rows.length - 1;
      });
    });
    root.querySelector("[data-tsave]").addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true; btn.textContent = "Enregistrement…";
      try {
        t.items = collectItems(rowsEl);
        await persist();
        toast(`Template « ${t.name} » enregistré`);
        renderList();
      } catch (err) {
        toast(err.message);
        btn.disabled = false; btn.textContent = "Enregistrer";
      }
    });
  };

  renderList();
}

// ================= Evaluation (contrôle / examen) creation =================
// Creates a dated event carrying the exam config (notation /x, max duration),
// flags the chapter as awaiting evaluation, then offers the prep plan.
async function openEvaluationModal() {
  const root = $("#modalRoot");
  root.hidden = false;

  const subjOpts = state.subjects.map((s) => `<option value="${s.subject_id}">${esc(s.subject_name || `Matière ${s.subject_id}`)}</option>`).join("");
  const chOpts = state.chapters.map((c) => `<option value="${c.lesson_id}" data-sub="${c.subject_id ?? ""}">${esc(c.lesson_name || `Chapitre ${c.lesson_id}`)}</option>`).join("");
  const defaultDate = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);

  root.innerHTML = `
    <div class="ws-modal-backdrop">
      <div class="ws-modal ws-modal-form" role="dialog" aria-modal="true">
        <div class="ws-modal-head">
          <h2>Nouvelle évaluation</h2>
          <button class="ws-icon-btn" type="button" data-close>${uiIcon("x", 13)}</button>
        </div>
        <div class="ws-modal-body">
          <div class="ws-dsec"><h3>Évaluation</h3><div class="ws-dsec-body"><div class="ws-dsec-in"><div class="ws-dgrid">
            <label class="ws-field ws-field-wide"><span class="ws-field-label">Titre</span>
              <input type="text" id="ev_title" placeholder="ex. Contrôle — Chapitre 3"></label>
            <label class="ws-field"><span class="ws-field-label">Matière</span>
              <select id="ev_subject"><option value="">—</option>${subjOpts}</select></label>
            <label class="ws-field"><span class="ws-field-label">Chapitre</span>
              <select id="ev_chapter"><option value="">—</option>${chOpts}</select></label>
            <label class="ws-field"><span class="ws-field-label">Date</span>
              ${lumarisDateField({ id: "ev_date", value: defaultDate, mode: "date" })}</label>
            <label class="ws-field"><span class="ws-field-label">Notation (/x)</span>
              <input type="number" id="ev_notation" min="1" max="100" step="0.5" value="20"></label>
            <label class="ws-field"><span class="ws-field-label">Durée max (min, vide = aucune)</span>
              <input type="number" id="ev_duration" min="1" max="600" placeholder="ex. 60"></label>
          </div></div></div></div>
          <div class="ct-exam">
            <div class="ct-exam-head">
              <span class="ws-field-label">Plan de préparation — le contrôle pilote les dates</span>
              <select id="ev_template" class="ct-exam-template" title="Template de préparation"><option value="basic">Template basique</option></select>
              <button class="ws-btn ws-btn-ghost" type="button" data-add-row>+ Ajouter une étape</button>
            </div>
            <div class="ct-exam-list" data-rows>${examPlanListHTML(examPlanDefaults(defaultDate))}</div>
          </div>
          <p class="ws-tools-hint">L'évaluation est créée comme événement daté. Si un chapitre est choisi, sa date de test et le statut « en attente d'évaluation » sont renseignés. Chaque étape du plan devient une tâche datée, liée à une action du chapitre et à une méthode — tout est modifiable avant création.</p>
        </div>
        <div class="ws-modal-foot">
          <button class="ws-btn ws-btn-ghost" type="button" data-close>Annuler</button>
          <button class="ws-btn ws-btn-primary" type="button" data-submit>Créer l'évaluation</button>
        </div>
      </div>
    </div>`;

  const close = () => { root.hidden = true; root.innerHTML = ""; };
  root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
  // No backdrop-close: the plan rows are unsaved input — only Annuler/✕ close it.

  const subjSel = root.querySelector("#ev_subject");
  const chSel = root.querySelector("#ev_chapter");
  const titleEl = root.querySelector("#ev_title");
  const syncChapters = () => {
    const sid = subjSel.value;
    [...chSel.options].forEach((o) => {
      if (!o.value) return;
      o.hidden = !!sid && o.dataset.sub !== sid;
    });
    if (chSel.selectedOptions[0]?.hidden) chSel.value = "";
  };
  subjSel.addEventListener("change", syncChapters);
  syncChapters();

  // ---- exam template selector: basic (shared, settings) + subject templates ----
  const rowsEl = root.querySelector("[data-rows]");
  const tplSel = root.querySelector("#ev_template");
  const dateEl = root.querySelector("#ev_date");
  let basicItems = null;
  try {
    const prefs = await apiWorkspacePrefs("get");
    const v = prefs?.prefs?.[EXAM_TEMPLATE_BASIC_KEY]?.value;
    basicItems = Array.isArray(v) ? v : (Array.isArray(v?.items) ? v.items : null);
  } catch { basicItems = null; }
  const applyTemplate = (key) => {
    const examDate = dateEl.value || defaultDate;
    let rows;
    if (key === "basic") {
      rows = basicItems?.length ? examTemplateRows({ items: basicItems }, examDate) : examPlanDefaults(examDate);
    } else {
      const sub = state.subjects.find((s) => String(s.subject_id) === subjSel.value);
      const t = parseExamTemplates(sub?.exam_templates)[Number(key)];
      rows = t ? examTemplateRows(t, examDate) : [];
    }
    rowsEl.innerHTML = examPlanListHTML(rows);
  };
  const syncTemplates = () => {
    const sub = state.subjects.find((s) => String(s.subject_id) === subjSel.value);
    const tpls = sub ? parseExamTemplates(sub.exam_templates) : [];
    tplSel.innerHTML = `<option value="basic">Template basique</option>` +
      tpls.map((t, i) => `<option value="${i}">${esc(t.name)}</option>`).join("");
    tplSel.value = "basic";
    applyTemplate("basic");
  };
  subjSel.addEventListener("change", syncTemplates);
  tplSel.addEventListener("change", () => applyTemplate(tplSel.value));
  syncTemplates();

  const autoTitle = () => {
    const ch = state.chapters.find((c) => String(c.lesson_id) === chSel.value);
    const sub = state.subjects.find((s) => String(s.subject_id) === subjSel.value);
    const what = ch?.lesson_name || sub?.subject_name;
    if (what && !titleEl.dataset.touched) titleEl.value = `Évaluation — ${what}`;
  };
  chSel.addEventListener("change", autoTitle);
  subjSel.addEventListener("change", autoTitle);
  titleEl.addEventListener("input", () => { titleEl.dataset.touched = "1"; });

  // ---- prep plan rows: exam date drives untouched dates, rows add/remove ----
  dateEl.addEventListener("change", () => {
    const iso = dateEl.value;
    if (!iso) return;
    rowsEl.querySelectorAll("[data-row]").forEach((row) => {
      const raw = row.dataset.offset;
      const off = raw === "" || raw == null ? undefined : Number(raw);
      const d = row.querySelector(".ct-exam-date");
      if (off !== undefined && !Number.isNaN(off) && d && !d.dataset.touched) {
        const dt = new Date(`${iso}T12:00:00`);
        dt.setDate(dt.getDate() + off);
        d.value = dt.toISOString().slice(0, 10);
      }
    });
    refreshDatePickerLabels(root);
  });
  rowsEl.addEventListener("input", (e) => {
    if (e.target.classList.contains("ct-exam-date")) e.target.dataset.touched = "1";
  });
  rowsEl.addEventListener("click", (e) => {
    const del = e.target.closest("[data-row-del]");
    if (del) {
      del.closest("[data-row]")?.remove();
    } else {
      const move = e.target.closest("[data-row-move]");
      const row = move?.closest("[data-row]");
      if (!row) return;
      if (Number(move.dataset.rowMove) < 0 && row.previousElementSibling) rowsEl.insertBefore(row, row.previousElementSibling);
      if (Number(move.dataset.rowMove) > 0 && row.nextElementSibling) rowsEl.insertBefore(row.nextElementSibling, row);
    }
    rowsEl.querySelectorAll("[data-row]").forEach((row, i, rows) => {
      row.querySelector('[data-row-move="-1"]').disabled = i === 0;
      row.querySelector('[data-row-move="1"]').disabled = i === rows.length - 1;
    });
  });
  root.querySelector("[data-add-row]").addEventListener("click", () => {
    rowsEl.insertAdjacentHTML("beforeend", examPlanListHTML([{ title: "", desc: "", date: dateEl.value || defaultDate, action: "", method: "" }]));
    rowsEl.querySelectorAll("[data-row]").forEach((row, i, rows) => {
      row.querySelector('[data-row-move="-1"]').disabled = i === 0;
      row.querySelector('[data-row-move="1"]').disabled = i === rows.length - 1;
    });
  });

  root.querySelector("[data-submit]").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const chId = chSel.value ? Number(chSel.value) : null;
    const subId = subjSel.value ? Number(subjSel.value) : (chId ? Number(state.chapters.find((c) => c.lesson_id === chId)?.subject_id) || null : null);
    const date = root.querySelector("#ev_date").value;
    const title = titleEl.value.trim() || `Évaluation — ${state.chapters.find((c) => c.lesson_id === chId)?.lesson_name || state.subjects.find((s) => s.subject_id === subId)?.subject_name || "générale"}`;
    const notation = Math.max(1, Number(root.querySelector("#ev_notation").value) || 20);
    const durRaw = root.querySelector("#ev_duration").value;
    const maxMinutes = durRaw ? Math.max(1, Number(durRaw)) : null;

    btn.disabled = true; btn.textContent = "Création…";
    try {
      const remindDate = date ? new Date(`${date}T08:00:00`) : null;
      await apiTasks("create", {
        table: "events",
        fields: {
          title,
          remind: 1,
          remind_date: remindDate && !isNaN(remindDate) ? remindDate.toISOString() : "",
          chapter_id: chId,
          subject_id: subId,
          linked_action: "eval",
          additional_data: JSON.stringify({ evaluation: { notation, max_minutes: maxMinutes } }),
        },
      });
      const chapter = chId ? state.chapters.find((c) => c.lesson_id === chId) : null;
      if (chapter && date) {
        await apiSubjects("update-chapter", { lesson_id: chId, fields: { tests_date: date, awaiting_evaluation: 1 } });
      }
      const planItems = collectExamPlanRows(rowsEl);
      let planCreated = 0;
      if (planItems.length) {
        planCreated = await createExamPlanTasks(planItems, { lesson_id: chId, subject_id: subId }, date);
      }
      toast(`Évaluation créée${planCreated ? ` — ${planCreated} tâche${planCreated > 1 ? "s" : ""} de préparation` : ""}`);
      close();
      await loadAll();
    } catch (err) {
      toast(err.message);
      btn.disabled = false; btn.textContent = "Créer l'évaluation";
    }
  });
}

// ================= Chapter tools: import & AI =================
function onChapterTool(tool, chapter) {
  const lessonId = chapter.lesson_id;
  if (tool === "course-view") return openChapterCourse(chapter);
  if (tool === "graph") return import("./graphs.js").then(({openGraphTool}) => openGraphTool(chapter, subjectOfChapter(chapter)))
    .catch(error => toast("Grapheur : " + (error?.message || "impossible à ouvrir")));
  if (tool === "translator") return import("./translator.js").then(({openTranslator}) => openTranslator(chapter, subjectOfChapter(chapter)))
    .catch(error => toast("Traducteur : " + (error?.message || "impossible à ouvrir")));
  if (tool === "quiz") {
    const activities = parseMaybeJSON(chapter.tests)?.activities;
    return Array.isArray(activities) && activities.length
      ? openTestSimulation(chapter)
      : onChapterTool("activities", chapter);
  }
  if (tool === "lumaquiz") {
    const subject = subjectOfChapter(chapter);
    return subject ? openLumaQuizModal({ subject, chapters: chaptersOf(subject.subject_id).filter((c) => !flagOn(c.is_book)), chapter }) : undefined;
  }
  if (tool === "learn") return openLearnSession(chapter, "guided");
  if (tool === "import") {
    return openImportModal({
      initialSessionDate: String(chapter.session_date || "").slice(0, 10) || dayKeyOf(new Date()),
      subject: subjectOfChapter(chapter),
      aiContext: { lesson_id: chapter.lesson_id, subject_id: chapter.subject_id },
      draftKey: `lumaris-import:${chapter.lesson_id}`,
      onImport: (target, text, meta = {}) => {
        // Everything runs in the background — the modal closes immediately and
        // progress/success/failure is reported through toasts.
        (async () => {
          // AI cleanup first — fixes recognition errors, arranges sentences,
          // applies the student's extra instructions. Falls back to raw text.
          let outText = text;
          try {
            const cleaned = await apiLearning("clean-lesson", {
              text, instructions: meta.instructions || "", source: meta.source || "import",
              lesson_id: chapter.lesson_id, subject_id: chapter.subject_id,
              web_search: meta.web_search || "",
            });
            if (cleaned?.text?.trim()) outText = cleaned.text;
          } catch { /* keep the raw extraction */ }
          let fields;
          let okMsg = "Contenu de la leçon importé";
          if (target === "body") {
            // Course-day import — merge into the day matching the session date,
            // creating it when it doesn't exist yet.
            const days = parseCourseDays(chapter.body, chapter.session_date);
            const day = validCourseDay(meta.session_date)
              || courseDayForEdit(days, chapter.session_date)
              || validCourseDay(chapter.session_date);
            if (!day) throw new Error("Choisis une date de séance valide — elle détermine le jour de cours.");
            const prev = String(days[day] || "").trim();
            days[day] = prev ? `${prev}\n\n${outText}` : outText;
            fields = { body: serializeCourseDays(days) };
            okMsg = `Cours ajouté au ${day}`;
          } else {
            const cur = chapter[target] || "";
            fields = { [target]: cur ? `${cur}\n\n${outText}` : outText };
          }
          if (meta.session_date) fields.session_date = meta.session_date;
          await apiSubjects("update-chapter", { lesson_id: lessonId, fields });
          toast(`${okMsg}`);
          await loadAll();
          if (meta.gen_flashcards) {
            toast("Génération des flashcards en cours…");
            apiLearning("flashcards", { lesson_id: lessonId, append: true })
              .then((r) => { toast(`${r.added ?? r.count} flashcards générées`); loadAll(); })
              .catch((e) => toast(`Flashcards : ${e.message}`));
          }
          // Visuels à chaque import : carte mentale + schéma, en mode
          // actualisation — les branches/figures existantes sont conservées
          // et enrichies au lieu d'être régénérées de zéro. À la toute fin :
          // génération automatique du cours s'il n'existe pas encore.
          apiLearning("chapter-visuals", { lesson_id: lessonId, update: true })
            .then((r) => { if (r?.updated?.length) { toast("Carte mentale et schéma mis à jour"); loadAll(); } })
            .catch(() => {})
            .finally(() => maybeAutoGenerateCourse(lessonId, {
              ...chapter,
              body: fields.body ?? chapter.body,
              session_date: fields.session_date ?? chapter.session_date,
            }));
        })().catch((e) => {
          toast(`Import échoué : ${e.message || "erreur serveur"}`);
          loadAll();
        });
      },
    });
  }
  if (tool === "course") {
    // « hasCourse » = un cours GÉNÉRÉ existe — le contenu importé seul ne
    // doit pas déclencher le mode régénération (sinon le backend exclut le
    // body de la source et répond « No raw content »).
    const hasCourse = !!chapterGeneratedText(chapter);
    // Une génération est peut-être déjà en cours pour ce chapitre (fenêtre
    // fermée plus tôt) : on rouvre directement le panneau de progression —
    // exactement là où on en était — sans repasser par confirmation/options.
    (async () => {
      try {
        const st = await apiLearning("course-status", { lesson_id: lessonId });
        const pl = st?.job?.payload ? (typeof st.job.payload === "string" ? JSON.parse(st.job.payload) : st.job.payload) : null;
        if (st?.job && st.job.status !== "done" && Array.isArray(pl?.outline) && pl.outline.length) {
          await runCourseGeneration(lessonId, "", true, "", pl?.regenerate === true);
          return;
        }
      } catch { /* vérification best-effort */ }
      const go = async () => {
        const opts = await askKeyConcepts(lessonId);
        if (!opts) return; // fenêtre fermée = annulé, brouillon conservé
        await runCourseGeneration(lessonId, opts?.concepts || "", opts?.withDiagram !== false, opts?.instructions || "", hasCourse);
      };
      // A chapter that already has a course gets a FULL regeneration: the old
      // course is replaced (archived server-side, restorable) — never appended.
      confirmGenerate({
        title: hasCourse ? "Régénérer le cours" : "Générer le cours",
        minutes: estimateMinutes(chapter, "course"),
        detail: hasCourse
          ? "Le cours actuel sera entièrement remplacé par une nouvelle version générée à partir des mêmes sources. La version actuelle est archivée et pourra être restaurée."
          : "Le cours est construit par étapes à partir du contenu du chapitre.",
        confirmLabel: hasCourse ? "Régénérer le cours" : "Générer le cours",
        onGo: go,
      });
    })();
    return;
  }
  if (tool === "flashcards") {
    return confirmGenerate({
      title: "Générer les flashcards",
      minutes: estimateMinutes(chapter, "flashcards"),
      detail: "Les cartes sont générées à partir du contenu actuel du cours.",
      confirmLabel: "Générer les flashcards",
      onGo: () => runFlashcards(lessonId),
    });
  }
  if (tool === "activities") {
    return confirmGenerate({
      title: "Générer les activités",
      minutes: estimateMinutes(chapter, "activities"),
      detail: "Exercices et tests générés à partir du cours.",
      confirmLabel: "Générer les activités",
      extra: `<label class="ws-field ws-field-check" style="margin-top:12px"><input type="checkbox" data-instant-only>
        <span><strong>Correction instantanée</strong> — uniquement des questions sans saisie clavier (QCM, vrai/faux, texte à trous, association…) : réponses, indices et justifications pré-calculés, aucune latence à la correction.</span></label>`,
      onGo: (el) => runActivities(lessonId, !!el?.querySelector("[data-instant-only]")?.checked),
    });
  }
  if (tool === "run") return openTestSimulation(chapter);
  if (tool === "review") return openReviewMenu(chapter);
  if (tool === "session-dashboard") return openLearningDashboard(chapter);
  if (tool === "session-exercise") return openLearningSession(chapter, "exercise");
  if (tool === "session-review") {
    const cards = parseMaybeJSON(chapter.flashcards)?.cards;
    return Array.isArray(cards) && cards.length
      ? openLearningSession(chapter, "review")
      : onChapterTool("flashcards", chapter);
  }
  if (tool === "flashcards-review") {
    const cards = parseMaybeJSON(chapter.flashcards)?.cards;
    return Array.isArray(cards) && cards.length
      ? openFlashcardReview(chapter)
      : onChapterTool("flashcards", chapter);
  }
  if (tool === "examplan") return openExamPlan(chapter);
  if (tool === "ask") return openAskAI(chapter);
  if (tool === "edit") return openEntityModal("chapter", lessonId, chapter);
  if (tool === "editai") return openEditCourseModal(chapter);
  if (tool === "eval") return toggleEvaluation(chapter);
  if (tool === "evaluations") return openChapterEvaluations(chapter);
  if (tool === "mindmap") return openMindMap(chapter);
  if (tool === "diagram") {
    const subj = subjectOfChapter(chapter);
    if (!flagOn(subj?.chapters_diagram)) {
      return toast("Les schémas sont désactivés pour cette matière — active « Onglet Schéma dans les chapitres » dans les réglages de la matière.");
    }
    return openChapterDiagram(chapter);
  }
  if (tool === "translations") {
    return openChapterTranslations(chapter, { subject: subjectOfChapter(chapter), toast });
  }
  if (tool === "definitions") return openChapterDefinitions(chapter);
  if (tool === "export") return openChapterExport(chapter, {
    courseEntries: chapterCourseEntries(chapter),
    subjectName: state.subjects.find((x) => String(x.subject_id) === String(chapter.subject_id))?.subject_name || "",
    toast,
  });
  if (tool === "visuals-refresh") {
    return confirmGenerate({
      title: "Régénérer les visuels",
      minutes: 1,
      detail: "Carte mentale, schéma animé et lexique (définitions, notions, traductions) recréés par l'IA à partir du cours actuel.",
      confirmLabel: "Régénérer",
      onGo: async () => {
        toast("Génération des visuels en cours…");
        try {
          await refreshChapterVisuals(lessonId);
          await apiLearning("chapter-definitions", { lesson_id: lessonId }).catch(() => null);
          toast("Visuels et lexique régénérés");
          await loadAll();
        } catch (e) {
          toast(`Visuels : ${e.message}`);
        }
      },
    });
  }
}

// ---------- Course generation (resumable, section by section) ----------
function openGenModal(title) {
  const root = document.getElementById("modalRoot");
  root.hidden = false;
  root.innerHTML = `
    <div class="ws-modal-backdrop">
      <div class="ws-modal ws-gen-modal" role="dialog" aria-modal="true">
        <div class="ws-modal-head"><h2>${esc(title)}</h2></div>
        <div class="ws-modal-body"><div class="ws-gen-list" data-list></div><div class="ws-gen-status" data-status></div></div>
        <div class="ws-modal-foot"><button class="ws-btn ws-btn-ghost" type="button" data-close>Fermer</button></div>
      </div>
    </div>`;
  const close = () => { root.hidden = true; root.innerHTML = ""; };
  root.querySelector("[data-close]").addEventListener("click", close);
  root.querySelector(".ws-modal-backdrop").addEventListener("click", (e) => { if (e.target.classList.contains("ws-modal-backdrop")) close(); });
  return {
    list: root.querySelector("[data-list]"),
    status: root.querySelector("[data-status]"),
    foot: root.querySelector(".ws-modal-foot"),
    setSections(sections, done) {
      this.list.innerHTML = sections.map((s, i) => `
        <div class="ws-gen-item" data-i="${i}">
          <span class="ws-gen-dot" data-dot></span>
          <span class="ws-gen-name">${esc(s.title || `Section ${i + 1}`)}</span>
          <span class="ws-gen-state" data-state>${done?.[i] ? "fait" : "…"}</span>
        </div>`).join("");
    },
    setItem(i, stateName) {
      const item = this.list.querySelector(`[data-i="${i}"]`);
      if (!item) return;
      item.querySelector("[data-state]").textContent = stateName === "done" ? "fait" : stateName === "error" ? "erreur" : stateName === "run" ? "…" : stateName;
      item.querySelector("[data-dot]").className = `ws-gen-dot ${stateName === "done" ? "ok" : stateName === "error" ? "err" : "run"}`;
    },
    setStatus(t) { this.status.textContent = t; },
  };
}

// Ask for optional "notions importantes" before building the course plan.
// Brouillon des options de génération, conservé par chapitre : fermer la
// fenêtre ne doit pas faire perdre ce qui a été tapé — rouvrir restaure
// exactement là où on en était. Le brouillon n'est effacé que quand les
// options sont réellement consommées (« Continuer »).
function askKeyConcepts(lessonId = "") {
  const draftKey = `lumaris-genopts:${lessonId || "default"}`;
  let draft = null;
  try { draft = JSON.parse(sessionStorage.getItem(draftKey) || "null"); } catch {}
  const readFields = (root) => ({
    concepts: root.querySelector(".cd-concepts")?.value || "",
    instructions: root.querySelector(".cd-instructions")?.value || "",
    withDiagram: root.querySelector(".cd-withdiagram")?.checked !== false,
  });
  const saveDraft = (root) => {
    try { sessionStorage.setItem(draftKey, JSON.stringify(readFields(root))); } catch {}
  };
  return new Promise((resolve) => {
    const root = $("#modalRoot");
    root.hidden = false;
    root.innerHTML = `
      <div class="ws-modal-backdrop">
        <div class="ws-modal" role="dialog" aria-modal="true" aria-label="Notions importantes">
          <div class="ws-modal-head"><h2>Notions importantes</h2><button class="ws-icon-btn" type="button" data-close>${uiIcon("x", 13)}</button></div>
          <div class="ws-modal-body">
            <p class="cd-hint" style="margin-bottom:12px">Notions que tu veux absolument voir traitées en priorité dans le cours (séparées par des virgules ou des retours à la ligne). Laisse vide pour tout couvrir équitablement.</p>
            <textarea class="cd-concepts" rows="4" placeholder="ex. mitose, adn polymérase, réplication semi-conservative…"></textarea>
            <label class="ws-field ws-field-wide" style="margin-top:12px"><span class="ws-field-label">Remarque pour l'IA <span style="font-weight:400;color:var(--muted)">(optionnel — le cours est entièrement régénéré en tenant compte de cette consigne)</span></span>
              <textarea class="cd-instructions" rows="3" placeholder="ex. refais le cours avec plus d'exemples concrets ; ajoute une partie sur les expériences ; vulgarise pour un niveau 3e…"></textarea>
            </label>
            <label class="ws-check" style="margin-top:12px; gap:10px; align-items:center">
              <input type="checkbox" class="cd-withdiagram" checked>
              <span class="ws-check-ui"></span>
              <span>Créer aussi des schémas animés (la carte mentale est toujours générée)</span>
            </label>
          </div>
          <div class="ws-modal-foot">
            <button class="ws-btn ws-btn-ghost" type="button" data-skip>Passer</button>
            <button class="ws-btn ws-btn-primary" type="button" data-go>Continuer</button>
          </div>
        </div>
      </div>`;
    const conceptsEl = root.querySelector(".cd-concepts");
    const instrEl = root.querySelector(".cd-instructions");
    const diagEl = root.querySelector(".cd-withdiagram");
    if (draft) {
      if (draft.concepts) conceptsEl.value = draft.concepts;
      if (draft.instructions) instrEl.value = draft.instructions;
      diagEl.checked = draft.withDiagram !== false;
    }
    // Sauvegarde à chaque frappe — même un crash navigateur conserve le brouillon.
    root.querySelector(".ws-modal-body").addEventListener("input", () => saveDraft(root));
    root.querySelector(".ws-modal-body").addEventListener("change", () => saveDraft(root));
    const close = (value, consume = false) => {
      try { consume ? sessionStorage.removeItem(draftKey) : saveDraft(root); } catch {}
      root.hidden = true; root.innerHTML = ""; resolve(value);
    };
    const cancel = () => close(null); // X / backdrop = annuler — le brouillon reste
    const skip = () => close({ concepts: "", withDiagram: true, instructions: "" }); // « Passer » = générer sans options
    root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", cancel));
    root.querySelector("[data-skip]")?.addEventListener("click", skip);
    root.querySelector("[data-go]")?.addEventListener("click", () => close(readFields(root), true));
    root.querySelector(".ws-modal-backdrop").addEventListener("click", (e) => { if (e.target.classList.contains("ws-modal-backdrop")) cancel(); });
  });
}

// Pilotes de génération déjà actifs par chapitre — évite qu'une réouverture
// du panneau lance une seconde boucle sur le même job (double écriture).
const activeCourseRuns = new Set();

// Rattache un panneau de progression en lecture à un job déjà piloté
// ailleurs (ex. génération auto en arrière-plan) — poll course-status.
function watchCourseJob(lessonId) {
  const modal = openGenModal("Génération du cours…");
  let stopped = false;
  let lastSig = "";
  const tick = async () => {
    if (stopped || !modal.el.isConnected) { stopped = true; return; }
    try {
      const st = await apiLearning("course-status", { lesson_id: lessonId });
      const pl = st?.job?.payload ? (typeof st.job.payload === "string" ? JSON.parse(st.job.payload) : st.job.payload) : null;
      const outline = Array.isArray(pl?.outline) ? pl.outline : [];
      const done = Array.isArray(pl?.done) ? pl.done : outline.map(() => false);
      if (outline.length) {
        // setSections reconstruit la liste — on ne le fait que si le plan
        // change, sinon le scroll sauterait à chaque tick.
        const sig = outline.map((s) => s?.title || "").join("|");
        if (sig !== lastSig) { lastSig = sig; modal.setSections(outline, done); }
        outline.forEach((_, i) => modal.setItem(i, done[i] ? "done" : "…"));
      }
      if (st?.job?.status === "done") {
        modal.setStatus("Cours terminé — corps mis à jour.");
        toast("Cours généré");
        await loadAll();
        stopped = true;
        return;
      }
      modal.setStatus(`En cours — ${done.filter(Boolean).length}/${outline.length || "…"} sections`);
    } catch { /* on réessaie au prochain tick */ }
    if (!stopped) setTimeout(tick, 4000);
  };
  tick();
}

async function runCourseGeneration(lessonId, keyConcepts = "", withDiagram = true, instructions = "", regenerate = false, { keepRunning = false } = {}) {
  // Un pilote tourne déjà pour ce chapitre → on se contente de suivre.
  if (activeCourseRuns.has(lessonId)) return watchCourseJob(lessonId);
  activeCourseRuns.add(lessonId);
  try {
    return await runCourseGenerationInner(lessonId, keyConcepts, withDiagram, instructions, regenerate, keepRunning);
  } finally {
    activeCourseRuns.delete(lessonId);
  }
}

async function runCourseGenerationInner(lessonId, keyConcepts = "", withDiagram = true, instructions = "", regenerate = false, keepRunning = false) {
  const modal = openGenModal(regenerate ? "Régénération du cours…" : "Génération du cours…");
  try {
    // Resume an unfinished job if one exists
    let jobId, outline, done;
    const st = await apiLearning("course-status", { lesson_id: lessonId });
    const stPayload = st.job?.payload ? (typeof st.job.payload === "string" ? JSON.parse(st.job.payload) : st.job.payload) : null;
    // Resume an unfinished job — but a regeneration request never resumes a
    // plain (append-mode) job: it must start a fresh replacing plan instead.
    if (st.job && st.job.status !== "done" && stPayload?.outline && (!regenerate || stPayload.regenerate)) {
      jobId = st.job.job_id;
      outline = stPayload.outline; done = stPayload.done || outline.map(() => false);
      modal.setStatus("Reprise de la génération précédente…");
    } else {
      modal.setStatus(regenerate ? "Planification de la nouvelle version…" : "Planification du plan du cours…");
      const plan = await apiLearning("course-plan", {
        lesson_id: lessonId,
        with_diagram: withDiagram !== false,
        regenerate: regenerate === true,
        ...(String(keyConcepts || "").trim() ? { key_concepts: String(keyConcepts).trim() } : {}),
        ...(String(instructions || "").trim() ? { instructions: String(instructions).trim() } : {}),
      });
      jobId = plan.job_id; outline = plan.outline; done = outline.map(() => false);
    }
    modal.setSections(outline, done);

    for (let i = 0; i < outline.length; i++) {
      // Fenêtre fermée → on met la génération en pause à la frontière de
      // section ; le job serveur garde sa progression et la réouverture
      // du panneau la reprend exactement là où elle en était. keepRunning
      // (génération auto) poursuit en arrière-plan comme avant.
      if (!keepRunning && !modal.el.isConnected) return;
      if (done[i]) { modal.setItem(i, "done"); continue; }
      modal.setItem(i, "writing…");
      modal.setStatus(`Section ${i + 1}/${outline.length} — ${outline[i].title || ""}`);
      try {
        const r = await apiLearning("course-section", { job_id: jobId, index: i });
        done[i] = true;
        modal.setItem(i, "done");
        if (r.status === "done") break;
      } catch (e) {
        modal.setItem(i, "error");
        modal.setStatus(`Échec de la section ${i + 1} : ${e.message} — rouvrez ce panneau pour réessayer.`);
        return;
      }
    }
    modal.setStatus("Cours terminé — corps mis à jour.");
    toast(regenerate ? "Cours régénéré" : "Cours généré");
    // Offer to restore the archived pre-regeneration course when available.
    try {
      const fin = await apiLearning("course-status", { job_id: jobId });
      if (fin?.can_restore && modal.foot) {
        const btn = document.createElement("button");
        btn.className = "ws-btn ws-btn-ghost";
        btn.type = "button";
        btn.textContent = "Restaurer la version précédente";
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          try {
            await apiLearning("course-restore", { job_id: jobId });
            toast("Version précédente restaurée");
            modal.foot.querySelector("[data-close]")?.click();
            await loadAll();
          } catch (e) {
            btn.disabled = false;
            toast(e.message);
          }
        });
        modal.foot.prepend(btn);
      }
    } catch { /* restore is best-effort */ }
    await loadAll();
  } catch (e) {
    modal.setStatus(`Erreur : ${e.message}`);
    toast(e.message);
  }
}

// Après un import de cours : si le chapitre n'a encore AUCUN cours généré,
// on lance la génération complète en arrière-plan (plan → sections →
// visuels/lexique côté worker). Un cours existant — clé "generated" ou job
// déjà terminé, y compris l'ancien format mélangé aux jours datés — n'est
// JAMAIS régénéré automatiquement : la régénération reste manuelle.
async function maybeAutoGenerateCourse(lessonId, chapterLike = {}) {
  try {
    const days = parseCourseDays(chapterLike.body, chapterLike.session_date);
    if (String(days.generated || "").trim()) return;
    const st = await apiLearning("course-status", { lesson_id: lessonId });
    if (st?.job?.status === "done") return;
    const subj = subjectOfChapter(chapterLike);
    await runCourseGeneration(lessonId, "", flagOn(subj?.chapters_diagram), "", false, { keepRunning: true });
  } catch (e) {
    toast(`Génération automatique du cours : ${e.message || "erreur"}`);
  }
}

async function runFlashcards(lessonId) {
  toast("Génération des flashcards… cela peut prendre une minute");
  try {
    const r = await apiLearning("flashcards", { lesson_id: lessonId });
    toast(`${r.count} flashcards générées`);
    await loadAll();
  } catch (e) { toast(e.message); }
}

async function runActivities(lessonId, instantOnly = false) {
  toast("Génération des activités… cela peut prendre une minute");
  try {
    const r = await apiLearning("activities", { lesson_id: lessonId, count: 10, ...(instantOnly ? { keyboard_input: false } : {}) });
    toast(`${r.count} activités générées (${(r.components || []).join(", ")})`);
    await loadAll();
  } catch (e) { toast(e.message); }
}

// ================= UI events =================
function bindUI() {
  $("#sectionTabs").addEventListener("click", (e) => {
    const btn = e.target.closest(".ws-seg");
    if (!btn) return;
    state.view = btn.dataset.section === "subjects" ? "subjects" : btn.dataset.section === "timetable" ? "timetable" : btn.dataset.section === "notes" ? "notes" : "afterclass";
    if (btn.dataset.section === "subjects") state.subjectsView = "all";
    state.currentSubject = null;
    state.currentChapter = null;
    state.template = null;
    closeDetail();
    renderAll();
  });

  $("#taskTabs").addEventListener("click", (e) => {
    const btn = e.target.closest(".ws-seg");
    if (!btn) return;
    state.view = btn.dataset.view;
    state.currentChapter = null;
    closeDetail();
    renderAll();
  });

  $("#subjectTabs").addEventListener("click", (e) => {
    const btn = e.target.closest(".ws-seg");
    if (!btn) return;
    const v = btn.dataset.subjectView;
    state.subjectsView = v;
    state.view = v === "trash" ? "subject-trash" : "subjects";
    state.currentSubject = null;
    state.currentChapter = null;
    state.template = null;
    closeDetail();
    renderAll();
  });

  // Outils de la matière ouverte (Chapitres / Lectures / Calculatrice…).
  $("#subjectToolTabs")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".ws-seg");
    if (!btn) return;
    state.subjectTab = btn.dataset.subjTab;
    renderAll();
  });

  // ---- Template dropdown ----
  const tplMenu = $("#templateMenu");
  const tplPop = $("#templatePop");
  let tplCloseTimer = null;
  const tplOpen = () => { clearTimeout(tplCloseTimer); tplPop.hidden = false; };
  const tplClose = (delay = 0) => {
    clearTimeout(tplCloseTimer);
    tplCloseTimer = setTimeout(() => { tplPop.hidden = true; }, delay);
  };
  tplMenu.addEventListener("mouseenter", tplOpen);
  tplMenu.addEventListener("mouseleave", () => tplClose(120));
  $("#templateSelect").addEventListener("click", () => { tplPop.hidden ? tplOpen() : tplClose(0); });
  tplPop.addEventListener("click", (e) => {
    const item = e.target.closest("[data-tpl]");
    if (item) {
      const t = state.templates[templateKind()]?.find((x) => String(x.template_id) === item.dataset.tpl);
      state.template = t || null;
      tplClose(0);
      renderAll();
      toast(t ? `Modèle « ${t.name} » sélectionné` : "Modèle effacé");
      return;
    }
    if (e.target.closest("#templateAdd")) {
      lumarisPrompt("Nom du modèle :").then((name) => {
        if (!name?.trim()) return;
        const kind = templateKind();
        apiTasks("template-save", { kind, name: name.trim(), payload: {} })
          .then(loadAll)
          .then(() => toast("Modèle ajouté"))
          .catch((err) => toast(err.message));
      });
    }
  });

  $("#templateEdit").addEventListener("click", async () => {
    const t = state.template;
    if (!t) return;
    const name = await lumarisPrompt("Nom du modèle :", t.name);
    if (!name?.trim() || name.trim() === t.name) return;
    try {
      await apiTasks("template-save", { kind: t.kind, name: name.trim(), payload: t.payload || {}, template_id: t.template_id });
      await loadAll();
      toast("Modèle renommé");
    } catch (e) { toast(e.message); }
  });

  $("#templateDel").addEventListener("click", async () => {
    const t = state.template;
    if (!t) return;
    if (!(await lumarisConfirm(`Supprimer le modèle « ${t.name} » ? Les tâches et événements créés à partir de celui-ci seront déplacés à la corbeille.`))) return;
    try {
      await apiTasks("template-delete", { template_id: t.template_id });
      state.template = null;
      toast("Modèle supprimé — les éléments liés sont passés à la corbeille");
      await loadAll();
    } catch (e) { toast(e.message); }
  });

  // Navbar refresh → renew session + reload workspace data
  window.addEventListener("site-navbar:refresh", (event) => {
    const done = (async () => {
      const ok = await refreshSession();
      if (!ok) { showAuthOverlay(); return; }
      await loadAll();
    })();
    event.detail?.waitUntil?.(done);
  });

  $("#dayFilterBtn")?.addEventListener("click", () => {
    selectDate({
      anchor: $("#dayFilterBtn"),
      value: state.dayFilter,
      onPick: (v) => {
        state.dayFilter = v || "";
        renderAll();
      },
    });
  });

  // Active attribute filter (set by clicking a task chip) — click to clear.
  $("#attrFilterBtn")?.addEventListener("click", () => {
    state.attrFilter = null;
    renderAll();
    updateAttrFilterBtn();
  });

  // Group / sort controls — apply to every task view (all, recurring,
  // events, afterclass, trash) and persist across sessions.
  const groupSel = $("#groupSelect");
  const sortSel = $("#sortSelect");
  if (groupSel) {
    const options = availableTaskGroupOptions();
    if (!options.some(([key]) => key === state.groupBy)) state.groupBy = "none";
    groupSel.innerHTML = options.map(([v, l]) => `<option value="${v}" ${v === state.groupBy ? "selected" : ""}>${l}</option>`).join("");
    groupSel.onchange = () => { state.groupBy = groupSel.value; persistGroupSort(); renderContent(); };
  }
  if (sortSel) {
    const options = availableTaskSortOptions();
    if (!options.some(([key]) => key === state.sortBy)) state.sortBy = "title";
    sortSel.innerHTML = options.map(([v, l]) => `<option value="${v}" ${v === state.sortBy ? "selected" : ""}>${l}</option>`).join("");
    sortSel.onchange = () => {
      state.sortBy = sortSel.value;
      state.sortDir = SORT_DEFAULT_DIR[sortSel.value] ?? 1;
      persistGroupSort();
      const dirBtn = $("#sortDirBtn");
      if (dirBtn) dirBtn.innerHTML = uiIcon("arrow-up-down", 14);
      dirBtn?.classList.toggle("is-active", state.sortDir === -1);
      renderContent();
    };
  }
  const durSel = $("#durFilter");
  if (durSel) {
    durSel.value = state.durFilter || "";
    durSel.onchange = () => { state.durFilter = durSel.value; renderContent(); };
  }
  const dirBtn = $("#sortDirBtn");
  if (dirBtn) {
    dirBtn.classList.toggle("is-active", state.sortDir === -1);
    dirBtn.onclick = () => {
      state.sortDir *= -1;
      persistGroupSort();
      dirBtn.classList.toggle("is-active", state.sortDir === -1);
      renderContent();
    };
  }

  let searchTimer;
  $("#searchInput").addEventListener("input", (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { state.q = e.target.value.trim(); renderContent(); renderStats(); }, 150);
  });

  $("#newBtn").addEventListener("click", () => {
    if (state.view === "subjects") return openEntityModal("subject", null, null, { template: state.template });
    if (state.view === "subject") return openEntityModal("chapter", null, state.currentSubject ? { subject_id: state.currentSubject.subject_id } : null, { template: state.template });
    if (state.view === "chapter") {
      const ch = state.chapters.find((c) => String(c.lesson_id) === String(state.currentChapter));
      return openEntityModal("task", null, ch ? { chapter_id: String(ch.lesson_id), subject_id: ch.subject_id } : null, { template: state.template });
    }
    if (["all", "recurring", "events", "afterclass"].includes(state.view)) {
      return openCreateChooser({
        onPick: (key) => {
          if (key === "task" || key === "event") {
            const preset = {
              all: { task: "tasks", event: "events" },
              recurring: { task: "repeat_tasks", event: "repeat_events" },
              events: { task: "events", event: "events" },
              afterclass: { task: "tasks", event: "events" },
            }[state.view]?.[key];
            openEntityModal("task", null, null, { template: state.template, presetTable: preset });
          } else if (key === "chapter") {
            openEntityModal("chapter", null, null, { template: state.template });
          } else if (key === "evaluation") {
            openEvaluationModal();
          }
        },
      });
    }
  });

  $("#suggestBtn")?.addEventListener("click", () => {
    if (["all", "recurring", "events", "afterclass"].includes(state.view)) openHomeworkSuggestions();
  });

  $("#dClose").addEventListener("click", closeDetail);
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const root = $("#modalRoot");
    if (!root.hidden) { root.hidden = true; root.innerHTML = ""; }
    else if ($("#detailPanel").classList.contains("is-fullscreen")) setTaskFullscreen(false);
    else closeDetail();
  });

  $("#dEdit").addEventListener("click", () => {
    const sel = state.selected;
    if (!sel) return;
    if (sel.kind === "task") openEntityModal("task", sel.row.task_id, sel.row, { table: sel.table });
    else if (sel.kind === "chapter") openEntityModal("chapter", sel.row.lesson_id, sel.row);
  });

  $("#dExpand").addEventListener("click", () => {
    const sel = state.selected;
    if (!sel || sel.kind !== "task") return;
    setTaskFullscreen(!$("#detailPanel").classList.contains("is-fullscreen"));
  });

  $("#dToggleDone").addEventListener("click", async () => {
    const sel = state.selected;
    if (!sel || sel.kind !== "task") return;
    try {
      const payload = { table: sel.table, task_id: sel.row.task_id, today: dayKeyOf(new Date()) };
      // Repeat rows: let the backend resolve the nearest pending occurrence —
      // the stored next_date can be one UTC day stale relative to local time.
      await toggleTaskAndSyncEd(payload);
      await loadAll();
    }
    catch (e) { toast(e.message); }
  });

  $("#dDelete").addEventListener("click", async () => {
    const sel = state.selected;
    if (!sel) return;
    try {
      if (sel.kind === "chapter") {
        const confirmed = await confirmDeleteChapter(sel.row);
        if (confirmed === false || confirmed === null) return;
        await apiSubjects("delete-chapter", { lesson_id: sel.row.lesson_id });
        toast("Chapitre déplacé à la corbeille");
      } else {
        const isTrash = sel.table.startsWith("trash_");
        if (isTrash) await apiTasks("purge", { table: sel.table, task_id: sel.row.task_id });
        else await apiTasks("delete", { table: sel.table, task_id: sel.row.task_id });
        toast(isTrash ? "Supprimé définitivement" : "Déplacé à la corbeille");
      }
      closeDetail();
      await loadAll();
    } catch (e) { toast(e.message); }
  });
}

function showEmpty(title, sub) {
  $("#taskGroups").innerHTML = "";
  $("#subjectGrid").hidden = true;
  const el = $("#emptyState");
  el.hidden = false;
  $("#emptyTitle").textContent = title;
  $("#emptySub").textContent = sub;
}

let toastTimer;
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.hidden = false;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.classList.remove("show"); setTimeout(() => { el.hidden = true; }, 250); }, 2400);
}

// Small chip naming the AI provider(s) that answered the last call — same
// visual language as the chapter chips (cours , flashcards…).
let aiProvTimer;
function aiProviderNotice(providers) {
  const names = [...new Set((providers || []).filter(Boolean))];
  if (!names.length) return;
  let el = $("#aiProviderNote");
  if (!el) {
    el = document.createElement("div");
    el.id = "aiProviderNote";
    el.className = "ws-ai-prov";
    document.body.appendChild(el);
  }
  el.innerHTML = `${uiIcon("sparkles", 12)} IA · ${esc(names.join(" + "))}`;
  el.hidden = false;
  clearTimeout(aiProvTimer);
  aiProvTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

// Warm every ED-backed cache once the main data is in — strictly ordered:
// planning (emploi du temps) → devoirs (tasks côté ED) → notes. Each step is
// best-effort so a slow/blocked ED never delays or breaks the workspace.
// Timetable + notes (ED) chargent en parallèle ; la barre de stats est
// repeinte si l'utilisateur est déjà sur la vue concernée.
async function prefetchWorkspace() {
  await Promise.allSettled([prefetchTimetable(), prefetchNotes()]);
  if (state.view === "timetable" || state.view === "notes") renderStats();
  try { await prefetchHomeworks(); } catch { /* best-effort */ }
}

function init() {
  const now = new Date();
  $("#todayLabel").textContent = now.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
  initDatePicker();
  bindAiCopyControls(document.body);
  initAiMath();
  bindUI();
  bindFieldInteractions();
  loadTaskFieldPreferences().then((fields) => {
    const groupField = GROUP_FIELD_BY_KEY[state.groupBy];
    let repaired = false;
    if (groupField && fields[groupField] === false) { state.groupBy = "none"; repaired = true; }
    if ((state.sortBy === "priority" && fields.priority_id === false) || (state.sortBy === "date" && fields.remind_date === false)) { state.sortBy = "title"; repaired = true; }
    if (repaired) persistGroupSort();
    const groupSel = $("#groupSelect");
    const sortSel = $("#sortSelect");
    if (groupSel) groupSel.innerHTML = availableTaskGroupOptions().map(([v, l]) => `<option value="${v}" ${v === state.groupBy ? "selected" : ""}>${l}</option>`).join("");
    if (sortSel) sortSel.innerHTML = availableTaskSortOptions().map(([v, l]) => `<option value="${v}" ${v === state.sortBy ? "selected" : ""}>${l}</option>`).join("");
    loadAll().finally(prefetchWorkspace);
  });
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
