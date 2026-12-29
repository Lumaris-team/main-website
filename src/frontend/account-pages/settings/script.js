import { loadSettings, saveSettings, applyThemeSettings, saveRemoteSettings, saveRawRemoteSettings, fetchRemoteSettings, fetchRemoteSettingMeta, fetchDefaultSettings, backendSettingsToFrontend, APPEARANCE_PRESETS } from "/lib/settings.js";
import { loadIcons } from "/lib/icons.js";
import { authedFetch, refreshSession, getSessionInfo, logout } from "/lib/auth.js";
import { initColorPickers } from "./color-picker.js";
import { icon as uiIcon } from "/lib/ui-icons.js";
import { initTranslationSettings } from "./translation-settings.js";
import { initNavbarPreferences } from "./navbar-preferences.js";
import { DEFAULT_DISPLAY_PREFERENCES, loadDisplayPreferences, saveDisplayPreferences } from "./display-preferences.js";
import { logWarn, errMsg } from "/lib/log.js";

const $ = (sel) => document.querySelector(sel);

// ================= Theme / Appearance =================
const fields = {
  themeMode: $("#themeMode"),
  themeDarkBtn: $("#themeDark"),
  themeLightBtn: $("#themeLight"),
  saveButton: $("#saveSettingsBtn"),
  revertButton: $("#revertSettings"),
  saveStatus: $("#settingsSaveStatus"),
  backgroundType: $("#backgroundType"),
  gradientStyle: $("#gradientStyle"),
  gradientOrientation: $("#gradientOrientation"),
  gradientLinearBtn: $("#gradientLinear"),
  gradientRadialBtn: $("#gradientRadial"),
  color1: $("#color1"),
  color2: $("#color2"),
  color3: $("#color3"),
  solidColor: $("#solidColor"),
  orientationButtons: [...document.querySelectorAll(".orientation-btn")],
  bgGradientBtn: $("#bgGradient"),
  bgSolidBtn: $("#bgSolid"),
  settingsPreview: $("#settingsPreview"),
  appearancePresets: $("#appearancePresets"),
  fontFamily: $("#fontFamily"),
  fontWeight: $("#fontWeight"),
  fontSize: $("#fontSize"),
  fontSizeRange: $("#fontSizeRange"),
  resetButton: $("#resetSettings"),
};

function getCurrentSettings() {
  const typedFontSize = Number(fields.fontSize.value);
  const rangeFontSize = Number(fields.fontSizeRange?.value || 16);
  return {
    themeMode: fields.themeMode?.value || "dark",
    backgroundType: fields.backgroundType.value,
    gradientStyle: fields.gradientStyle.value,
    gradientOrientation: fields.gradientOrientation.value,
    color1: fields.color1.value,
    color2: fields.color2.value,
    color3: fields.color3.value,
    solidColor: fields.solidColor.value,
    fontFamily: fields.fontFamily.value,
    fontWeight: fields.fontWeight.value,
    fontSize: Number.isFinite(typedFontSize) && typedFontSize >= 14 && typedFontSize <= 28 ? typedFontSize : rangeFontSize,
  };
}

function setRow(key, hidden) {
  const row = document.querySelector(`.set-row[data-setting="${key}"]`);
  if (row) row.classList.toggle("is-hidden", hidden);
}

function syncSolidFieldVisibility() {
  const showSolid = fields.backgroundType.value === "solid";
  setRow("gradientStyle", showSolid);
  setRow("orientation", showSolid);
  setRow("colors", showSolid);
  setRow("solid", !showSolid);
  syncGradientStyleVisibility();
}

function syncGradientStyleVisibility() {
  if (!fields.gradientStyle || !fields.gradientOrientation) return;
  const isRadial = fields.gradientStyle.value === "radial";
  const hiddenBySolid = fields.backgroundType && fields.backgroundType.value === "solid";
  setRow("orientation", isRadial || hiddenBySolid);
}

function renderPreview(settings) {
  const card = fields.settingsPreview?.querySelector(".preview-card");
  if (!card) return;
  card.style.background =
    settings.backgroundType === "solid"
      ? settings.solidColor
      : settings.gradientStyle === "radial"
      ? `radial-gradient(circle at center, ${settings.color1} 0%, ${settings.color3} 50%, ${settings.color2} 100%)`
      : `linear-gradient(${settings.gradientOrientation}, ${settings.color1} 0%, ${settings.color3} 50%, ${settings.color2} 100%)`;
  card.style.color = settings.backgroundType === "solid" ? "#f7fbff" : "#ffffff";
  card.style.fontFamily = settings.fontFamily;
  card.style.fontWeight = settings.fontWeight;
  card.style.fontSize = `${settings.fontSize}px`;
  const heading = card.querySelector("h2");
  const paragraph = card.querySelector("p");
  if (heading) heading.style.fontSize = `${settings.fontSize * 1.55}px`;
  if (paragraph) paragraph.style.fontSize = `${settings.fontSize}px`;
}

function updateThemeButtons() {
  const val = fields.themeMode?.value || "dark";
  fields.themeDarkBtn?.classList.toggle("active", val === "dark");
  fields.themeLightBtn?.classList.toggle("active", val === "light");
  fields.themeDarkBtn?.setAttribute("aria-pressed", String(val === "dark"));
  fields.themeLightBtn?.setAttribute("aria-pressed", String(val === "light"));
}

function populateForm(settings) {
  if (fields.themeMode) fields.themeMode.value = settings.themeMode || "dark";
  updateThemeButtons();
  fields.backgroundType.value = settings.backgroundType;
  fields.gradientStyle.value = settings.gradientStyle;
  fields.gradientOrientation.value = settings.gradientOrientation;
  fields.color1.value = settings.color1;
  fields.color2.value = settings.color2;
  fields.color3.value = settings.color3;
  fields.solidColor.value = settings.solidColor;
  fields.fontFamily.value = settings.fontFamily;
  fields.fontWeight.value = settings.fontWeight;
  fields.fontSize.value = settings.fontSize;
  if (fields.fontSizeRange) fields.fontSizeRange.value = settings.fontSize;
  syncFontSelect();
  syncSolidFieldVisibility();
  renderPreview(settings);
  updateColorSwatches();
  updateBgToggleButtons();
  updateGradientToggleButtons();
  updateOrientationButtons();
  updateAppearancePresetButtons(settings);
}

// Brouillon : chaque changement est visible immédiatement (applyThemeSettings
// + aperçu) mais RIEN n'est persisté tant que « Sauvegarder » n'est pas
// cliqué. `savedSettings` = dernier état persisté (local + remote).
let savedSettings = loadSettings();
let undoChoices = null; // {clé_backend: ancienne_valeur} depuis older_choice

function setSaveStatus(text, isError = false) {
  if (!fields.saveStatus) return;
  fields.saveStatus.textContent = text;
  fields.saveStatus.style.color = isError ? "#fb7185" : "";
}

function refreshActionButtons() {
  if (fields.saveButton) fields.saveButton.disabled = false;
  if (fields.revertButton) fields.revertButton.disabled = !undoChoices;
}

function markDirty() {
  if (fields.saveButton) fields.saveButton.disabled = false;
  setSaveStatus("");
}

