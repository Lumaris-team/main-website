import { authedFetch } from "/lib/auth.js";
import { logWarn, errMsg } from "/lib/log.js";
import "/lib/nav-indicator.js";

const STORAGE_KEY = "dashboard_settings:" + (window.__ACCOUNT_BASE_PATH__ || "local");
const DEFAULT_SETTINGS = {
  themeMode: "dark",
  backgroundType: "gradient",
  gradientStyle: "diffuse",
  gradientOrientation: "135deg",
  color1: "#04070F",
  color2: "#0B2540",
  color3: "#1B4E8C",
  solidColor: "#04070F",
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

// Presets d'interface uniquement : ils remplissent les réglages existants.
// Aucun identifiant de preset n'est envoyé ni enregistré en D1.
export const APPEARANCE_PRESETS = [
  {
    id: "lumaris",
    name: "Lumaris",
    description: "Bleu nuit et cyan signature",
    settings: { themeMode: "dark", backgroundType: "gradient", gradientStyle: "diffuse", gradientOrientation: "135deg", color1: "#04070F", color2: "#0B2540", color3: "#1B4E8C", solidColor: "#050912", fontFamily: FONT_PRESETS.inter, fontWeight: "500", fontSize: 16 },
  },
  {
    id: "nuit-polaire",
    name: "Nuit polaire",
    description: "Bleu profond et lumière froide",
    settings: { themeMode: "dark", backgroundType: "gradient", gradientStyle: "radial", gradientOrientation: "135deg", color1: "#070B18", color2: "#171D3C", color3: "#263C70", solidColor: "#080D1C", fontFamily: FONT_PRESETS.inter, fontWeight: "500", fontSize: 16 },
  },
  {
    id: "lagon",
    name: "Lagon",
    description: "Dégradé minéral aux reflets marins",
    settings: { themeMode: "dark", backgroundType: "gradient", gradientStyle: "linear", gradientOrientation: "135deg", color1: "#071313", color2: "#0D2C32", color3: "#14505A", solidColor: "#081B1E", fontFamily: FONT_PRESETS.ibm, fontWeight: "600", fontSize: 16 },
  },
  {
    id: "velours",
    name: "Velours",
    description: "Prune feutré et typographie éditoriale",
    settings: { themeMode: "dark", backgroundType: "gradient", gradientStyle: "radial", gradientOrientation: "225deg", color1: "#120D18", color2: "#29182E", color3: "#4A2B48", solidColor: "#160F19", fontFamily: FONT_PRESETS.lora, fontWeight: "500", fontSize: 17 },
  },
  {
    id: "sable",
    name: "Sable",
    description: "Fond uni chaud, doux et lisible",
    settings: { themeMode: "dark", backgroundType: "solid", gradientStyle: "linear", gradientOrientation: "180deg", color1: "#17100D", color2: "#302319", color3: "#533A28", solidColor: "#17100D", fontFamily: FONT_PRESETS.poppins, fontWeight: "600", fontSize: 16 },
  },
  {
    id: "atelier",
    name: "Atelier",
    description: "Graphite précis, compact et technique",
    settings: { themeMode: "dark", backgroundType: "gradient", gradientStyle: "linear", gradientOrientation: "315deg", color1: "#0B0E12", color2: "#1B242D", color3: "#303D4A", solidColor: "#101418", fontFamily: FONT_PRESETS.jetbrains, fontWeight: "400", fontSize: 15.5 },
  },
];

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

const GRADIENT_STYLES = ["linear", "radial", "diffuse"];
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
    logWarn("settings.local.parse_failed", { error: errMsg(error) });
    return DEFAULT_SETTINGS;
  }
}

export function defaultSettings() {
  return normalizeSettings(DEFAULT_SETTINGS);
}

function rgba(hex, alpha) {
  const match = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(String(hex));
  if (!match) return `rgba(27, 78, 140, ${alpha})`;
  return `rgba(${parseInt(match[1], 16)}, ${parseInt(match[2], 16)}, ${parseInt(match[3], 16)}, ${alpha})`;
}

export function gradientBackground(settings = {}) {
  const { gradientStyle, gradientOrientation, color1, color2, color3 } = settings;
  if (gradientStyle === "diffuse") {
    return [
      `radial-gradient(ellipse 64% 48% at 13% 14%, ${rgba(color2, 0.34)} 0%, ${rgba(color2, 0.14)} 43%, transparent 78%)`,
      `radial-gradient(ellipse 52% 62% at 86% 22%, ${rgba(color3, 0.32)} 0%, ${rgba(color3, 0.13)} 42%, transparent 80%)`,
      `radial-gradient(ellipse 60% 44% at 58% 94%, ${rgba(color2, 0.22)} 0%, ${rgba(color2, 0.10)} 46%, transparent 78%)`,
      `radial-gradient(ellipse 44% 54% at 7% 78%, ${rgba(color3, 0.18)} 0%, ${rgba(color3, 0.08)} 44%, transparent 80%)`,
      color1,
    ].join(", ");
  }
  if (gradientStyle === "radial") {
    return `radial-gradient(circle at center, ${color1} 0%, ${color2} 50%, ${color3} 100%)`;
  }
  return `linear-gradient(${gradientOrientation}, ${color1} 0%, ${color2} 50%, ${color3} 100%)`;
}

export function saveSettings(settings) {
  const normalized = normalizeSettings(settings);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  } catch (error) {
    logWarn("settings.local.save_failed", { error: errMsg(error) });
  }
  applyThemeSettings(normalized);
  return normalized;
}

export function applyThemeSettings(settings) {
  const normalized = normalizeSettings(settings);
  const body = document.body;
  const root = document.documentElement;

  const background = normalized.backgroundType === "solid"
    ? normalized.solidColor
    : gradientBackground(normalized);

  // The root paints the canvas during overscroll. The viewport layer in
  // navigation.css keeps the gradient independent of the document length.
  root.style.background = normalized.backgroundType === "solid" ? normalized.solidColor : normalized.color1;
  root.classList.add("lumaris-themed");
  root.style.setProperty("--theme-background", background);
  root.style.setProperty("--theme-font-family", normalized.fontFamily);
  root.style.setProperty("--theme-font-weight", normalized.fontWeight);
  root.style.setProperty("--theme-font-size", `${normalized.fontSize}px`);
  root.style.setProperty("--theme-accent", normalized.color1);
  root.style.setProperty("--theme-accent-strong", normalized.color3);

  body.style.background = "transparent";
  body.style.color = "var(--text, #f2f0eb)";
  body.style.fontFamily = normalized.fontFamily;
  body.style.fontWeight = normalized.fontWeight;
  body.style.fontSize = `${normalized.fontSize}px`;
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
      logWarn("settings.remote.fetch_failed", { status: response.status });
      return null;
    }
    const payload = await response.json();
    const data = payload?.resp?.settings ?? payload?.settings ?? null;
    return backendSettingsToFrontend(data);
  } catch (error) {
    logWarn("settings.remote.fetch_failed", { error: errMsg(error) });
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
    logWarn("settings.remote.save_failed", { status: response.status });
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
    logWarn("settings.remote.save_failed", { error: errMsg(error) });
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
    logWarn("settings.remote.save_failed", { error: errMsg(error) });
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
