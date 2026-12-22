import { authedFetch } from "/lib/auth.js";
import "/lib/nav-indicator.js";

const STORAGE_KEY = "dashboard_settings:" + (window.__ACCOUNT_BASE_PATH__ || "local");
const DEFAULT_SETTINGS = {
  themeMode: "dark",
  backgroundType: "gradient",
  gradientStyle: "linear",
  gradientOrientation: "135deg",
  color1: "#090D1F",
  color2: "#192343",
  color3: "#2C2052",
  solidColor: "#08100f",
  fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
  fontWeight: "500",
  fontSize: 16,
};

export const FONT_PRESETS = {
  system: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  inter: "Inter, ui-sans-serif, system-ui, sans-serif",
  ibm: "'IBM Plex Sans', ui-sans-serif, system-ui, sans-serif",
  poppins: "'Poppins', ui-sans-serif, system-ui, sans-serif",
  jetbrains: "'JetBrains Mono', ui-monospace, monospace",
  lora: "'Lora', Georgia, serif",
};

const ORIENTATIONS = [
  "0deg",
  "45deg",
  "90deg",
  "135deg",
  "180deg",
  "225deg",
  "270deg",
  "315deg",
];

const GRADIENT_STYLES = ["linear", "radial"];
const BACKGROUND_TYPES = ["gradient", "solid"];
const THEME_MODES = ["dark", "light"];

// Clés frontend (camelCase) ↔ clés backend (snake_case, table customization).
const BACKEND_KEY = {
  themeMode: "theme_mode",
  backgroundType: "background_type",
  gradientStyle: "gradient_style",
  gradientOrientation: "gradient_orientation",
  color1: "color1",
  color2: "color2",
  color3: "color3",
  solidColor: "solid_color",
  fontFamily: "font_family",
  fontWeight: "font_weight",
  fontSize: "font_size",
};
const FRONTEND_KEY = Object.fromEntries(Object.entries(BACKEND_KEY).map(([a, b]) => [b, a]));

function normalizeSettings(settings = {}) {
  const cleaned = {
    themeMode: THEME_MODES.includes(settings.themeMode) ? settings.themeMode : DEFAULT_SETTINGS.themeMode,
    backgroundType: BACKGROUND_TYPES.includes(settings.backgroundType) ? settings.backgroundType : DEFAULT_SETTINGS.backgroundType,
    gradientStyle: GRADIENT_STYLES.includes(settings.gradientStyle) ? settings.gradientStyle : DEFAULT_SETTINGS.gradientStyle,
    gradientOrientation: ORIENTATIONS.includes(settings.gradientOrientation)
      ? settings.gradientOrientation
      : DEFAULT_SETTINGS.gradientOrientation,
    color1: typeof settings.color1 === "string" ? settings.color1 : DEFAULT_SETTINGS.color1,
    color2: typeof settings.color2 === "string" ? settings.color2 : DEFAULT_SETTINGS.color2,
    color3: typeof settings.color3 === "string" ? settings.color3 : DEFAULT_SETTINGS.color3,
    solidColor: typeof settings.solidColor === "string" ? settings.solidColor : DEFAULT_SETTINGS.solidColor,
    fontFamily: typeof settings.fontFamily === "string" ? settings.fontFamily : DEFAULT_SETTINGS.fontFamily,
    fontWeight: ["400", "500", "600", "700", "800"].includes(settings.fontWeight)
      ? settings.fontWeight
      : DEFAULT_SETTINGS.fontWeight,
    fontSize:
      typeof settings.fontSize === "number" && settings.fontSize >= 14 && settings.fontSize <= 28
        ? settings.fontSize
        : DEFAULT_SETTINGS.fontSize,
  };
  return cleaned;
}

export function loadSettings() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return normalizeSettings(JSON.parse(raw));
  } catch (error) {
    console.warn("Failed to parse saved settings:", error);
    return DEFAULT_SETTINGS;
  }
}

export function defaultSettings() {
  return normalizeSettings(DEFAULT_SETTINGS);
}

export function saveSettings(settings) {
  const normalized = normalizeSettings(settings);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  } catch (error) {
    console.warn("Unable to save settings locally:", error);
  }
  applyThemeSettings(normalized);
  return normalized;
}