function handleFieldChange() {
  const settings = getCurrentSettings();
  applyThemeSettings(settings);
  renderPreview(settings);
  updateAppearancePresetButtons(settings);
  markDirty();
}

function appearanceBackground(settings) {
  if (settings.backgroundType === "solid") return settings.solidColor;
  if (settings.gradientStyle === "radial") {
    return `radial-gradient(circle at 30% 25%, ${settings.color1}, ${settings.color3} 55%, ${settings.color2})`;
  }
  return `linear-gradient(${settings.gradientOrientation}, ${settings.color1}, ${settings.color3} 52%, ${settings.color2})`;
}

function settingsMatchPreset(settings, preset) {
  return Object.entries(preset.settings).every(([key, value]) => String(settings[key]) === String(value));
}

function updateAppearancePresetButtons(settings = getCurrentSettings()) {
  fields.appearancePresets?.querySelectorAll("[data-preset]").forEach((button) => {
    const preset = APPEARANCE_PRESETS.find((item) => item.id === button.dataset.preset);
    const selected = !!preset && settingsMatchPreset(settings, preset);
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
}

function renderAppearancePresets() {
  if (!fields.appearancePresets) return;
  const buttons = APPEARANCE_PRESETS.map((preset) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "appearance-preset";
    button.dataset.preset = preset.id;
    button.setAttribute("aria-pressed", "false");

    const swatch = document.createElement("span");
    swatch.className = "appearance-preset-swatch";
    swatch.style.background = appearanceBackground(preset.settings);
    const colors = [preset.settings.color1, preset.settings.color3, preset.settings.color2];
    const palette = document.createElement("span");
    palette.className = "appearance-preset-palette";
    palette.setAttribute("aria-hidden", "true");
    colors.forEach((color) => {
      const dot = document.createElement("i");
      dot.style.backgroundColor = color;
      palette.append(dot);
    });
    swatch.append(palette);

    const name = document.createElement("strong");
    name.textContent = preset.name;
    const description = document.createElement("span");
    description.className = "appearance-preset-description";
    description.textContent = preset.description;
    const sample = document.createElement("span");
    sample.className = "appearance-preset-sample";
    sample.textContent = "Aa";
    sample.style.fontFamily = preset.settings.fontFamily;
    sample.style.fontWeight = preset.settings.fontWeight;
    sample.style.fontSize = `${preset.settings.fontSize}px`;
    button.append(swatch, name, description, sample);
    button.addEventListener("click", () => {
      populateForm({ ...preset.settings });
      const settings = getCurrentSettings();
      applyThemeSettings(settings);
      renderPreview(settings);
      markDirty();
    });
    return button;
  });
  fields.appearancePresets.replaceChildren(...buttons);
  updateAppearancePresetButtons();
}

async function persistSettings(settings, { silent = false } = {}) {
  saveSettings(settings);
  savedSettings = { ...settings };
  const remote = await saveRemoteSettings(settings);
  if (remote && typeof remote === "object") {
    // Le POST renvoie {clé: valeur} ; on recharge les métadonnées pour
    // proposer « Revenir en arrière » (older_choice par clé).
    const meta = await fetchRemoteSettingMeta();
    undoChoices = {};
    for (const [key, entry] of Object.entries(meta || {})) {
      const older = entry && typeof entry === "object" ? entry.older_choice : null;
      if (older) undoChoices[key] = older;
    }
    if (!Object.keys(undoChoices).length) undoChoices = null;
  }
  refreshActionButtons();
  if (!silent) setSaveStatus("Réglages enregistrés.");
  return remote;
}

async function saveDraft() {
  const settings = getCurrentSettings();
  if (fields.saveButton) fields.saveButton.disabled = true;
  setSaveStatus("Enregistrement…");
  try {
    await persistSettings(settings);
  } catch {
    setSaveStatus("Enregistrement impossible — réessaie.", true);
    if (fields.saveButton) fields.saveButton.disabled = false;
  }
}

async function revertToPrevious() {
  if (!undoChoices) {
    // Pas d'older_choice serveur : retour au dernier état sauvegardé,
    // sinon aux défauts de la colonne correspondant au mode d'affichage.
    const draft = savedSettings || await fetchDefaultSettings(fields.themeMode?.value || "dark");
    populateForm(draft);
    applyThemeSettings(draft);
    renderPreview(draft);
    if (fields.saveButton) fields.saveButton.disabled = true;
    setSaveStatus("Réglages restaurés.");
    return;
  }
  if (fields.revertButton) fields.revertButton.disabled = true;
  setSaveStatus("Restauration…");
  try {
    // older_choice est stocké en clés backend snake_case — POST direct.
    const res = await saveRawRemoteSettings(undoChoices);
    if (res === null) throw new Error("save_failed");
    const remote = await fetchRemoteSettings();
    const next = remote || backendSettingsToFrontend(undoChoices) || { ...savedSettings };
    populateForm(next);
    applyThemeSettings(next);
    renderPreview(next);
    savedSettings = { ...next };
    const meta = await fetchRemoteSettingMeta();
    undoChoices = null;
    if (meta) {
      undoChoices = {};
      for (const [key, entry] of Object.entries(meta)) {
        const older = entry && typeof entry === "object" ? entry.older_choice : null;
        if (older) undoChoices[key] = older;
      }
      if (!Object.keys(undoChoices).length) undoChoices = null;
    }
    saveSettings(next);
    refreshActionButtons();
    setSaveStatus("Réglages précédents restaurés.");
  } catch {
    setSaveStatus("Restauration impossible — réessaie.", true);
    refreshActionButtons();
  }
}

// Partial reset : restaure les défauts du groupe dans le brouillon —
// rien n'est persisté tant que « Sauvegarder » n'est pas cliqué.
const RESET_GROUPS = {
  appearance: ["themeMode"],
  background: ["backgroundType", "gradientStyle", "gradientOrientation", "color1", "color2", "color3", "solidColor"],
  typography: ["fontFamily", "fontWeight", "fontSize"],
};

async function resetSettings(group) {
  // Les défauts viennent des colonnes default_light/default_dark du worker,
  // choisies par le mode d'affichage courant — plus de valeurs codées en dur.
  const defaults = await fetchDefaultSettings(fields.themeMode?.value || "dark");
  const next = { ...getCurrentSettings() };
  const keys = group === "all"
    ? [...RESET_GROUPS.appearance, ...RESET_GROUPS.background, ...RESET_GROUPS.typography]
    : RESET_GROUPS[group] || [];
  for (const key of keys) next[key] = defaults[key];
  populateForm(next);
  applyThemeSettings(next);
  renderPreview(next);
  markDirty();
}

function updateColorSwatch(input) {
  try {
    const parent = input.closest(".color-field") || input.closest(".solid-field");
    if (!parent) return;
    const swatch = parent.querySelector(".color-swatch");
    if (!swatch) return;
    swatch.style.background = input.value;
    const c = input.value.replace("#", "");
    if (c.length === 6) {
      const r = parseInt(c.slice(0, 2), 16);
      const g = parseInt(c.slice(2, 4), 16);
      const b = parseInt(c.slice(4, 6), 16);
      const l = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      swatch.style.borderColor = l > 0.6 ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.08)";
    }
  } catch {}
}

