// Workspace settings — AI provider priorities per context.
// Each context (lesson / revision / exercise / assistant) stores an ordered
// provider plan in workspace_prefs ("ai.<context>"):
//   { providers: [{ provider, model, use_search, halt_on_error, enabled }] }
// Model catalogs are fetched live from /api/settings/ai-models?provider=…

import { authedFetch } from "/lib/auth.js";
import { icon as uiIcon } from "/lib/ui-icons.js";

const CONTEXTS = [
  { key: "lesson", label: "Création de leçon", hint: "Plans de cours, sections, édition, définitions" },
  { key: "revision", label: "Révision", hint: "Flashcards, sessions learn, synthèses" },
  { key: "exercise", label: "Exercices & tests", hint: "Activités, examens blancs, sessions exercice" },
  { key: "assistant", label: "Assistant", hint: "Questions/réponses, assistant de chapitre" },
];

const PROVIDER_LABELS = { gemini: "Gemini", groq: "Groq", workers: "Workers AI" };

// Sensible defaults — used until the user saves a plan for the context.
const DEFAULT_PLANS = {
  lesson: [
    { provider: "gemini", model: "gemini-2.5-flash", use_search: true, halt_on_error: false, enabled: true },
    { provider: "groq", model: "llama-3.3-70b-versatile", use_search: false, halt_on_error: false, enabled: true },
    { provider: "workers", model: "@cf/meta/llama-3.3-70b-instruct-fp8-fastest", use_search: false, halt_on_error: false, enabled: true },
  ],
  revision: [
    { provider: "groq", model: "llama-3.1-8b-instant", use_search: false, halt_on_error: false, enabled: true },
    { provider: "gemini", model: "gemini-2.5-flash-lite", use_search: true, halt_on_error: false, enabled: true },
    { provider: "workers", model: "@cf/meta/llama-3.2-3b-instruct", use_search: false, halt_on_error: false, enabled: true },
  ],
  exercise: [
    { provider: "gemini", model: "gemini-2.5-flash", use_search: true, halt_on_error: false, enabled: true },
    { provider: "workers", model: "@cf/qwen/qwen2.5-coder-32b-instruct", use_search: false, halt_on_error: false, enabled: true },
    { provider: "groq", model: "openai/gpt-oss-120b", use_search: false, halt_on_error: false, enabled: true },
  ],
  assistant: [
    { provider: "gemini", model: "gemini-2.5-flash-lite", use_search: true, halt_on_error: false, enabled: true },
    { provider: "groq", model: "llama-3.3-70b-versatile", use_search: false, halt_on_error: false, enabled: true },
    { provider: "workers", model: "@cf/meta/llama-3.3-70b-instruct-fp8-fastest", use_search: false, halt_on_error: false, enabled: true },
  ],
};

const catalogs = {};   // provider → { blurb, models: [{id,label,description,cost,quality}] }
const savedPlans = {}; // context → plan|null (null = using defaults)

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