export function applyThemeSettings(settings) {
  const normalized = normalizeSettings(settings);
  const body = document.body;
  const root = document.documentElement;

  const background =
    normalized.backgroundType === "solid"
      ? normalized.solidColor
      : normalized.gradientStyle === "radial"
      ? `radial-gradient(circle at center, ${normalized.color1} 0%, ${normalized.color2} 50%, ${normalized.color3} 100%)`
      : `linear-gradient(${normalized.gradientOrientation}, ${normalized.color1} 0%, ${normalized.color2} 50%, ${normalized.color3} 100%)`;

  // Fond TOTAL ET GLOBAL : peint sur <html> (le canvas), qui propage à tout
  // le viewport + overscroll. body reste transparent pour ne jamais dessiner
  // de « rectangle » qui laisserait des vides aux bords quand le layout déborde.
  root.style.background = background;
  root.style.backgroundAttachment = "fixed";
  root.style.backgroundRepeat = "no-repeat";
  root.style.backgroundSize = "cover";
  root.style.setProperty("--theme-background", background);
  root.style.setProperty("--theme-font-family", normalized.fontFamily);
  root.style.setProperty("--theme-font-weight", normalized.fontWeight);
  root.style.setProperty("--theme-font-size", `${normalized.fontSize}px`);
  root.style.setProperty("--theme-accent", normalized.color1);
  root.style.setProperty("--theme-accent-strong", normalized.color2);

  body.style.background = "transparent";
  body.style.color = "var(--text, #f2f0eb)";
  body.style.fontFamily = normalized.fontFamily;
  body.style.fontWeight = normalized.fontWeight;
  body.style.fontSize = `${normalized.fontSize}px`;
  body.style.backgroundAttachment = "fixed";
  body.style.backgroundRepeat = "no-repeat";
  body.style.backgroundSize = "cover";
}

// Convertit {clé_backend: {value,…} | valeur} → objet settings frontend
// normalisé (camelCase). Utilisé par fetchRemoteSettings et le revert.
export function backendSettingsToFrontend(data) {
  if (!data || typeof data !== "object") return null;
  const converted = {};
  for (const [key, entry] of Object.entries(data)) {
    const fk = FRONTEND_KEY[key];
    if (!fk) continue;
    const v = entry && typeof entry === "object" ? entry.value : entry;
    if (v === undefined || v === null) continue;
    converted[fk] = fk === "fontSize" ? Number(v) : String(v);
  }
  return normalizeSettings(converted);
}

export async function fetchRemoteSettings() {
  try {
    const response = await authedFetch("/api/settings/customization", {
      method: "GET",
    });
    if (!response.ok) {
      console.warn("Settings fetch failed:", response.status);
      return null;
    }
    const payload = await response.json();
    const data = payload?.resp?.settings ?? payload?.settings ?? null;
    return backendSettingsToFrontend(data);
  } catch (error) {
    console.warn("Unable to fetch remote settings:", error);
    return null;
  }
}

async function postSettingsMap(converted) {
  const response = await authedFetch("/api/settings/customization", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ settings: converted }),
  });
  if (!response.ok) {
    console.warn("Settings save failed:", response.status);
    return null;
  }
  const payload = await response.json();
  return payload?.resp?.settings ?? payload?.settings ?? null;
}

export async function saveRemoteSettings(settings) {
  try {
    const normalized = normalizeSettings(settings);

    // Map plate {clé_backend: valeur} — l'API accepte aussi les anciens noms.
    const converted = {};
    for (const [fk, bk] of Object.entries(BACKEND_KEY)) {
      const v = normalized[fk];
      if (v === undefined || v === null) continue;
      converted[bk] = fk === "fontSize" ? String(v) : v;
    }
    return await postSettingsMap(converted);
  } catch (error) {
    console.warn("Unable to save remote settings:", error);
    return null;
  }
}

// POST direct d'une map déjà en clés backend (ex. older_choice pour
// « Revenir en arrière »).
export async function saveRawRemoteSettings(backendMap) {
  try {
    if (!backendMap || typeof backendMap !== "object") return null;
    const converted = {};
    for (const [k, v] of Object.entries(backendMap)) {
      if (v === undefined || v === null) continue;
      converted[k] = typeof v === "string" ? v : String(v);
    }
    return await postSettingsMap(converted);
  } catch (error) {
    console.warn("Unable to save raw remote settings:", error);
    return null;
  }
}

// Défauts d'usine pour les réinitialisations : themeMode choisit la colonne
// backend à lire (default_light / default_dark) — il ne repeint plus rien.
export async function fetchDefaultSettings(themeMode) {
  const fallback = defaultSettings();
  try {
    const meta = await fetchRemoteSettingMeta();
    if (!meta || typeof meta !== "object") return fallback;
    const column = themeMode === "light" ? "default_light" : "default_dark";
    const next = { ...fallback };
    for (const [fk, bk] of Object.entries(BACKEND_KEY)) {
      const entry = meta[bk];
      const v = entry && typeof entry === "object" ? entry[column] : null;
      if (v === undefined || v === null || v === "") continue;
      next[FRONTEND_KEY[bk]] = fk === "fontSize" ? Number(v) : String(v);
    }
    return normalizeSettings(next);
  } catch {
    return fallback;
  }
}

// Récupère aussi les older_choice pour le bouton « revenir en arrière ».
export async function fetchRemoteSettingMeta() {
  try {
    const response = await authedFetch("/api/settings/customization", { method: "GET" });
    if (!response.ok) return null;
    const payload = await response.json();
    return payload?.resp?.settings ?? payload?.settings ?? null;
  } catch {
    return null;
  }
}

const parentView = location.pathname.includes("/pages/parents");
const stored = parentView ? DEFAULT_SETTINGS : loadSettings();
applyThemeSettings(stored);

(async () => {
  if (parentView) return;
  const remote = await fetchRemoteSettings();
  if (remote) {
    saveSettings(remote);
  }
})();