function updateColorSwatches() {
  [fields.color1, fields.color2, fields.color3, fields.solidColor].forEach((inp) => inp && updateColorSwatch(inp));
}

function updateBgToggleButtons() {
  const val = fields.backgroundType.value;
  fields.bgGradientBtn.classList.toggle("active", val === "gradient");
  fields.bgSolidBtn.classList.toggle("active", val === "solid");
  fields.bgGradientBtn.setAttribute("aria-pressed", String(val === "gradient"));
  fields.bgSolidBtn.setAttribute("aria-pressed", String(val === "solid"));
}

function updateGradientToggleButtons() {
  const val = fields.gradientStyle.value;
  fields.gradientLinearBtn.classList.toggle("active", val === "linear");
  fields.gradientRadialBtn.classList.toggle("active", val === "radial");
  fields.gradientLinearBtn.setAttribute("aria-pressed", String(val === "linear"));
  fields.gradientRadialBtn.setAttribute("aria-pressed", String(val === "radial"));
}

function updateOrientationButtons() {
  const val = fields.gradientOrientation?.value || "";
  fields.orientationButtons.forEach((btn) => {
    if (!btn) return;
    btn.classList.toggle("active", btn.dataset.value === val);
    btn.setAttribute("aria-pressed", String(btn.dataset.value === val));
  });
}

// Custom Lumaris select for the font family — the hidden #fontFamily input
// keeps feeding getCurrentSettings/handleFieldChange unchanged.
function syncFontSelect() {
  const root = $("#fontFamilySelect");
  if (!root) return;
  const value = fields.fontFamily?.value || "";
  const opt = root.querySelector(`.set-select-option[data-value="${CSS.escape(value)}"]`);
  const label = opt?.dataset.label || value.split(",")[0].replace(/['"]/g, "").trim() || "Police";
  const trigger = root.querySelector(".set-select-value");
  if (trigger) {
    trigger.textContent = label;
    trigger.style.fontFamily = value || "";
  }
  root.querySelectorAll(".set-select-option").forEach((o) =>
    o.classList.toggle("is-selected", o === opt)
  );
}

function wireFontSelect() {
  const root = $("#fontFamilySelect");
  if (!root || !fields.fontFamily) return;
  const trigger = root.querySelector(".set-select-trigger");
  const options = [...root.querySelectorAll(".set-select-option")];

  const close = () => {
    root.classList.remove("is-open", "is-align-right");
    root.querySelector(".set-select-options")?.style.removeProperty("max-width");
    trigger?.setAttribute("aria-expanded", "false");
  };
  const open = () => {
    document.querySelectorAll(".set-select.is-open").forEach((el) => {
      if (el !== root) {
        el.classList.remove("is-open");
        el.querySelector(".set-select-trigger")?.setAttribute("aria-expanded", "false");
      }
    });
    root.classList.add("is-open");
    const optionsBox = root.querySelector(".set-select-options");
    const rect = root.getBoundingClientRect();
    const roomRight = window.innerWidth - rect.left - 12;
    const roomLeft = rect.right - 12;
    const alignRight = roomLeft > roomRight;
    const room = alignRight ? roomLeft : roomRight;
    if (optionsBox) optionsBox.style.maxWidth = `${Math.max(120, Math.min(420, room))}px`;
    root.classList.toggle("is-align-right", alignRight);
    trigger?.setAttribute("aria-expanded", "true");
  };

  trigger?.addEventListener("click", (e) => {
    e.stopPropagation();
    root.classList.contains("is-open") ? close() : open();
  });
  options.forEach((opt) => {
    opt.addEventListener("click", (e) => {
      e.stopPropagation();
      fields.fontFamily.value = opt.dataset.value;
      syncFontSelect();
      fields.fontFamily.dispatchEvent(new Event("change", { bubbles: true }));
      close();
    });
  });
  document.addEventListener("click", (e) => {
    if (!root.contains(e.target)) close();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });
}

function wireThemeEvents() {
  [fields.backgroundType, fields.gradientStyle, fields.gradientOrientation, fields.fontFamily, fields.fontWeight, fields.fontSize]
    .forEach((input) => input?.addEventListener("change", handleFieldChange));

  fields.themeDarkBtn?.addEventListener("click", () => {
    fields.themeMode.value = "dark";
    updateThemeButtons(); handleFieldChange();
  });
  fields.themeLightBtn?.addEventListener("click", () => {
    fields.themeMode.value = "light";
    updateThemeButtons(); handleFieldChange();
  });
  fields.saveButton?.addEventListener("click", saveDraft);
  fields.revertButton?.addEventListener("click", revertToPrevious);

  fields.bgGradientBtn?.addEventListener("click", () => {
    fields.backgroundType.value = "gradient";
    updateBgToggleButtons(); syncSolidFieldVisibility(); handleFieldChange();
  });
  fields.bgSolidBtn?.addEventListener("click", () => {
    fields.backgroundType.value = "solid";
    updateBgToggleButtons(); syncSolidFieldVisibility(); handleFieldChange();
  });
  fields.gradientLinearBtn?.addEventListener("click", () => {
    fields.gradientStyle.value = "linear";
    updateGradientToggleButtons(); syncGradientStyleVisibility(); handleFieldChange();
  });
  fields.gradientRadialBtn?.addEventListener("click", () => {
    fields.gradientStyle.value = "radial";
    updateGradientToggleButtons(); syncGradientStyleVisibility(); handleFieldChange();
  });
  fields.orientationButtons.forEach((btn) => {
    btn?.addEventListener("click", () => {
      fields.gradientOrientation.value = btn.dataset.value;
      updateOrientationButtons(); handleFieldChange();
    });
  });

  fields.fontSize?.addEventListener("input", () => {
    const raw = fields.fontSize.value.trim();
    if (!raw) return;
    const value = Number(raw);
    if (Number.isFinite(value) && value >= 14 && value <= 28) {
      if (fields.fontSizeRange) fields.fontSizeRange.value = String(value);
      handleFieldChange();
    }
  });
  fields.fontSize?.addEventListener("change", () => {
    const value = Number(fields.fontSize.value);
    const normalized = Number.isFinite(value) ? Math.min(28, Math.max(14, Math.round(value * 2) / 2)) : Number(fields.fontSizeRange?.value || 16);
    fields.fontSize.value = String(normalized);
    if (fields.fontSizeRange) fields.fontSizeRange.value = String(normalized);
    handleFieldChange();
  });
  fields.fontSizeRange?.addEventListener("input", () => {
    fields.fontSize.value = fields.fontSizeRange.value;
    handleFieldChange();
  });

  [fields.color1, fields.color2, fields.color3, fields.solidColor].forEach((colorInput) => {
    colorInput?.addEventListener("input", () => {
      updateColorSwatch(colorInput);
      handleFieldChange();
    });
  });

  // Reset menu: pick which customization group goes back to defaults.
  const resetBtn = fields.resetButton;
  const resetMenu = $("#resetMenu");
  const closeResetMenu = () => { if (resetMenu) resetMenu.hidden = true; };
  resetBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (resetMenu) resetMenu.hidden = !resetMenu.hidden;
  });
  resetMenu?.querySelectorAll("[data-reset]").forEach((item) => {
    item.addEventListener("click", async () => {
      closeResetMenu();
      await resetSettings(item.dataset.reset);
    });
  });
  document.addEventListener("click", (e) => {
    if (resetMenu && !e.target.closest(".reset-wrap")) closeResetMenu();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeResetMenu(); });
}

