import { authedFetch } from "/lib/auth.js";

export const providerNames = {
  gemini:"Gemini", groq:"Groq", hackclub:"Hack Club AI", workers:"Workers AI",
  openrouter:"OpenRouter", openai:"OpenAI · GPT", anthropic:"Anthropic · Claude",
};

// Machine codes such as "service_unavailable" are not meant for people.
function readable(message, fallback) {
  return message && !/^[a-z0-9_]+$/.test(message) ? message : fallback;
}

export async function loadProviderDirectory() {
  const response = await authedFetch("/api/settings/ai-providers");
  const payload = await response.json().catch(() => null);
  const data = payload?.resp ?? payload;
  if (!response.ok || !Array.isArray(data?.providers)) throw new Error(readable(data?.error, "Fournisseurs IA indisponibles"));
  return data.providers;
}

export async function loadCatalog(provider) {
  const response = await authedFetch("/api/settings/ai-models?"+new URLSearchParams({provider}));
  const payload = await response.json().catch(() => null);
  const data = payload?.resp ?? payload;
  const models = Array.isArray(data?.models) ? data.models : [];
  // A saved list can come with a warning: it is still usable.
  if (!response.ok || !data || (!models.length && (data.error || data.ok === false))) {
    throw new Error(readable(data?.error, "Catalogue indisponible pour le moment"));
  }
  return models;
}

// Requests are shared across repeated choices in the four preferences cards.
// A late response must never replace a newer selection.
const pending = new Map();
const selections = new WeakMap();
export async function showQuota(target, provider, model) {
  const ticket = {};
  selections.set(target, ticket);
  target.replaceChildren();
  if (!model || !provider) return;
  if (model.limitSummary) {
    const limits = document.createElement("strong");
    limits.textContent = model.limitSummary;
    target.append(limits);
  }
  const status = document.createElement("span");
  status.textContent = "Lecture des quotas…";
  target.append(status);
  const query = new URLSearchParams({provider, model:model.nativeId || model.id}).toString();
  if (!pending.has(query)) {
    const request = authedFetch("/api/ai/quota?"+query)
      .then(async res => res.ok ? res.json() : null)
      .catch(() => null).finally(() => pending.delete(query));
    pending.set(query, request);
  }
  const payload = await pending.get(query);
  if (selections.get(target) !== ticket) return;
  const data = payload?.resp ?? payload;
  status.textContent = data?.quotaSummary || "Quotas indisponibles";
  if (data?.observedAt && data?.rates?.length) {
    const note = document.createElement("small");
    note.textContent = "Observation à "+new Date(data.observedAt).toLocaleTimeString("fr-FR");
    target.append(note);
  }
}