async function api(path, options = {}) {
  const res = await authedFetch(path, options);
  const payload = await res.json().catch(() => ({}));
  const data = payload?.resp ?? payload;
  if (!res.ok || data?.error) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

async function loadCatalogs() {
  await Promise.all(["gemini", "groq", "workers"].map(async (p) => {
    try {
      catalogs[p] = await api(`/api/settings/ai-models?provider=${p}`);
    } catch {
      catalogs[p] = { ok: false, models: [], blurb: "" };
    }
  }));
}

async function loadPlans() {
  try {
    const data = await api("/api/settings/workspace", { method: "GET" });
    for (const ctx of CONTEXTS) {
      const entry = data?.prefs?.[`ai.${ctx.key}`];
      const plan = entry?.value;
      savedPlans[ctx.key] = plan?.providers?.length ? plan : null;
    }
  } catch {
    for (const ctx of CONTEXTS) savedPlans[ctx.key] = null;
  }
}

// Working plan per context — the SAME object is mutated by the UI and sent
// on save, so edits are never lost between renders.
function currentPlan(ctxKey) {
  if (!savedPlans[ctxKey]) {
    savedPlans[ctxKey] = { providers: JSON.parse(JSON.stringify(DEFAULT_PLANS[ctxKey])) };
  }
  return savedPlans[ctxKey];
}

function providerRow(ctxKey, entry, index, plan) {
  const row = el("div", "aip-row");
  row.dataset.index = String(index);

  const head = el("div", "aip-row-head");
  const pos = el("span", "aip-pos", `${index + 1}.`);
  const name = el("span", "aip-name", PROVIDER_LABELS[entry.provider] || entry.provider);
  head.append(pos, name);

  const nav = el("span", "aip-nav");
  const up = el("button", "aip-move", ""); up.type = "button"; up.title = "Monter"; up.innerHTML = uiIcon("chevron-up", 13);
  const down = el("button", "aip-move", ""); down.type = "button"; down.title = "Descendre"; down.innerHTML = uiIcon("chevron-down", 13);
  up.disabled = index === 0;
  down.disabled = index === plan.providers.length - 1;
  up.addEventListener("click", () => { moveProvider(ctxKey, index, -1); });
  down.addEventListener("click", () => { moveProvider(ctxKey, index, 1); });
  nav.append(up, down);
  head.append(nav);
  row.append(head);

  const body = el("div", "aip-row-body");

  // Model select
  const cat = catalogs[entry.provider] || { models: [] };
  const select = el("select", "field-input aip-model");
  const known = new Set(cat.models.map((m) => m.id));
  if (entry.model && !known.has(entry.model)) {
    const opt = el("option", "", entry.model);
    opt.value = entry.model;
    select.append(opt);
  }
  for (const m of cat.models) {
    const opt = el("option", "", `${m.label}${m.cost ? ` · ${m.cost}` : ""}`);
    opt.value = m.id;
    opt.title = [m.description, m.quality ? `Qualité : ${m.quality}` : ""].filter(Boolean).join(" — ");
    select.append(opt);
  }
  select.value = entry.model || "";
  select.addEventListener("change", () => { entry.model = select.value; });
  body.append(select);

  // Toggles
  const flags = el("div", "aip-flags");
  const mkFlag = (label, key, title) => {
    const lab = el("label", "aip-flag");
    const cb = el("input");
    cb.type = "checkbox";
    cb.checked = !!entry[key];
    cb.title = title;
    cb.addEventListener("change", () => { entry[key] = cb.checked; });
    lab.append(cb, el("span", "", label));
    return lab;
  };
  flags.append(
    mkFlag("AI Search", "use_search", "Injecter du contexte AI Search avant l'appel"),
    mkFlag("Bloquer si échec", "halt_on_error", "Si ce provider échoue, ne pas essayer les suivants"),
    mkFlag("Désactivé", "_disabled", "Ignorer ce provider pour ce contexte"),
  );
  // _disabled maps to enabled=false
  flags.lastChild.querySelector("input").addEventListener("change", (e) => {
    entry.enabled = !e.target.checked;
    e.target.checked = !entry.enabled;
  });
  const enabledFlag = flags.lastChild.querySelector("input");
  enabledFlag.checked = entry.enabled === false;
  body.append(flags);

  const remove = el("button", "aip-remove", "");
  remove.innerHTML = uiIcon("x", 12);
  remove.type = "button";
  remove.title = "Retirer ce provider";
  remove.addEventListener("click", () => {
    plan.providers.splice(index, 1);
    renderContext(ctxKey);
  });
  body.append(remove);

  row.append(body);
  return row;
}

function moveProvider(ctxKey, index, dir) {
  const plan = currentPlan(ctxKey);
  const j = index + dir;
  if (j < 0 || j >= plan.providers.length) return;
  [plan.providers[index], plan.providers[j]] = [plan.providers[j], plan.providers[index]];
  savedPlans[ctxKey] = plan;
  renderContext(ctxKey);
}

function renderContext(ctxKey) {
  const card = document.getElementById(`aip-${ctxKey}`);
  if (!card) return;
  const plan = currentPlan(ctxKey);
  const list = card.querySelector(".aip-list");
  list.innerHTML = "";
  plan.providers.forEach((entry, i) => list.append(providerRow(ctxKey, entry, i, plan)));

  // Add-provider buttons for providers not yet in the plan
  const addWrap = card.querySelector(".aip-add");
  addWrap.innerHTML = "";
  for (const p of ["gemini", "groq", "workers"]) {
    if (plan.providers.some((e) => e.provider === p)) continue;
    const btn = el("button", "button secondary aip-add-btn", `+ ${PROVIDER_LABELS[p]}`);
    btn.type = "button";
    btn.addEventListener("click", () => {
      const cat = catalogs[p] || {};
      const first = cat.models?.[0]?.id || DEFAULT_PLANS[ctxKey].find((d) => d.provider === p)?.model || "";
      plan.providers.push({ provider: p, model: first, use_search: false, halt_on_error: false, enabled: true });
      savedPlans[ctxKey] = plan;
      renderContext(ctxKey);
    });
    addWrap.append(btn);
  }
}

function renderAll() {
  const root = document.getElementById("aiPrefsRoot");
  if (!root) return;
  root.innerHTML = "";
  for (const ctx of CONTEXTS) {
    const card = el("article", "settings-panel bento-block aip-card");
    card.id = `aip-${ctx.key}`;
    const head = el("div", "aip-card-head");
    head.append(el("h3", "aip-card-title", ctx.label), el("span", "aip-card-hint", ctx.hint));
    card.append(head);
    card.append(el("div", "aip-list"));
    const addWrap = el("div", "aip-add");
    card.append(addWrap);
    const foot = el("div", "aip-foot");
    const saveBtn = el("button", "button primary", "Enregistrer");
    saveBtn.type = "button";
    saveBtn.addEventListener("click", async () => {
      saveBtn.disabled = true;
      saveBtn.textContent = "Enregistrement…";
      try {
        const plan = currentPlan(ctx.key);
        await api("/api/settings/workspace", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ setting: `ai.${ctx.key}`, value: plan }),
        });
        savedPlans[ctx.key] = plan;
        saveBtn.textContent = "Enregistré";
      } catch (e) {
        saveBtn.textContent = `Échec : ${e?.message || e}`;
      }
      setTimeout(() => { saveBtn.disabled = false; saveBtn.textContent = "Enregistrer"; }, 1800);
    });
    const resetBtn = el("button", "button secondary", "Réinitialiser");
    resetBtn.type = "button";
    resetBtn.addEventListener("click", async () => {
      resetBtn.disabled = true;
      try {
        await api("/api/settings/workspace", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ setting: `ai.${ctx.key}` }),
        });
        savedPlans[ctx.key] = null;
        renderContext(ctx.key);
      } catch { /* keep current */ }
      resetBtn.disabled = false;
    });
    const status = el("span", "aip-status");
    foot.append(saveBtn, resetBtn, status);
    card.append(foot);
    root.append(card);
  }
  for (const ctx of CONTEXTS) renderContext(ctx.key);
}

export async function initAiPrefs() {
  const root = document.getElementById("aiPrefsRoot");
  if (!root) return;
  try {
    await Promise.all([loadCatalogs(), loadPlans()]);
    renderAll();
  } catch (e) {
    root.innerHTML = "";
    root.append(el("p", "state-msg", `Impossible de charger les préférences IA : ${e?.message || e}`));
  }
}