// ================= Statistics =================
async function fetchStatsData() {
  try {
    const response = await authedFetch("/api/settings/stats", { method: "GET" });
    if (!response.ok) return null;
    const payload = await response.json();
    return payload?.resp ?? payload ?? null;
  } catch {
    return null;
  }
}

function formatBytesToGB(bytes) {
  return (bytes / 1024 / 1024 / 1024).toFixed(1);
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return "0 Ko";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} Ko`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} Mo`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} Go`;
}

// Keep the percentage inside the ring: short text + shrinking font.
function fitPct(el, pct) {
  if (!el) return;
  const text = `${pct}%`;
  el.textContent = text;
  el.style.fontSize = text.length <= 4 ? "1.5rem" : text.length <= 5 ? "1.2rem" : "1rem";
}

function ringFraction(el, fraction) {
  if (!el) return;
  const len = Math.min(Math.max(fraction, 0), 1) * circumference;
  el.setAttribute("stroke-dasharray", `${circumference} ${circumference}`);
  el.setAttribute("stroke-dashoffset", "0");
  el.getBoundingClientRect();
  el.setAttribute("stroke-dasharray", `${len} ${circumference}`);
  el.setAttribute("stroke-dashoffset", `${circumference}`);
}

const circumference = 339.292;

function renderStats(stats) {
  const storage = stats?.storage || { totalBytes: 0, capacityGB: 20, items: [] };
  const ai = stats?.ai?.daily || {};
  const d1 = stats?.d1 || { totalBytes: 0, capacityGB: 5, items: [] };
  const workers = stats?.workers || { available: false, daily: [] };

  const capacityGB = storage.capacityGB || 20;
  const totalBytes = storage.totalBytes || 0;
  const filesItem = storage.items?.find((i) => i.key === "files/") || { bytes: 0 };

  const pct = totalBytes > 0 ? (totalBytes / (capacityGB * 1024 * 1024 * 1024)) * 100 : 0;
  fitPct($("#storagePct"), pct < 1 && pct > 0 ? pct.toFixed(1) : Math.round(pct));
  const capEl = $("#storageCap");
  if (capEl) capEl.textContent = `sur ${capacityGB} Go`;
  const legendEl = $("#storageLegend");
  if (legendEl) legendEl.textContent = `Fichiers — ${formatBytesToGB(filesItem.bytes)} Go`;

  ringFraction($("#ringFiles"), totalBytes ? filesItem.bytes / totalBytes : 0);

  // Storage breakdown — one row per R2 prefix (files/, …)
  const itemsRow = $("#storageItemsRow");
  const itemsEl = $("#storageItems");
  if (itemsEl && itemsRow) {
    const prefixes = (storage.items || []).filter((i) => (i.bytes || 0) > 0);
    if (prefixes.length) {
      itemsRow.hidden = false;
      itemsEl.innerHTML = prefixes.map((i) => `
        <div class="storage-item">
          <span class="storage-item-name">${i.label || i.key}</span>
          <span class="storage-item-size">${formatBytes(i.bytes)}</span>
        </div>`).join("");
    } else {
      itemsRow.hidden = true;
      itemsEl.innerHTML = "";
    }
  }

  const providers = stats?.ai?.providers || {};
  const labels = {workers_ai:"Workers AI", gemini:"Gemini", groq:"Groq", hackclub:"Hack Club AI", openrouter:"OpenRouter", openai:"GPT", anthropic:"Claude"};
  const providerDirectory = stats?.ai?.providerConfiguration || [];
  $("#aiUsage").textContent = ai.used == null ? "Statistiques indisponibles" : ai.used.toLocaleString("fr-FR")+" tokens aujourd’hui"+
    (ai.resetsAt ? ` · réinitialisation ${new Date(ai.resetsAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" })}` : "");
  $("#aiProviderUsage").replaceChildren(...Object.entries(providers).map(([key, data]) => {
    const row = document.createElement("span");
    const share = ai.used ? Math.round(data.used / ai.used * 100) : 0;
    row.textContent = (providerDirectory.find((item) => item.provider === key)?.name || labels[key] || key)+" · "+data.used.toLocaleString("fr-FR")+" tokens ("+share+" %)";
    return row;
  }), ...((stats?.ai?.directUsage || []).map((usage) => {
    const config = providerDirectory.find((item) => item.provider === usage.provider);
    const row = document.createElement("span");
    row.className = "ai-usage-detail";
    row.textContent = `${config?.name || usage.provider} · ${usage.requests.toLocaleString("fr-FR")} appels · ${(usage.totalTokens || 0).toLocaleString("fr-FR")} tokens comptés en D1`;
    return row;
  })), ...(providerDirectory.map((config) => {
    const row = document.createElement("small");
    row.textContent = `${config.name} · ${config.gatewayConfigured ? `AI Gateway ${config.gatewayRoute}` : "endpoint direct"} · ${config.quotaUrl ? "lecture de quota configurée" : "quota sur les réponses"}`;
    return row;
  })));

  // D1 databases (tasks & co) — per-table breakdown with individual %
  const d1Bytes = d1.totalBytes || 0;
  const d1CapGB = d1.capacityGB || 10;
  const d1CapBytes = d1CapGB * 1024 * 1024 * 1024;
  const d1Pct = d1Bytes > 0 ? (d1Bytes / d1CapBytes) * 100 : 0;
  fitPct($("#d1Pct"), d1Pct < 1 && d1Pct > 0 ? d1Pct.toFixed(1) : Math.round(d1Pct));
  const d1CapEl = $("#d1Cap");
  if (d1CapEl) d1CapEl.textContent = `sur ${d1CapGB} Go`;
  const d1LegendEl = $("#d1Legend");
  if (d1LegendEl) {
    const tables = (d1.tables || []).filter((t) => t.bytes > 0).slice(0, 6);
    if (tables.length) {
      d1LegendEl.innerHTML = tables.map((t) => {
        const tpct = d1CapBytes > 0 ? (t.bytes / d1CapBytes) * 100 : 0;
        const tpctTxt = tpct > 0 && tpct < 0.1 ? "<0.1" : tpct < 1 && tpct > 0 ? tpct.toFixed(1) : Math.round(tpct);
        return `<span class="d1-table-row"><span class="d1-table-name">${t.label}</span><span class="d1-table-pct">${tpctTxt}%</span><span class="d1-table-size">${formatBytes(t.bytes)}</span></span>`;
      }).join("");
    } else {
      const d1Item = d1.items?.[0] || { bytes: 0, label: "Tâches" };
      d1LegendEl.textContent = `${d1Item.label} — ${formatBytes(d1Item.bytes)}`;
    }
  }
  ringFraction($("#ringD1"), d1Bytes / d1CapBytes);

  // Per-database breakdown — logical names only (ÉcoleDirecte, Matières…)
  const d1ItemsRow = $("#d1ItemsRow");
  const d1ItemsEl = $("#d1Items");
  if (d1ItemsEl && d1ItemsRow) {
    const dbs = d1.items || [];
    if (dbs.length) {
      d1ItemsRow.hidden = false;
      d1ItemsEl.replaceChildren(...dbs.map((item) => {
        const row = document.createElement("div"); row.className = "storage-item";
        const name = document.createElement("span"); name.className = "storage-item-name"; name.textContent = item.label || item.key;
        const size = document.createElement("span"); size.className = "storage-item-size";
        size.textContent = item.available === false ? "base non reliée" : formatBytes(item.bytes);
        row.append(name, size); return row;
      }));
    } else {
      d1ItemsRow.hidden = true;
      d1ItemsEl.replaceChildren();
    }
  }
  const d1LimitNote = $("#d1LimitNote");
  if (d1LimitNote) {
    const connected = Number(d1.availableDatabaseCount);
    const configured = Number(d1.databaseCount);
    const inventory = Number.isFinite(connected) && Number.isFinite(configured)
      ? ` · ${connected}/${configured} bases reliées` : "";
    d1LimitNote.textContent = `${d1.limitLabel || "Référence Workers Free : 5 Go cumulés par compte."}${inventory}`;
  }
  renderWorkerRequestStats(workers);
}

function renderWorkerRequestStats(stats) {
  const metrics = $("#workerUsageMetrics");
  const chart = $("#workerRequestChart");
  const status = $("#workerUsageStatus");
  const startLabel = $("#workerChartStart");
  const endLabel = $("#workerChartEnd");
  if (!metrics || !chart || !status) return;
  metrics.replaceChildren();
  chart.replaceChildren();

  const unavailableMessages = {
    updater_unavailable: "La passerelle de statistiques Cloudflare n’est pas disponible.",
    analytics_credentials_missing: "Le Worker updater n’a pas de jeton Cloudflare configuré.",
    analytics_permission_or_query_error: "Le jeton du Worker updater doit avoir le droit de lecture Analytics.",
    analytics_api_unavailable: "L’API Analytics Cloudflare n’a pas répondu.",
    analytics_data_unavailable: "Cloudflare n’a pas renvoyé les données de requêtes.",
    stats_unavailable: "Les statistiques de requêtes sont indisponibles.",
  };
  if (!stats?.available || !Array.isArray(stats.daily)) {
    const empty = document.createElement("p");
    empty.className = "worker-chart-empty";
    empty.textContent = "Le graphique apparaîtra dès que les statistiques Cloudflare seront accessibles.";
    chart.append(empty);
    status.textContent = unavailableMessages[stats?.reason] || "Statistiques Worker indisponibles pour le moment.";
    if (startLabel) startLabel.textContent = "—";
    if (endLabel) endLabel.textContent = "—";
    for (const [title, value] of [["Requêtes aujourd’hui", "—"], ["Repère gratuit / jour", "100 000"], ["Total sur 30 jours", "—"], ["Erreurs sur 30 jours", "—"]]) {
      const item = document.createElement("span"); item.className = "worker-usage-metric";
      const label = document.createElement("small"); label.textContent = title;
      const number = document.createElement("strong"); number.textContent = value;
      item.append(label, number); metrics.append(item);
    }
    return;
  }

  const daily = stats.daily.slice(-30);
  const today = Number(stats.requestsToday) || 0;
  const dailyReference = Number(stats.dailyLimitReference) || 100_000;
  const errors = Number(stats.errors30d) || 0;
  const requestTotal = Number(stats.requests30d) || 0;
  const metric = (title, value, extra = "") => {
    const item = document.createElement("span"); item.className = "worker-usage-metric";
    const label = document.createElement("small"); label.textContent = title;
    const number = document.createElement("strong"); number.textContent = value;
    item.append(label, number);
    if (extra) { const note = document.createElement("small"); note.className = "worker-usage-extra"; note.textContent = extra; item.append(note); }
    metrics.append(item);
    return item;
  };
  const todayMetric = metric("Requêtes aujourd’hui", today.toLocaleString("fr-FR"), "tous les Workers du compte");
  const limitMetric = metric("Repère gratuit / jour", dailyReference.toLocaleString("fr-FR"), "quota global du forfait Workers Free");
  const meter = document.createElement("span"); meter.className = "worker-limit-track";
  meter.setAttribute("role", "meter"); meter.setAttribute("aria-label", "Part du repère journalier du forfait gratuit");
  meter.setAttribute("aria-valuemin", "0"); meter.setAttribute("aria-valuemax", String(dailyReference));
  meter.setAttribute("aria-valuenow", String(Math.min(today, dailyReference)));
  const fill = document.createElement("span"); fill.style.width = `${Math.min(100, today / dailyReference * 100)}%`;
  meter.append(fill); limitMetric.append(meter);
  metric("Total sur 30 jours", requestTotal.toLocaleString("fr-FR"), "invocations Worker");
  metric("Erreurs sur 30 jours", errors.toLocaleString("fr-FR"), "toutes les invocations agrégées");

  const maximum = Math.max(0, ...daily.map((point) => Number(point.requests) || 0));
  for (const point of daily) {
    const requests = Number(point.requests) || 0;
    const date = new Date(`${point.date}T00:00:00.000Z`);
    const item = document.createElement("div"); item.className = "worker-request-day"; item.setAttribute("role", "listitem");
    const bar = document.createElement("span"); bar.className = "worker-request-bar";
    bar.style.height = `${maximum ? Math.max(3, requests / maximum * 100) : 3}%`;
    const formattedDate = Number.isFinite(date.getTime()) ? date.toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" }) : point.date;
    const label = `${formattedDate} : ${requests.toLocaleString("fr-FR")} requêtes`;
    item.title = label; item.setAttribute("aria-label", label);
    item.append(bar); chart.append(item);
  }
  if (startLabel && daily.length) startLabel.textContent = new Date(`${daily[0].date}T00:00:00.000Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });
  if (endLabel && daily.length) endLabel.textContent = new Date(`${daily[daily.length - 1].date}T00:00:00.000Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });
  status.textContent = `${stats.estimated ? "Volumes agrégés par Cloudflare, susceptibles d’être estimés. " : ""}${stats.incomplete ? "Cloudflare a limité le nombre de points renvoyés; le graphique peut être incomplet." : "Le repère affiché correspond au forfait gratuit, partagé au niveau du compte; le forfait du compte peut avoir une autre limite."}`;
}

