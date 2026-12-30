import { authedFetch } from "/lib/auth.js";

export const DISPLAY_SETTING = "app.settings.display";
export const DEFAULT_DISPLAY_PREFERENCES = Object.freeze({
  density: "comfortable",
  reduceMotion: false,
  notesLayout: "list",
  notesSort: "gradeDate",
  homeworkGrouping: "day",
});

export const TASK_FIELDS_SETTING = "tasks.field_visibility";
export const TASK_FIELD_OPTIONS = Object.freeze([
  ["priority_id", "Priorité"], ["attention_level_id", "Attention"],
  ["subject_id", "Matière"], ["chapter_id", "Chapitre"],
  ["methods_id", "Méthode"], ["learn_method", "Méthode d’apprentissage"],
  ["flags_id", "Drapeau"], ["labels_id", "Étiquette"], ["type_id", "Type"],
  ["path", "Dossier"], ["text_body", "Détails"], ["comments", "Commentaires"],
  ["linked_action", "Action liée"], ["remind_date", "Échéance"],
  ["reminder", "Rappel"], ["push_tasks", "Notifications"], ["duration", "Durée estimée"],
  ["steps", "Étapes"], ["urls", "Liens"], ["attachements_id", "Pièces jointes"],
  ["is_homework", "Marqueur devoir"], ["after_class", "Après le cours"],
  ["allow_luma_to_do_it", "Action réalisable par Luma"],
  ["scope", "Domaine"], ["daypart", "Moment de la journée"], ["chapter_part_id", "Partie du chapitre"],
  ["ai_comments", "Commentaire IA"], ["homeworks_id", "Devoir ÉcoleDirecte"], ["ed_blocks", "Interactions ÉcoleDirecte"],
  ["frequency", "Récurrence"], ["periods", "Périodes incluses"], ["excludes_periods", "Périodes exclues"],
]);
export const DEFAULT_TASK_FIELD_VISIBILITY = Object.freeze(
  Object.fromEntries(TASK_FIELD_OPTIONS.map(([key]) => [key, true])),
);

const taskFieldsCacheKey = () => `lumaris-task-fields:${window.__ACCOUNT_BASE_PATH__ || "account"}`;
let taskFieldVisibility = { ...DEFAULT_TASK_FIELD_VISIBILITY };
let taskFieldPreferencesPromise = null;

function normalizedTaskFieldVisibility(value = {}) {
  return Object.fromEntries(TASK_FIELD_OPTIONS.map(([key]) => [key, value?.[key] !== false]));
}

export function isTaskFieldVisible(key) {
  return taskFieldVisibility[key] !== false;
}

export function currentTaskFieldVisibility() {
  return { ...taskFieldVisibility };
}

export function loadTaskFieldPreferences() {
  if (taskFieldPreferencesPromise) return taskFieldPreferencesPromise;
  taskFieldPreferencesPromise = (async () => {
    try {
      taskFieldVisibility = normalizedTaskFieldVisibility(JSON.parse(localStorage.getItem(taskFieldsCacheKey()) || "{}"));
    } catch { taskFieldVisibility = { ...DEFAULT_TASK_FIELD_VISIBILITY }; }
    window.dispatchEvent(new CustomEvent("lumaris:task-field-visibility", { detail: taskFieldVisibility }));
    try {
      const response = await authedFetch("/api/settings/workspace", { method: "GET" });
      const payload = await response.json().catch(() => ({}));
      const data = payload?.resp ?? payload;
      if (!response.ok || data?.error) throw new Error(data?.error || `HTTP ${response.status}`);
      const value = data?.prefs?.[TASK_FIELDS_SETTING]?.value;
      if (value && typeof value === "object" && !Array.isArray(value)) taskFieldVisibility = normalizedTaskFieldVisibility(value);
      try { localStorage.setItem(taskFieldsCacheKey(), JSON.stringify(taskFieldVisibility)); } catch { /* private browsing */ }
    } catch { /* Last known values remain usable offline. */ }
    window.dispatchEvent(new CustomEvent("lumaris:task-field-visibility", { detail: taskFieldVisibility }));
    return currentTaskFieldVisibility();
  })();
  return taskFieldPreferencesPromise;
}

export async function saveTaskFieldPreferences(value) {
  taskFieldVisibility = normalizedTaskFieldVisibility(value);
  try { localStorage.setItem(taskFieldsCacheKey(), JSON.stringify(taskFieldVisibility)); } catch { /* remote save still works */ }
  window.dispatchEvent(new CustomEvent("lumaris:task-field-visibility", { detail: taskFieldVisibility }));
  const response = await authedFetch("/api/settings/workspace", {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ setting: TASK_FIELDS_SETTING, value: taskFieldVisibility }),
  });
  const payload = await response.json().catch(() => ({}));
  const data = payload?.resp ?? payload;
  if (!response.ok || data?.error || !data?.saved?.includes(TASK_FIELDS_SETTING)) {
    throw new Error(data?.error || "Préférence non confirmée.");
  }
  return currentTaskFieldVisibility();
}

const cacheKey = () => `lumaris-display:${window.__ACCOUNT_BASE_PATH__ || "account"}`;
let displayPreferencesPromise = null;

function normalized(value = {}) {
  return {
    density: value.density === "compact" ? "compact" : "comfortable",
    reduceMotion: value.reduceMotion === true,
    notesLayout: value.notesLayout === "subject" ? "subject" : "list",
    notesSort: value.notesSort === "addedAt" ? "addedAt" : "gradeDate",
    homeworkGrouping: ["subject", "type"].includes(value.homeworkGrouping) ? value.homeworkGrouping : "day",
  };
}

export function applyDisplayPreferences(value) {
  const prefs = normalized(value);
  document.documentElement.dataset.lumarisDensity = prefs.density;
  document.documentElement.dataset.lumarisReduceMotion = String(prefs.reduceMotion);
  try { localStorage.setItem(cacheKey(), JSON.stringify(prefs)); } catch { /* private browsing */ }
  window.dispatchEvent(new CustomEvent("lumaris:display-preferences", { detail: prefs }));
  return prefs;
}

export function readCachedDisplayPreferences() {
  try { return normalized(JSON.parse(localStorage.getItem(cacheKey()) || "{}")); }
  catch { return normalized(); }
}

export function loadDisplayPreferences() {
  if (displayPreferencesPromise) return displayPreferencesPromise;
  displayPreferencesPromise = (async () => {
    applyDisplayPreferences(readCachedDisplayPreferences());
    try {
      const response = await authedFetch("/api/settings/workspace", { method: "GET" });
      const payload = await response.json().catch(() => ({}));
      const data = payload?.resp ?? payload;
      if (!response.ok || data?.error) throw new Error(data?.error || `HTTP ${response.status}`);
      const value = data?.prefs?.[DISPLAY_SETTING]?.value;
      if (value && typeof value === "object" && !Array.isArray(value)) return applyDisplayPreferences(value);
    } catch { /* Keep the last known local choices while offline. */ }
    return readCachedDisplayPreferences();
  })();
  return displayPreferencesPromise;
}

export async function saveDisplayPreferences(value) {
  const prefs = applyDisplayPreferences(value);
  const response = await authedFetch("/api/settings/workspace", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ setting: DISPLAY_SETTING, value: prefs }),
  });
  const payload = await response.json().catch(() => ({}));
  const data = payload?.resp ?? payload;
  if (!response.ok || data?.error || !data?.saved?.includes(DISPLAY_SETTING)) {
    throw new Error(data?.error || "Préférence non confirmée.");
  }
  return prefs;
}
