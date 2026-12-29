import { authedFetch } from "/lib/auth.js";

export const DISPLAY_SETTING = "app.settings.display";
export const DEFAULT_DISPLAY_PREFERENCES = Object.freeze({
  density: "comfortable",
  reduceMotion: false,
  notesLayout: "list",
  notesSort: "gradeDate",
  homeworkGrouping: "day",
});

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