// ================= Session =================
function renderSession() {
  const { username, jwtExp } = getSessionInfo();
  const userEl = $("#sessionUser");
  if (userEl) userEl.textContent = username || "inconnu";
  const expEl = $("#sessionExp");
  if (expEl) {
    if (!jwtExp) { expEl.textContent = "—"; return; }
    const date = new Date(jwtExp * 1000);
    const mins = Math.round((jwtExp * 1000 - Date.now()) / 60000);
    expEl.textContent = mins > 0
      ? `dans ${mins} min (${date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})`
      : "expirée";
    expEl.title = date.toLocaleString();
    expEl.style.color = mins <= 5 ? "#fb7185" : "";
  }
}

function wireSession() {
  $("#sessionRefresh")?.addEventListener("click", async () => {
    const btn = $("#sessionRefresh");
    const origHtml = btn.innerHTML;
    btn.disabled = true; btn.textContent = "Actualisation…";
    try {
      const ok = await refreshSession();
      if (!ok) { btn.textContent = "Session expirée"; renderSession(); return; }
      btn.textContent = "Actualisée";
      renderSession();
      const stats = await fetchStatsData();
      renderStats(stats);
    } catch {
      btn.textContent = "Échec de l'actualisation";
    }
    setTimeout(() => { btn.disabled = false; btn.innerHTML = origHtml; }, 1600);
  });

  $("#sessionLogout")?.addEventListener("click", () => logout({ redirectTo: "/sign-in" }));
}

function wireDisplayPreferences() {
  const controls = {
    density: $("#prefCompact"),
    reduceMotion: $("#prefReduceMotion"),
    notesLayout: $("#prefNotesLayout"),
    notesSort: $("#prefNotesSort"),
    homeworkGrouping: $("#prefHomeworkGrouping"),
  };
  if (!controls.density || !controls.reduceMotion || !controls.notesLayout ||
      !controls.notesSort || !controls.homeworkGrouping) return;
  const status = $("#displayPrefsStatus");
  let current = { ...DEFAULT_DISPLAY_PREFERENCES };
  let timer = 0;
  Object.values(controls).forEach((control) => { control.disabled = true; });
  loadDisplayPreferences().then((prefs) => {
    current = { ...prefs };
    controls.density.checked = prefs.density === "compact";
    controls.reduceMotion.checked = prefs.reduceMotion;
    controls.notesLayout.value = prefs.notesLayout;
    controls.notesSort.value = prefs.notesSort;
    controls.homeworkGrouping.value = prefs.homeworkGrouping;
  }).finally(() => Object.values(controls).forEach((control) => { control.disabled = false; }));

  const save = () => {
    current = {
      density: controls.density.checked ? "compact" : "comfortable",
      reduceMotion: controls.reduceMotion.checked,
      notesLayout: controls.notesLayout.value,
      notesSort: controls.notesSort.value,
      homeworkGrouping: controls.homeworkGrouping.value,
    };
    if (status) status.textContent = "Enregistrement…";
    clearTimeout(timer);
    timer = window.setTimeout(async () => {
      try {
        await saveDisplayPreferences(current);
        if (status) status.textContent = "Préférences synchronisées avec Lumaris.";
      } catch (error) {
        if (status) status.textContent = `Synchronisation impossible : ${error.message}`;
      }
    }, 180);
  };
  Object.values(controls).forEach((control) => {
    control.addEventListener(control.type === "checkbox" ? "change" : "change", save);
  });
}

// ================= Backup / restore =================
function backupStatus(text, isError = false) {
  const row = $("#backupStatusRow");
  const el = $("#backupStatus");
  if (!row || !el) return;
  row.hidden = false;
  el.textContent = text;
  el.style.color = isError ? "#fb7185" : "";
}

function wireBackup() {
  const exportBtn = $("#backupExportBtn");
  const importBtn = $("#backupImportBtn");
  const fileInput = $("#backupImportFile");
  if (!exportBtn || !importBtn || !fileInput) return;

  exportBtn.addEventListener("click", async () => {
    exportBtn.disabled = true;
    exportBtn.textContent = "Export en cours…";
    try {
      const res = await authedFetch("/api/settings/export", { method: "GET" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `lumaris-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      backupStatus("Export téléchargé.");
    } catch (e) {
      backupStatus(`Export échoué : ${e?.message || e}`, true);
    } finally {
      exportBtn.disabled = false;
      exportBtn.textContent = "Télécharger le JSON";
    }
  });

  importBtn.addEventListener("click", () => fileInput.click());

  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    importBtn.disabled = true;
    importBtn.textContent = "Import en cours…";
    try {
      const parsed = JSON.parse(await file.text());
      const res = await authedFetch("/api/settings/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed),
      });
      const payload = await res.json().catch(() => ({}));
      const data = payload?.resp ?? payload;
      if (!res.ok || data.error) throw new Error(data.error || `HTTP ${res.status}`);
      const skipped = data.skipped_tables?.length ? ` — ${data.skipped_tables.length} table(s) ignorée(s)` : "";
      const errors = data.errors?.length ? `, ${data.errors.length} erreur(s)` : "";
      backupStatus(`Import terminé : ${data.rows} ligne(s) dans ${data.tables} table(s)${skipped}${errors}.`, !!data.errors?.length);
    } catch (e) {
      backupStatus(`Import échoué : ${e?.message || e}`, true);
    } finally {
      importBtn.disabled = false;
      importBtn.textContent = "Choisir un fichier…";
    }
  });
}

// ================= External accounts (credentials) =================
const CRED_INPUTS = [...document.querySelectorAll(".cred-input")];

function credStatus(text, isError = false) {
  const row = $("#credStatusRow");
  const el = $("#credStatus");
  if (!row || !el) return;
  row.hidden = false;
  el.textContent = text;
  el.style.color = isError ? "#fb7185" : "";
}

function renderCredentialState(input, set) {
  const stateEl = document.getElementById(`${input.id}-state`);
  if (set === true) {
    input.placeholder = "Configuré — saisir pour remplacer";
    if (stateEl) { stateEl.textContent = "● configuré"; stateEl.className = "cred-state is-set"; }
  } else if (set === false) {
    input.placeholder = "Non configuré";
    if (stateEl) { stateEl.textContent = "○ non configuré"; stateEl.className = "cred-state is-unset"; }
  } else {
    input.placeholder = "Statut inconnu";
    if (stateEl) { stateEl.textContent = "?"; stateEl.className = "cred-state is-error"; }
  }
}

async function loadCredentials() {
  try {
    const res = await authedFetch("/api/settings/credentials", { method: "GET" });
    const payload = await res.json().catch(() => ({}));
    const data = payload?.resp ?? payload;
    const creds = data?.credentials || {};
    for (const input of CRED_INPUTS) {
      input.value = "";
      renderCredentialState(input, creds?.[input.dataset.worker]?.[input.dataset.secret]?.set);
    }
  } catch (e) {
    credStatus(`Statut des identifiants indisponible : ${e?.message || e}`, true);
  }
}

function credentialMessage(worker, text, isError = false) {
  if (worker !== "ai-client-worker") return credStatus(text, isError);
  const el = $("#aiCredStatus");
  el.textContent = text;
  el.style.color = isError ? "#fb7185" : "";
}

async function saveCredentials(worker, btn) {
  const inputs = CRED_INPUTS.filter((i) => i.dataset.worker === worker && i.value.trim().length > 0);
  if (!inputs.length) { credentialMessage(worker, "Aucune nouvelle valeur à enregistrer."); return; }
  btn.disabled = true;
  try {
    for (const input of inputs) {
      const res = await authedFetch(`/api/settings/credentials/${input.dataset.worker}/${input.dataset.secret}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value: input.value.trim() }),
      });
      const payload = await res.json().catch(() => ({}));
      const data = payload?.resp ?? payload;
      if (!res.ok || data?.error) throw new Error(data?.error || `HTTP ${res.status}`);
      input.value = "";
    }
    credentialMessage(worker, "Identifiants enregistrés.");
    await loadCredentials();
    if (worker === "ai-client-worker") (await import("./ai-prefs.js")).refreshCatalogs();
  } catch (e) {
    credentialMessage(worker, `Enregistrement échoué : ${e?.message || e}`, true);
  } finally {
    btn.disabled = false;
  }
}

async function clearCredentials(worker, btn, label = null) {
  const name = label || (worker === "mega-client-worker" ? "MEGA" : worker);
  if (!window.confirm(`Effacer les identifiants ${name} ? Les fonctions liées seront désactivées jusqu'à nouvelle saisie.`)) return;
  btn.disabled = true;
  try {
    const secrets = [...new Set(CRED_INPUTS.filter((i) => i.dataset.worker === worker).map((i) => i.dataset.secret))];
    for (const secret of secrets) {
      const res = await authedFetch(`/api/settings/credentials/${worker}/${secret}`, { method: "DELETE" });
      const payload = await res.json().catch(() => ({}));
      const data = payload?.resp ?? payload;
      if (!res.ok || data?.error) throw new Error(data?.error || `HTTP ${res.status}`);
    }
    credentialMessage(worker, `Identifiants ${name} effacés.`);
    await loadCredentials();
    if (worker === "ai-client-worker") (await import("./ai-prefs.js")).refreshCatalogs();
  } catch (e) {
    credentialMessage(worker, `Effacement échoué : ${e?.message || e}`, true);
  } finally {
    btn.disabled = false;
  }
}

function wireCredentials() {
  if (!CRED_INPUTS.length) return;
  $("#cred-mega-save")?.addEventListener("click", (e) => saveCredentials("mega-client-worker", e.currentTarget));
  $("#cred-mega-clear")?.addEventListener("click", (e) => clearCredentials("mega-client-worker", e.currentTarget));
  // Generic credential buttons (data-cred-action / data-cred-worker)
  document.querySelectorAll("button[data-cred-action]").forEach((btn) => {
    const worker = btn.dataset.credWorker;
    if (!worker) return;
    if (btn.dataset.credAction === "save") {
      btn.addEventListener("click", (e) => saveCredentials(worker, e.currentTarget));
    } else if (btn.dataset.credAction === "clear") {
      btn.addEventListener("click", (e) => clearCredentials(worker, e.currentTarget, btn.dataset.credLabel));
    }
  });
  loadCredentials();
}

// ================= Sidebar anchors =================
function wireSidebar() {
  const links = [...document.querySelectorAll(".settings-nav[data-target]")];
  const sections = [...document.querySelectorAll(".settings-theme")];
  if (!links.length || !sections.length) return;

  const sectionById = new Map(sections.map((section) => [section.id, section]));
  const setActive = (id, { updateHash = true, subpart = null } = {}) => {
    const section = sectionById.get(id);
    if (!section) return;
    links.forEach((link) => {
      const active = link.dataset.target === id;
      link.dataset.active = String(active);
      if (active) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
    sections.forEach((item) => {
      const active = item === section;
      item.hidden = !active;
      item.dataset.current = String(active);
    });
    links.forEach((link) => {
      const menu = link.parentElement?.querySelector(".settings-subnav");
      menu?.querySelectorAll("[data-subtarget]").forEach((item) => {
        const active = activeSectionPart(section) === item.dataset.subtarget;
        item.dataset.active = String(active);
        if (active) item.setAttribute("aria-current", "location");
        else item.removeAttribute("aria-current");
      });
    });
    if (updateHash) history.replaceState(null, "", `#${subpart || id}`);
  };

  links.forEach((link) => {
    const section = sectionById.get(link.dataset.target);
    if (!section) return;
    const entry = document.createElement("div");
    entry.className = "settings-nav-entry";
    link.before(entry);
    entry.append(link);

    const parts = [...section.querySelectorAll(".settings-subpart")];
    if (parts.length) {
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "settings-subnav-toggle";
      toggle.setAttribute("aria-label", `Afficher les sous-parties de ${link.textContent.trim()}`);
      toggle.setAttribute("aria-expanded", "false");
      toggle.innerHTML = '<span aria-hidden="true">⌄</span>';
      const menu = document.createElement("div");
      menu.className = "settings-subnav";
      menu.setAttribute("role", "menu");
      menu.hidden = true;
      parts.forEach((part) => {
        if (!part.id) part.id = `${section.id}-${part.textContent.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
        const item = document.createElement("a");
        item.href = `#${part.id}`;
        item.className = "settings-subnav-item";
        item.dataset.subtarget = part.id;
        item.setAttribute("role", "menuitem");
        item.textContent = part.textContent.trim();
        item.addEventListener("click", (event) => {
          event.preventDefault();
          menu.hidden = true;
          toggle.setAttribute("aria-expanded", "false");
          setActive(section.id, { subpart: part.id });
          requestAnimationFrame(() => part.scrollIntoView({ block: "start", behavior: "smooth" }));
        });
        menu.append(item);
      });
      entry.append(toggle, menu);
      const openMenu = () => {
        const open = menu.hidden;
        document.querySelectorAll(".settings-subnav").forEach((other) => { other.hidden = true; });
        document.querySelectorAll(".settings-subnav-toggle").forEach((other) => other.setAttribute("aria-expanded", "false"));
        menu.hidden = !open;
        toggle.setAttribute("aria-expanded", String(open));
      };
      let suppressNextClick = false;
      toggle.addEventListener("click", (event) => {
        event.stopPropagation();
        if (suppressNextClick) {
          suppressNextClick = false;
          event.preventDefault();
          return;
        }
        openMenu();
      });
      let holdTimer = 0;
      toggle.addEventListener("pointerdown", (event) => {
        if (event.pointerType !== "touch") return;
        holdTimer = window.setTimeout(() => {
          suppressNextClick = true;
          openMenu();
        }, 420);
      }, { passive: true });
      ["pointerup", "pointercancel", "pointermove", "pointerleave"].forEach((type) => {
        toggle.addEventListener(type, () => {
          clearTimeout(holdTimer);
          if (type === "pointerup" && suppressNextClick) window.setTimeout(() => { suppressNextClick = false; }, 500);
        }, { passive: true });
      });
      toggle.addEventListener("keydown", (event) => {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          if (menu.hidden) openMenu();
          menu.querySelector("[role=menuitem]")?.focus();
        }
      });
      menu.addEventListener("keydown", (event) => {
        const items = [...menu.querySelectorAll("[role=menuitem]")];
        const index = items.indexOf(document.activeElement);
        if (event.key === "Escape") {
          menu.hidden = true;
          toggle.setAttribute("aria-expanded", "false");
          toggle.focus();
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const next = (index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
          items[next]?.focus();
        }
      });
    }
    link.addEventListener("click", (event) => {
      event.preventDefault();
      setActive(link.dataset.target);
      section.scrollTop = 0;
      // Ouvre la sous-nav de la partie cliquée pour révéler ses sous-parties.
      const entry = link.parentElement;
      const menu = entry?.querySelector(".settings-subnav");
      const toggle = entry?.querySelector(".settings-subnav-toggle");
      if (menu && toggle) {
        document.querySelectorAll(".settings-subnav").forEach((other) => {
          if (other !== menu) other.hidden = true;
        });
        document.querySelectorAll(".settings-subnav-toggle").forEach((other) => {
          if (other !== toggle) other.setAttribute("aria-expanded", "false");
        });
        menu.hidden = false;
        toggle.setAttribute("aria-expanded", "true");
      }
    });
  });

  function activeSectionPart(section) {
    const parts = [...section.querySelectorAll(".settings-subpart")];
    if (!parts.length) return "";
    const threshold = section.getBoundingClientRect().top + 140;
    return [...parts].filter((part) => part.getBoundingClientRect().top <= threshold).at(-1)?.id || parts[0].id;
  }

  sections.forEach((section) => {
    section.addEventListener("scroll", () => {
      const current = activeSectionPart(section);
      const link = links.find((item) => item.dataset.target === section.id);
      const menu = link?.parentElement?.querySelector(".settings-subnav");
      menu?.querySelectorAll("[data-subtarget]").forEach((item) => {
        const active = item.dataset.subtarget === current;
        item.dataset.active = String(active);
        if (active) item.setAttribute("aria-current", "location");
        else item.removeAttribute("aria-current");
      });
    }, { passive: true });
  });

  const hashTarget = decodeURIComponent(location.hash.slice(1));
  const hashPart = document.getElementById(hashTarget);
  const initialSection = hashPart?.closest(".settings-theme")?.id || hashTarget;
  const selected = sectionById.has(initialSection) ? initialSection : links[0].dataset.target;
  setActive(selected, { updateHash: false });
  if (hashPart?.classList.contains("settings-subpart")) {
    requestAnimationFrame(() => hashPart.scrollIntoView({ block: "start" }));
  }
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".settings-nav-entry")) {
      document.querySelectorAll(".settings-subnav").forEach((menu) => { menu.hidden = true; });
      document.querySelectorAll(".settings-subnav-toggle").forEach((toggle) => toggle.setAttribute("aria-expanded", "false"));
    }
  });
}

// ================= Init =================
async function initSettingsPage() {
  initTranslationSettings().catch(e => logWarn("settings.translation.load_failed", { error: errMsg(e) }));
  initNavbarPreferences().catch(e => logWarn("settings.navbar.load_failed", { error: errMsg(e) }));
  import("./server-settings.js").then(m => m.initServerSettings()).catch(e => logWarn("settings.server.load_failed", { error: errMsg(e) }));
  let settings = loadSettings();
  // Les réglages distants (table customization) priment sur le cache local.
  const remote = await fetchRemoteSettings();
  if (remote) {
    settings = remote;
    saveSettings(remote);
  }
  savedSettings = { ...settings };
  populateForm(settings);
  renderPreview(settings);
  renderAppearancePresets();
  wireThemeEvents();
  wireFontSelect();
  initColorPickers();
  wireSession();
  wireDisplayPreferences();
  wirePrivacy();
  wireBackup();
  wireCredentials();
  import("./ed-settings.js").then(m => m.initEdSettings()).catch(e => logWarn("settings.ed.load_failed", { error: errMsg(e) }));
  import("./ai-prefs.js").then(m => m.initAiPrefs()).catch(e => logWarn("settings.ai_prefs.load_failed", { error: errMsg(e) }));
  import("./ai-providers.js").then(m => m.initAIProviders()).catch(e => logWarn("settings.ai_providers.load_failed", { error: errMsg(e) }));
  import("./security-prefs.js").then(m => m.initSecurityPrefs()).catch(e => logWarn("settings.security_prefs.load_failed", { error: errMsg(e) }));
  wireSidebar();
  loadIcons("[data-icon]").catch(() => undefined);
  renderSession();
  setInterval(renderSession, 30000); // keep the JWT countdown fresh

  const stats = await fetchStatsData();
  renderStats(stats);

  // older_choice → bouton « Revenir en arrière »
  const meta = await fetchRemoteSettingMeta();
  if (meta) {
    undoChoices = {};
    for (const [key, entry] of Object.entries(meta)) {
      const older = entry && typeof entry === "object" ? entry.older_choice : null;
      if (older) undoChoices[key] = older;
    }
    if (!Object.keys(undoChoices).length) undoChoices = null;
  }
  refreshActionButtons();

  // Workspace admin — lookups CRUD + AI provider preferences
  try {
    const section = $("#sec-workspace");
    if (section) {
      const { initWorkspaceAdmin } = await import("./workspace-admin.js");
      initWorkspaceAdmin(section);
      const { initExamTemplate } = await import("./exam-template.js");
      initExamTemplate().catch((e) => logWarn("settings.exam_template.load_failed", { error: errMsg(e) }));
    }
  } catch (e) {
    logWarn("settings.workspace_admin.load_failed", { error: errMsg(e) });
  }
}

document.addEventListener("DOMContentLoaded", initSettingsPage);

async function privacyRequest(method, body) {
  const res = await authedFetch("/api/settings/privacy", {
    method, headers:{"Content-Type":"application/json"}, body:body ? JSON.stringify(body) : undefined
  });
  const result = await res.json();
  const data = result?.resp ?? result;
  if (!res.ok || !data || data.error) throw new Error("Action indisponible");
  return data;
}

function wirePrivacy() {
  const choice = $("#homeworkAI");
  const status = $("#privacyStatus");
  const report = message => { status.textContent = message; };
  privacyRequest("GET").then(data => {
    if (typeof data.homeworkAI !== "boolean") return;
    choice.checked = data.homeworkAI;
    choice.disabled = false;
  }).catch(() => report("Impossible de consulter votre préférence."));
  choice.onchange = async () => {
    choice.disabled = true;
    try {
      const data = await privacyRequest("PUT",{homeworkAI:choice.checked});
      if (data.homeworkAI !== choice.checked) throw new Error();
      report(choice.checked ? "Analyse automatique activée." : "Analyse automatique désactivée.");
    } catch {
      choice.checked = !choice.checked;
      report("Modification non confirmée. Actualisez pour vérifier.");
    } finally { choice.disabled = false; }
  };
  $("#clearSnapshot").onclick = async () => {
    if (!confirm("Effacer la copie temporaire ? Les notes et devoirs synchronisés sont conservés. Une prochaine synchronisation pourra créer une nouvelle copie.")) return;
    try {
      const result = await privacyRequest("DELETE",{scope:"ed_snapshot"});
      report(result.cleared ? "Copie temporaire effacée." : "Suppression non confirmée.");
    } catch { report("Suppression non confirmée."); }
  };
  $("#endAllSessions").onclick = async () => {
    if (!confirm("Fermer toutes les sessions du compte, y compris celles des parents ?")) return;
    try {
      const result = await privacyRequest("POST",{scope:"all_sessions"});
      if (!result.revoked) throw new Error();
      await logout({redirectTo:"/sign-in"});
    } catch { alert("La déconnexion des appareils n’a pas pu être confirmée."); }
  };
}
