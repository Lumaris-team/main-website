import { showQuota } from "/lib/ai-models.js";
import { authedFetch } from "/lib/auth.js";
import { lumarisConfirm } from "/lib/dialog.js";
import { logError, errMsg } from "/lib/log.js";
import { loadIcons } from "/lib/icons.js";
import "/lib/select.js"; // Lumaris dropdowns for native <select>
import { bindAiCopyControls, copyAiText, renderAiMarkup } from "../workspace/ai-markup.js";
import { initAiMath } from "../workspace/ai-math.js";

const AI_BASE = "/api/ai";
const CHAT_PREFERENCES_KEY = "lumaris.ai.chat.preferences.v1";
const DEFAULT_CHAT_PREFERENCES = Object.freeze({
  style: "balanced",
  detail: "balanced",
  language: "auto",
  presentation: "structured",
  customInstructions: "",
});

const state = {
  models: [],
  categorizedModels: {},
  currentSection: "ai",
  loading: false,
  selectedCategory: "basic",
  selectedCompany: null,
  selectedModel: null,
  conversationId: null,
  conversationName: null,
  abort: null,
  isNewConversation: true,
  selectorVisible: true,
  conversationsOffset: 0,
  messagesOffset: 0,
  currentConversationModel: null,
  chatPreferences: { ...DEFAULT_CHAT_PREFERENCES },
};

// Mapping from frontend category names to backend category names
const CATEGORY_ALIASES = {
  "ai": "basic",
  "search-web": "search_web",
  "reasoning": "reasonning",
  "pictures": "pictures",
};

/* ===================== API ===================== */
async function aiGet(sub, customName = null) {
  const requestName = customName || `AI GET ${sub}`;
  const res = await authedFetch(`${AI_BASE}/${sub}`, {
    method: "GET",
    headers: {
      Accept: "application/json",
      "X-Request-Name": requestName,
    },
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("Réponse API invalide");
  }
  if (!res.ok || json?.error) {
    throw new Error(json?.error || `HTTP ${res.status}`);
  }
  const data = json && Object.prototype.hasOwnProperty.call(json, "resp")
    ? json.resp
    : json;
  if (data?.error) {
    throw new Error(data.error);
  }
  return data;
}

async function aiPost(sub, body, customName = null, signal = null) {
  const requestName = customName || `AI POST ${sub}`;
  const res = await authedFetch(`${AI_BASE}/${sub}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Request-Name": requestName,
    },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("Réponse API invalide");
  }
  if (!res.ok || json?.error) throw new Error(json?.error || `HTTP ${res.status}`);
  const data = json && Object.prototype.hasOwnProperty.call(json, "resp") ? json.resp : json;
  if (data?.error) throw new Error(data.error);
  return data;
}

/* ===================== MODELS ===================== */
const categoryModels = () => state.categorizedModels[state.selectedCategory] || [];
function updateQuota() {
  const item = categoryModels().find(m => m.id === state.selectedModel);
  showQuota(document.getElementById("consumption-display"), item?.provider, item);
  updateModelSummary();
}

function updateModelSummary() {
  const categorySelect = document.getElementById("category-select");
  const categoryLabel = document.getElementById("ai-category-label");
  const modelLabel = document.getElementById("ai-selected-model");
  if (!categorySelect || !categoryLabel || !modelLabel) return;
  categoryLabel.textContent = categorySelect.selectedOptions[0]?.textContent?.split(" · ")[0] || "Discussion";
  const item = categoryModels().find(model => model.id === state.selectedModel);
  modelLabel.textContent = item ? `${item.brand} · ${item.name}` : "Choisis un modèle";
  document.querySelector(".ai-app")?.setAttribute("data-category", state.selectedCategory);
}

function setAiView(view, title, description = "") {
  const app = document.querySelector(".ai-app");
  const heading = document.getElementById("ai-conversation-title");
  if (app) app.dataset.view = view;
  if (heading) {
    heading.textContent = title;
    heading.title = title;
  }
  if (description) app?.setAttribute("aria-description", description);
  else app?.removeAttribute("aria-description");
}

function viewHeading(title, description) {
  return `<div class="ai-view-title"><h2>${escapeHtml(title)}</h2><p>${escapeHtml(description)}</p></div>`;
}

function formatConversationDate(value) {
  const timestamp = typeof value === "number" && value > 0 && value < 1e12 ? value * 1000 : value;
  const date = new Date(timestamp || "");
  if (Number.isNaN(date.getTime())) return "Date inconnue";
  return date.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
}

function fillSelect(id, entries, value) {
  const select = document.getElementById(id);
  select.replaceChildren(...entries.map(([key, text]) => new Option(text, key)));
  select.disabled = !entries.length;
  if (!entries.length) select.append(new Option("Indisponible", ""));
  if (entries.some(([key]) => key === value)) select.value = value;
  return select.value || null;
}

function populateModels() {
  const items = categoryModels().filter(m => m.brand === state.selectedCompany);
  state.selectedModel = fillSelect("model-select", items.map(m => [m.id, m.name]), state.selectedModel);
  updateQuota();
}

function populateCompanies() {
  const companies = [...new Set(categoryModels().map(m => m.brand))];
  state.selectedCompany = fillSelect("company-select", companies.map(name => [name, name]), state.selectedCompany);
  populateModels();
}

function setupModelSelectors() {
  document.getElementById("category-select").onchange = e => {
    state.selectedCategory = e.target.value;
    populateCompanies();
  };
  document.getElementById("company-select").onchange = e => {
    state.selectedCompany = e.target.value;
    populateModels();
  };
  document.getElementById("model-select").onchange = e => {
    state.selectedModel = e.target.value;
    updateQuota();
  };
}

function normalizedChatPreferences(value = {}) {
  const allowed = {
    style: ["balanced", "tutor", "step_by_step", "concise", "rigorous"],
    detail: ["balanced", "short", "detailed"],
    language: ["auto", "fr", "en"],
    presentation: ["structured", "simple"],
  };
  const result = {};
  for (const [key, values] of Object.entries(allowed)) {
    result[key] = values.includes(value?.[key]) ? value[key] : DEFAULT_CHAT_PREFERENCES[key];
  }
  result.customInstructions = String(value?.customInstructions || "").slice(0, 1600);
  return result;
}

function setupChatPreferences() {
  const fields = {
    style: document.getElementById("chat-style"),
    detail: document.getElementById("chat-detail"),
    language: document.getElementById("chat-language"),
    presentation: document.getElementById("chat-presentation"),
    customInstructions: document.getElementById("chat-custom-instructions"),
  };
  const panel = document.getElementById("chat-preferences-panel");
  const toggle = document.getElementById("chat-preferences-toggle");
  try {
    state.chatPreferences = normalizedChatPreferences(JSON.parse(localStorage.getItem(CHAT_PREFERENCES_KEY) || "{}"));
  } catch {
    state.chatPreferences = { ...DEFAULT_CHAT_PREFERENCES };
  }
  const syncFields = () => {
    for (const [key, input] of Object.entries(fields)) {
      if (input) input.value = state.chatPreferences[key];
    }
  };
  const save = () => {
    state.chatPreferences = normalizedChatPreferences(Object.fromEntries(
      Object.entries(fields).map(([key, input]) => [key, input?.value ?? ""]),
    ));
    try { localStorage.setItem(CHAT_PREFERENCES_KEY, JSON.stringify(state.chatPreferences)); } catch { /* local storage can be disabled */ }
  };
  syncFields();
  for (const input of Object.values(fields)) input?.addEventListener("input", save);
  for (const input of Object.values(fields)) input?.addEventListener("change", save);
  toggle?.addEventListener("click", () => {
    const opening = panel?.hidden ?? true;
    if (panel) panel.hidden = !opening;
    toggle.setAttribute("aria-expanded", String(opening));
  });
  document.getElementById("chat-preferences-reset")?.addEventListener("click", () => {
    state.chatPreferences = { ...DEFAULT_CHAT_PREFERENCES };
    syncFields();
    save();
  });
}

async function loadModels() {
  try {
    const data = await aiGet("categories");
    if (!data?.availableModels?.length) throw new Error("Liste des modèles indisponible");
    state.models = data.availableModels;
    state.categorizedModels = data.categorizedModels || {};
    for (const option of document.getElementById("category-select").options) {
      option.disabled = !state.categorizedModels[option.value]?.length;
    }
    if (!categoryModels().length) {
      state.selectedCategory = state.models[0].categories[0];
      document.getElementById("category-select").value = state.selectedCategory;
    }
    populateCompanies();
  } catch {
    state.categorizedModels = {};
    populateCompanies();
    showError("Modèles indisponibles. Vérifiez vos clés dans les réglages puis actualisez.");
  }
}

/* ===================== CONVERSATIONS ===================== */
async function loadConversations(offset = 0, limit = 100) {
  try {
    const url = `conversations?offset=${offset}&limit=${limit}`;
    const data = await aiGet(url);
    return {
      conversations: data.conversations || [],
      hasMore: data.hasMore || false,
      error: data.error
    };
  } catch (error) {
    return { conversations: [], hasMore: false, error: error.message };
  }
}

async function loadLimits() {
  try {
    const data = await aiGet("limits", "Load Limits");
    return data;
  } catch (error) {
    return null;
  }
}

const SEND_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
const STOP_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';

function updateSubmitButton() {
  const btn = document.getElementById("prompt-submit");
  if (!btn) return;
  btn.innerHTML = state.loading ? STOP_ICON : SEND_ICON;
  btn.setAttribute("aria-label", state.loading ? "Arrêter la réponse" : "Envoyer");
  btn.classList.toggle("is-stop", !!state.loading);
  btn.disabled = false;
}

function setupPromptBar() {
  const promptInput = document.getElementById("prompt-input");
  const submitButton = document.getElementById("prompt-submit");
  const chatContainer = document.getElementById("chat-container");

  if (!promptInput || !submitButton) return;

  // Auto-resize textarea
  promptInput.addEventListener("input", () => {
    promptInput.style.height = "auto";
    promptInput.style.height = Math.min(promptInput.scrollHeight, 200) + "px";
  });

  // Submit on Enter (but Shift+Enter for new line)
  promptInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submitButton.click();
    }
  });

  submitButton.addEventListener("click", () => {
    // Une réponse est en cours → le bouton devient « stop ».
    if (state.loading) {
      state.abort?.abort();
      return;
    }
    const message = promptInput.value.trim();
    if (!message) return;
    if (!state.selectedModel) {
      showError("Choisissez un modèle disponible avant l’envoi.");
      return;
    }

    promptInput.value = "";
    promptInput.style.height = "auto";

    sendMessage(message);
  });

  chatContainer?.addEventListener("click", event => {
    const loadConversationButton = event.target.closest?.("[data-load-conv]");
    if (loadConversationButton) {
      event.preventDefault();
      loadConversation(loadConversationButton.dataset.loadConv);
      return;
    }
    const deleteConversationButton = event.target.closest?.("[data-delete-conv]");
    if (deleteConversationButton) {
      event.preventDefault();
      deleteConversation(deleteConversationButton.dataset.deleteConv);
      return;
    }
    const loadMoreConversationsButton = event.target.closest?.("#load-more-conversations");
    if (loadMoreConversationsButton) {
      event.preventDefault();
      loadMoreConversationsButton.disabled = true;
      showConversations(state.conversationsOffset + 100);
      return;
    }
    const loadMoreMessagesButton = event.target.closest?.("#load-more-messages");
    if (loadMoreMessagesButton) {
      event.preventDefault();
      loadMoreMessagesButton.disabled = true;
      loadConversation(state.conversationId, state.messagesOffset + 100, 100);
      return;
    }
    const suggestion = event.target.closest?.("[data-ai-prompt]");
    if (!suggestion) return;
    promptInput.value = suggestion.dataset.aiPrompt || "";
    promptInput.dispatchEvent(new Event("input", { bubbles: true }));
    promptInput.focus();
  });

  // Édition / annulation déléguées (les bulles sont re-rendues en innerHTML)
  bindAiCopyControls(chatContainer);
  chatContainer?.addEventListener("click", (e) => {
    const copyButton = e.target.closest?.("[data-copy-response]");
    if (copyButton) {
      e.preventDefault();
      const message = copyButton.closest(".chat-message");
      let text = "";
      try { text = decodeURIComponent(message?.dataset.msgText || ""); } catch { text = ""; }
      copyAiText(text).then((copied) => {
        copyButton.innerHTML = copied ? '<span aria-hidden="true">✓</span> Copié' : '<span aria-hidden="true">!</span> Échec';
        copyButton.setAttribute("aria-label", copied ? "Réponse copiée" : "Copie impossible");
        window.setTimeout(() => {
          if (!copyButton.isConnected) return;
          copyButton.innerHTML = '<span aria-hidden="true">⧉</span> Copier la réponse';
          copyButton.setAttribute("aria-label", "Copier la réponse");
        }, 1400);
      });
      return;
    }
    const editBtn = e.target.closest(".msg-edit");
    if (editBtn) { e.preventDefault(); startMessageEdit(editBtn.closest(".chat-message")); return; }
    const saveBtn = e.target.closest(".msg-edit-save");
    if (saveBtn) { e.preventDefault(); saveMessageEdit(saveBtn.closest(".chat-message")); return; }
    const cancelBtn = e.target.closest(".msg-edit-cancel");
    if (cancelBtn) { e.preventDefault(); cancelMessageEdit(cancelBtn.closest(".chat-message")); }
  });
}

// Heure de la réponse, révélée au survol en bas de la bulle.
function msgTimeHtml(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  if (isNaN(d.getTime())) return "";
  const full = d.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
  const hm = d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  return `<span class="msg-time" title="${escapeHtml(full)}">${hm}</span>`;
}

// Rend une bulle utilisateur avec ses métadonnées d'édition.
function userMessageHtml(text, ts) {
  return `
    <div class="chat-message user" data-msg-role="user" data-msg-text="${encodeURIComponent(text)}" data-msg-timestamp="${escapeHtml(ts || "")}">
      <div class="chat-message-body">
        <div class="chat-message-meta"><span class="chat-author">Toi</span></div>
        <div class="chat-bubble">${escapeHtml(text)}${msgTimeHtml(ts)}<button type="button" class="msg-edit" title="Modifier et renvoyer" aria-label="Modifier le message">✎</button></div>
      </div>
    </div>
  `;
}

let chatVersion = 0;
function switchView() {
  state.loading = false;
  state.lastAssistantResponse = null;
  state.abort?.abort();
  state.abort = null;
  updateSubmitButton();
  return ++chatVersion;
}

async function sendMessage(message) {
  setAiView("chat", state.conversationName || "Nouvelle conversation");
  const version = chatVersion;
  const chatContainer = document.getElementById("chat-container");
  if (!chatContainer) return;

  state.loading = true;
  state.abort = new AbortController();
  updateSubmitButton();
  chatContainer.querySelector(".ai-welcome")?.remove();
  // Add user message
  chatContainer.insertAdjacentHTML("beforeend", userMessageHtml(message, new Date().toISOString()));
  const userMsgEl = chatContainer.lastElementChild;

  // Add loading message
  const loadingHtml = `
    <div class="chat-message ai loading">
      <div class="chat-avatar" aria-hidden="true">✦</div>
      <div class="chat-message-body">
        <div class="chat-message-meta"><span class="chat-author">Lumaris</span><span class="chat-thinking">Réfléchit</span></div>
        <div class="chat-bubble" role="status" aria-label="Réponse en préparation">
          <div class="loading-dots" aria-hidden="true"><i></i><i></i><i></i></div>
        </div>
      </div>
    </div>
  `;
  chatContainer.insertAdjacentHTML("beforeend", loadingHtml);
  scrollChatToBottom(chatContainer);

  try {
    const category = CATEGORY_ALIASES[state.selectedCategory] || state.selectedCategory;
    
    const modelId = state.selectedModel;
    const response = await aiPost("chat", {
      prompt: message,
      model: modelId,
      category,
      conversationId: state.conversationId || null,
      conversationName: state.conversationName || null,
      assistantResponse: state.lastAssistantResponse || null,
      preferences: state.chatPreferences,
    }, null, state.abort?.signal);

    if (version !== chatVersion) return;
    // Remove loading message
    const loadingMessage = chatContainer.querySelector(".chat-message.loading");
    if (loadingMessage) {
      loadingMessage.remove();
    }

    // Extract the actual result from the response structure
    // aiPost already unwraps .resp if present
    const result = response?.result || response;
    
    // Always send conversation ID and name in subsequent requests
    // These might be at the top level or inside result
    const conversationId = response?.conversationId || result?.conversationId;
    const conversationName = response?.conversationName || result?.conversationName;
    
    if (conversationId) {
      state.conversationId = conversationId;
    }
    if (conversationName) {
      state.conversationName = conversationName;
      setAiView("chat", conversationName);
    }

    if (result && result.response) {
      displayAIMessage(result.response, new Date().toISOString());
      
      // Store the assistant response to be saved with the next user message
      state.lastAssistantResponse = result.response;
      
      // If this was a new conversation, hide selector after first message
      if (result.isNewConversation) {
        state.selectorVisible = false;
        updateSelectorVisibility();
      }
    } else {

      const errorMsg = response?.error || "Ce modèle ne peut pas traiter cette demande";
      showError(errorMsg);
    }
  } catch (error) {
    logError("ai.message.send_failed", { error: errMsg(error) });

    const interrupted = error?.name === "AbortError" || state.abort?.signal?.aborted;
    if (version !== chatVersion && !interrupted) return;

    // Remove loading message
    const loadingMessage = chatContainer.querySelector(".chat-message.loading");
    if (loadingMessage) {
      loadingMessage.remove();
    }

    if (interrupted) {
      if (version !== chatVersion) return;
      // Stop demandé : on tronque l'échange côté serveur (le message user
      // est déjà journalisé quand une conversation existe), puis on retire
      // systématiquement la bulle optimiste pour éviter un doublon au renvoi.
      const convId = state.conversationId;
      if (convId) {
        aiPost(`conversations/${convId}/truncate`, { role: "user", content: message })
          .catch(() => {});
      }
      if (userMsgEl) {
        let n = userMsgEl;
        while (n) { const next = n.nextElementSibling; n.remove(); n = next; }
      }
      const promptInput = document.getElementById("prompt-input");
      if (promptInput) { promptInput.value = message; promptInput.style.height = "auto"; promptInput.focus(); }
      chatContainer.insertAdjacentHTML("beforeend",
        `<div class="chat-message ai is-interrupted"><div class="chat-avatar" aria-hidden="true">✦</div><div class="chat-message-body"><div class="chat-message-meta"><span class="chat-author">Lumaris</span><span class="chat-thinking">Interrompu</span></div><div class="chat-bubble">La réponse a été arrêtée. Ton message est prêt à être modifié ou renvoyé.</div></div></div>`);
    } else {
      // Determine error type and show appropriate message
      let errorMsg = "Problème réseau - veuillez réessayer";
      if (error.message && error.message.includes("fetch")) {
        errorMsg = "Problème réseau - vérifiez votre connexion";
      } else if (error.message && error.message.includes("timeout")) {
        errorMsg = "Délai d'attente dépassé - veuillez réessayer";
      } else if (error.message) {
        errorMsg = error.message;
      }
      
      showError(errorMsg);
    }
  } finally {
    if (version === chatVersion || state.abort?.signal?.aborted) {
      state.loading = false;
      state.abort = null;
      updateSubmitButton();
      updateQuota();
    }
  }
}

function displayAIMessage(content, ts) {
  const chatContainer = document.getElementById("chat-container");
  if (!chatContainer) return;

  chatContainer.insertAdjacentHTML("beforeend", assistantMessageHtml(content, ts));
  scrollChatToBottom(chatContainer);
}

function scrollChatToBottom(container, behavior = "smooth") {
  requestAnimationFrame(() => container.scrollTo({ top: container.scrollHeight, behavior }));
}

function assistantMessageHtml(content, ts) {
  const text = String(content ?? "");
  const isImage = text.startsWith("data:image/");
  const messageContent = isImage
    ? `<img src="${escapeHtml(text)}" alt="Image générée" class="ai-generated-image">`
    : formatMessage(text);
  const copyAction = isImage ? "" : `<button type="button" class="ai-copy-response" data-copy-response aria-label="Copier la réponse"><span aria-hidden="true">⧉</span> Copier la réponse</button>`;
  const encodedText = isImage ? "" : encodeURIComponent(text);
  const model = categoryModels().find(item => item.id === state.selectedModel);
  const modelName = model ? `${model.brand} · ${model.name}` : "Assistant IA";
  return `
    <div class="chat-message ai" data-msg-role="assistant" data-msg-text="${encodedText}">
      <div class="chat-avatar" aria-hidden="true">✦</div>
      <div class="chat-message-body">
        <div class="chat-message-meta"><span class="chat-author">Lumaris</span><span class="chat-model-tag">${escapeHtml(modelName)}</span></div>
        <div class="chat-bubble"><div class="ai-message-content">${messageContent}</div>
          <div class="ai-message-footer">${copyAction}${msgTimeHtml(ts)}</div>
        </div>
      </div>
    </div>`;
}

/* ===================== ÉDITION DE MESSAGE ===================== */
// Modifier un prompt renvoie le message édité après avoir tronqué la
// conversation à partir de lui (message + tout ce qui suit supprimés).

function startMessageEdit(msgEl) {
  if (!msgEl || state.loading || msgEl.querySelector(".msg-edit-input")) return;
  const text = decodeURIComponent(msgEl.dataset.msgText || "");
  const bubble = msgEl.querySelector(".chat-bubble");
  if (!bubble) return;
  bubble.innerHTML = `
    <textarea class="msg-edit-input" rows="3">${escapeHtml(text)}</textarea>
    <div class="msg-edit-actions">
      <button type="button" class="msg-edit-save">Envoyer</button>
      <button type="button" class="msg-edit-cancel">Annuler</button>
    </div>`;
  const ta = bubble.querySelector(".msg-edit-input");
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}

function cancelMessageEdit(msgEl) {
  if (!msgEl) return;
  const text = decodeURIComponent(msgEl.dataset.msgText || "");
  msgEl.outerHTML = userMessageHtml(text, msgEl.dataset.msgTimestamp);
}

async function saveMessageEdit(msgEl) {
  if (!msgEl || state.loading) return;
  const input = msgEl.querySelector(".msg-edit-input");
  const newText = input?.value.trim();
  if (!newText) { cancelMessageEdit(msgEl); return; }
  const original = decodeURIComponent(msgEl.dataset.msgText || "");
  if (newText === original) { cancelMessageEdit(msgEl); return; }
  if (!state.conversationId) { showError("Conversation non enregistrée — impossible de modifier."); return; }

  const saveBtn = msgEl.querySelector(".msg-edit-save");
  if (saveBtn) saveBtn.disabled = true;
  try {
    // Tronque côté serveur : ce prompt + toutes les réponses/prompts suivants.
    await aiPost(`conversations/${state.conversationId}/truncate`, { role: "user", content: original });
  } catch {
    showError("Modification impossible — réessayez.");
    if (saveBtn) saveBtn.disabled = false;
    return;
  }

  // Retire ce message et tout ce qui suit dans le DOM, puis renvoie.
  let n = msgEl;
  while (n) { const next = n.nextElementSibling; n.remove(); n = next; }
  state.lastAssistantResponse = null;
  sendMessage(newText);
}

function formatMessage(content) {
  return renderAiMarkup(content);
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML.replaceAll('"', "&quot;");
}

function showError(message) {
  const chatContainer = document.getElementById("chat-container");
  if (!chatContainer) return;

  chatContainer.querySelector(".ai-welcome")?.remove();
  const errorHtml = `
    <div class="chat-message ai is-error">
      <div class="chat-avatar" aria-hidden="true">!</div>
      <div class="chat-message-body">
        <div class="chat-message-meta"><span class="chat-author">Lumaris</span><span class="chat-thinking">Erreur</span></div>
        <div class="chat-bubble">${escapeHtml(message)}</div>
      </div>
    </div>
  `;
  chatContainer.insertAdjacentHTML("beforeend", errorHtml);
  scrollChatToBottom(chatContainer);
}

function renderWelcome() {
  const chatContainer = document.getElementById("chat-container");
  if (!chatContainer) return;
  const welcome = document.createElement("section");
  welcome.className = "ai-welcome";
  welcome.innerHTML = `
    <div class="ai-welcome-mark" aria-hidden="true"><span data-icon="https://shared-assets.lumaris.fr.eu.org/icons/sparkles.svg"></span></div>
    <span class="ai-eyebrow">TON ESPACE DE CONVERSATION</span>
    <h2>Qu’est-ce qu’on explore&nbsp;?</h2>
    <p>Pose une question, partage une idée ou demande une explication. On avance ensemble, à ton rythme.</p>
    <div class="ai-suggestions" aria-label="Idées pour démarrer"></div>
  `;
  const ideas = [
    ["✧", "Explique-moi une notion", "Explique-moi les dérivées avec un exemple simple."],
    ["≡", "Structure mes idées", "Aide-moi à structurer mes idées pour un exposé."],
    ["?", "Fais-moi réviser", "Pose-moi cinq questions pour réviser un cours."],
    ["↗", "Résume un texte", "Aide-moi à résumer un texte en points clés."],
  ];
  const suggestions = welcome.querySelector(".ai-suggestions");
  for (const [icon, title, prompt] of ideas) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ai-suggestion";
    button.dataset.aiPrompt = prompt;
    button.innerHTML = `<span class="ai-suggestion-icon" aria-hidden="true">${icon}</span><span>${title}</span><span class="ai-suggestion-arrow" aria-hidden="true">↗</span>`;
    suggestions.append(button);
  }
  chatContainer.replaceChildren(welcome);
  loadIcons(welcome);
}

/* ===================== SIDEBAR BUTTONS ===================== */
function setupSidebarButtons() {
  const newConversationBtn = document.getElementById("new-conversation-btn");
  const conversationsBtn = document.getElementById("conversations-btn");
  const toggleSelectorBtn = document.getElementById("toggle-selector-btn");
  const limitsBtn = document.getElementById("limits-btn");

  const allButtons = document.querySelectorAll(".ai-nav");

  function setActiveButton(activeBtn) {
    // Don't deactivate other buttons when toggle-selector is clicked (it's independent)
    if (activeBtn === toggleSelectorBtn) {
      if (activeBtn) activeBtn.classList.toggle("active");
      return;
    }

    allButtons.forEach(btn => {
      if (btn !== activeBtn && btn !== toggleSelectorBtn) {
        btn.classList.remove("active");
      }
    });

    if (activeBtn) {
      activeBtn.classList.add("active");
    }
  }

  if (newConversationBtn) {
    newConversationBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      setActiveButton(newConversationBtn);
      startNewConversation();
    });
  }

  if (conversationsBtn) {
    conversationsBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      setActiveButton(conversationsBtn);
      showConversations();
    });
  }

  if (toggleSelectorBtn) {
    toggleSelectorBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      setActiveButton(toggleSelectorBtn);
      toggleSelector();
    });
  }

  if (limitsBtn) {
    limitsBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      setActiveButton(limitsBtn);
      showLimits();
    });
  }
}

function toggleSelector() {
  state.selectorVisible = !state.selectorVisible;

  // Show toggle-selector button and sync active state
  const toggleSelectorBtn = document.getElementById("toggle-selector-btn");
  if (toggleSelectorBtn) {
    toggleSelectorBtn.style.display = "flex";
    // Sync active state with visibility (active when visible)
    if (state.selectorVisible) {
      toggleSelectorBtn.classList.add("active");
      toggleSelectorBtn.style.opacity = "1";
    } else {
      toggleSelectorBtn.classList.remove("active");
      toggleSelectorBtn.style.opacity = "0.5";
    }
  }

  updateSelectorVisibility();
}

function updateSelectorVisibility() {
  const selectorBar = document.getElementById("selector-bar");
  const toggleSelectorBtn = document.getElementById("toggle-selector-btn");
  const preferencesPanel = document.getElementById("chat-preferences-panel");
  const preferencesToggle = document.getElementById("chat-preferences-toggle");

  if (selectorBar) selectorBar.style.display = state.selectorVisible ? "flex" : "none";
  if (toggleSelectorBtn) {
    toggleSelectorBtn.setAttribute("aria-expanded", String(state.selectorVisible));
    toggleSelectorBtn.classList.toggle("active", state.selectorVisible);
    toggleSelectorBtn.style.opacity = state.selectorVisible ? "1" : "0.72";
  }

  // The preferences panel lives inside the model panel. Keep its accessibility
  // state in sync when the whole parent panel is hidden by a navigation action.
  if (!state.selectorVisible && preferencesPanel && !preferencesPanel.hidden) {
    preferencesPanel.hidden = true;
    preferencesToggle?.setAttribute("aria-expanded", "false");
  }
}

function setActiveNavigation(activeButtonId) {
  document.getElementById("new-conversation-btn")?.classList.toggle("active", activeButtonId === "new-conversation-btn");
  document.querySelectorAll(".ai-nav").forEach(button => {
    const active = button.id === activeButtonId;
    button.classList.toggle("active", active);
    if (active && activeButtonId !== "new-conversation-btn") button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
}

function startNewConversation() {
  switchView();
  setActiveNavigation("new-conversation-btn");
  state.conversationId = null;
  state.conversationName = null;
  state.isNewConversation = true;
  state.currentConversationModel = null;
  state.messagesOffset = 0;

  const chatContainer = document.getElementById("chat-container");
  if (!chatContainer) return;

  setAiView("chat", "Nouvelle conversation");

  renderWelcome();

  // Show selector when starting new conversation
  state.selectorVisible = true;
  updateSelectorVisibility();

  // Show and activate toggle-selector button (since selector is visible)
  const toggleSelectorBtn = document.getElementById("toggle-selector-btn");
  if (toggleSelectorBtn) {
    toggleSelectorBtn.style.display = "flex";
    toggleSelectorBtn.classList.add("active");
    toggleSelectorBtn.setAttribute("aria-expanded", "true");
    toggleSelectorBtn.style.opacity = "1";
  }

  // Show prompt bar
  const promptBar = document.querySelector(".ai-composer-wrap");
  if (promptBar) {
    promptBar.style.display = "flex";
  }
}

async function showConversations(offset = 0) {
  const version = switchView();
  setActiveNavigation("conversations-btn");
  setAiView("history", "Historique des conversations", "Conversations enregistrées dans ton espace Lumaris.");
  // Hide selector when showing conversations
  state.selectorVisible = false;
  updateSelectorVisibility();

  // Hide toggle-selector button when showing conversations
  const toggleSelectorBtn = document.getElementById("toggle-selector-btn");
  if (toggleSelectorBtn) {
    toggleSelectorBtn.style.display = "none";
    toggleSelectorBtn.setAttribute("aria-expanded", "false");
  }

  // Hide prompt bar when showing conversations
  const promptBar = document.querySelector(".ai-composer-wrap");
  if (promptBar) {
    promptBar.style.display = "none";
  }

  const chatContainer = document.getElementById("chat-container");
  if (!chatContainer) return;

  // If this is the first load, clear and show loading
  if (offset === 0) {
    state.conversationsOffset = 0;
    chatContainer.innerHTML = `${viewHeading("Tes conversations", "Reprends une discussion ou supprime celles dont tu n’as plus besoin.")}<p class="state-msg ai-loading-state">Chargement des conversations…</p>`;
  }

  // Load conversations in background with custom request name
  const url = `conversations?offset=${offset}&limit=100`;
  const data = await aiGet(url, "List Conversations").catch(e => ({error:e.message}));
  if (version !== chatVersion) return;
  const conversations = data.conversations || [];
  const hasMore = data.hasMore || false;
  const error = data.error;

  // Clear loading message if first load
  if (offset === 0) {
    chatContainer.innerHTML = viewHeading("Tes conversations", "Reprends une discussion ou supprime celles dont tu n’as plus besoin.");
  }

  if (error) {
    if (offset === 0) chatContainer.innerHTML += `<p class="state-msg is-error">Erreur lors du chargement des conversations : ${escapeHtml(error)}</p>`;
    else {
      const button = document.getElementById("load-more-conversations");
      if (button) {
        button.disabled = false;
        button.textContent = "Réessayer";
      }
    }
    return;
  }
  state.conversationsOffset = offset;

  if (!conversations || conversations.length === 0) {
    if (offset === 0) {
      chatContainer.innerHTML = `${viewHeading("Tes conversations", "Reprends une discussion ou supprime celles dont tu n’as plus besoin.")}<p class="state-msg">Aucune conversation enregistrée pour le moment.</p>`;
    } else {
      // Page vide au-delà de la fin : retire le bouton pour ne pas boucler.
      document.getElementById("load-more-conversations")?.remove();
    }
    return;
  }

  // Display conversations as rows
  const conversationsHtml = conversations.map(conv => `
    <div class="conversation-row">
      <div class="conversation-info">
        <strong class="conversation-title">${escapeHtml(conv.name || "Sans titre")}</strong>
        <span class="conversation-date">${formatConversationDate(conv.lastPromptDate)}</span>
      </div>
      <div class="conversation-actions">
        <button type="button" class="conversation-btn load-btn" data-load-conv="${escapeHtml(conv.id)}" aria-label="Ouvrir ${escapeHtml(conv.name || "Sans titre")}">
          Ouvrir
        </button>
        <button type="button" class="conversation-btn delete-btn" data-delete-conv="${escapeHtml(conv.id)}" aria-label="Supprimer ${escapeHtml(conv.name || "Sans titre")}">
          Supprimer
        </button>
      </div>
    </div>
  `).join("");

  chatContainer.insertAdjacentHTML("beforeend", conversationsHtml);

  // Add "Load more" button if there are more conversations
  if (hasMore) {
    const loadMoreBtn = document.getElementById("load-more-conversations");
    if (!loadMoreBtn) {
      const loadMoreHtml = `<button type="button" class="ai-load-more" id="load-more-conversations">Afficher les conversations précédentes</button>`;
      chatContainer.insertAdjacentHTML("beforeend", loadMoreHtml);
    } else {
      loadMoreBtn.disabled = false;
      loadMoreBtn.textContent = "Afficher les conversations précédentes";
    }
  } else {
    const loadMoreBtn = document.getElementById("load-more-conversations");
    if (loadMoreBtn) loadMoreBtn.remove();
  }
}

async function loadConversation(conversationId, offset = 0, limit = 100) {
  const version = offset === 0 ? switchView() : chatVersion;
  try {
    const url = `conversations/${conversationId}?offset=${offset}&limit=${limit}`;
    const data = await aiGet(url, "Load Conversation");
    if (version !== chatVersion) return;

    if (data && data.messages) {
      state.conversationId = conversationId;
      state.conversationName = data.conversationName || "Sans titre";
      state.isNewConversation = false;

      const chatContainer = document.getElementById("chat-container");
      if (!chatContainer) return;
      const scrollAnchor = offset > 0
        ? { top: chatContainer.scrollTop, height: chatContainer.scrollHeight }
        : null;

      setAiView("chat", state.conversationName);

      if (offset === 0) {
        chatContainer.innerHTML = "";
      }

      const messages = data.messages || [];
      // offset>0 = chunk plus ancien à prépendre : on accumule le HTML dans
      // l'ordre puis on l'insère en une fois en haut (sinon l'ordre saute).
      const olderHtml = [];
      messages.forEach((msg) => {
        if (msg.role === "user") {
          olderHtml.push(userMessageHtml(msg.content, msg.timestamp));
        } else if (msg.role === "assistant") {
          olderHtml.push(assistantMessageHtml(msg.content, msg.timestamp));
        }
      });
      if (offset === 0) {
        chatContainer.insertAdjacentHTML("beforeend", olderHtml.join(""));
      } else if (olderHtml.length) {
        chatContainer.insertAdjacentHTML("afterbegin", olderHtml.join(""));
      }
      state.messagesOffset = offset;

      // Hide selector when loading existing conversation
      state.selectorVisible = false;
      updateSelectorVisibility();

      // Set model to the conversation's previous model if available
      if (offset === 0 && messages.length > 0) {
        // Find the last user message to get the model used
        const lastUserMessage = [...messages].reverse().find(m => m.role === "user");
        if (lastUserMessage && lastUserMessage.model) {
          const model = state.models.find(m => m.id === lastUserMessage.model);
          if (model) {
            if (!categoryModels().some(m => m.id === model.id)) {
              state.selectedCategory = model.categories[0];
              document.getElementById("category-select").value = state.selectedCategory;
            }
            state.selectedCompany = model.brand;
            state.selectedModel = model.id;
            populateCompanies();
          } else {
            state.selectedModel = null;
            document.getElementById("model-select").selectedIndex = -1;
            updateQuota();
            state.selectorVisible = true;
            updateSelectorVisibility();
          }
        }
      }

      // Add "Load more" button if there are more messages
      if (data.hasMore) {
        const loadMoreBtn = document.getElementById("load-more-messages");
        if (!loadMoreBtn) {
          const loadMoreHtml = `<button type="button" class="ai-load-more" id="load-more-messages">Afficher les messages précédents</button>`;
          chatContainer.insertAdjacentHTML("afterbegin", loadMoreHtml);
        } else {
          loadMoreBtn.disabled = false;
          loadMoreBtn.textContent = "Afficher les messages précédents";
          chatContainer.insertBefore(loadMoreBtn, chatContainer.firstChild);
        }
      } else {
        const loadMoreBtn = document.getElementById("load-more-messages");
        if (loadMoreBtn) loadMoreBtn.remove();
      }

      // Show toggle-selector button (inactive since selector is hidden) when in a conversation
      const toggleSelectorBtn = document.getElementById("toggle-selector-btn");
      if (toggleSelectorBtn) {
        toggleSelectorBtn.style.display = "flex";
        toggleSelectorBtn.classList.remove("active");
        toggleSelectorBtn.setAttribute("aria-expanded", "false");
        toggleSelectorBtn.style.opacity = "0.5";
      }

      // Show prompt bar when in a conversation
      const promptBar = document.querySelector(".ai-composer-wrap");
      if (promptBar) {
        promptBar.style.display = "flex";
      }

      setActiveNavigation(null);
      if (scrollAnchor) {
        requestAnimationFrame(() => {
          const previousBehavior = chatContainer.style.scrollBehavior;
          chatContainer.style.scrollBehavior = "auto";
          chatContainer.scrollTop = scrollAnchor.top + chatContainer.scrollHeight - scrollAnchor.height;
          chatContainer.style.scrollBehavior = previousBehavior;
        });
      } else {
        scrollChatToBottom(chatContainer, "auto");
      }
    } else {
      const chatContainer = document.getElementById("chat-container");
      const loadMoreBtn = document.getElementById("load-more-messages");
      if (offset > 0 && loadMoreBtn) {
        loadMoreBtn.disabled = false;
        loadMoreBtn.textContent = "Réessayer";
      } else if (chatContainer) {
        chatContainer.insertAdjacentHTML("beforeend", '<p class="state-msg is-error" role="alert">La conversation n’a pas pu être ouverte. Réessaie ou choisis une autre conversation.</p>');
      }
    }
  } catch (error) {
    if (version !== chatVersion) return;
    if (offset > 0) {
      const loadMoreBtn = document.getElementById("load-more-messages");
      if (loadMoreBtn) {
        loadMoreBtn.disabled = false;
        loadMoreBtn.textContent = "Réessayer";
      }
    } else {
      const chatContainer = document.getElementById("chat-container");
      chatContainer?.insertAdjacentHTML("beforeend", '<p class="state-msg is-error" role="alert">Échec du chargement de cette conversation. Réessaie ou choisis-en une autre.</p>');
    }
  }
}

async function deleteConversation(conversationId) {
  if (!(await lumarisConfirm("Êtes-vous sûr de vouloir supprimer cette conversation ?"))) {
    return;
  }

  try {
    const requestName = `AI DELETE conversations/${conversationId}`;
    const res = await authedFetch(`${AI_BASE}/conversations/${conversationId}`, {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        "X-Request-Name": requestName,
      },
    });

    const result = await res.json();
    if (res.ok && (result?.resp ?? result)?.success === true) {
      // Refresh the conversations list
      showConversations(0);
    } else {
      showError("Suppression non confirmée. Réessayez dans quelques instants.");
    }
  } catch (error) {
    logError("ai.conversation.delete_failed", { error: errMsg(error) });
    showError("Suppression non confirmée. Réessayez dans quelques instants.");
  }
}

async function showLimits() {
  const version = switchView();
  setActiveNavigation("limits-btn");
  setAiView("limits", "Utilisation IA", "Suivi des tokens enregistrés par la passerelle IA de ton compte.");
  // Hide selector when showing limits
  state.selectorVisible = false;
  updateSelectorVisibility();

  // Hide toggle-selector button
  const toggleSelectorBtn = document.getElementById("toggle-selector-btn");
  if (toggleSelectorBtn) {
    toggleSelectorBtn.style.display = "none";
    toggleSelectorBtn.setAttribute("aria-expanded", "false");
  }

  // Hide prompt bar
  const promptBar = document.querySelector(".ai-composer-wrap");
  if (promptBar) {
    promptBar.style.display = "none";
  }

  const chatContainer = document.getElementById("chat-container");
  if (!chatContainer) return;

  // Clear current chat and show loading
  chatContainer.innerHTML = `${viewHeading("Ton utilisation", "Chargement des données IA du compte…")}<p class="state-msg ai-loading-state">Chargement de l’utilisation…</p>`;

  // Load limits in background
  const limits = await loadLimits();
  if (version !== chatVersion) return;

  // Clear current chat
  chatContainer.innerHTML = "";

  if (!limits) {
    chatContainer.innerHTML = `${viewHeading("Ton utilisation", "Le suivi des modèles n’est pas disponible pour le moment.")}<p class="state-msg">Statistiques indisponibles. Réessaie dans quelques instants.</p>`;
    return;
  }

  const unit = "tokens";
  const usedModels = (limits.models || []).filter(model => Number(model.consumption) > 0);
  const limitsHtml = `
    ${viewHeading("Aujourd’hui", "Utilisation enregistrée pour les modèles IA de ton compte.")}
    <div class="bento-grid">
      <article class="bento-block limit-item">
        <p class="block-eyebrow">Tokens utilisés</p>
        <strong class="card-value">${Number(limits.daily?.used || 0).toLocaleString("fr-FR")}</strong>
        <p class="card-desc">Tokens enregistrés par la passerelle IA. Les quotas fournisseur apparaissent au choix d’un modèle.</p>
      </article>
      <article class="bento-block limit-item">
        <p class="block-eyebrow">Modèles sollicités</p>
        <strong class="card-value">${usedModels.length.toLocaleString("fr-FR")}</strong>
        <p class="card-desc">Modèles ayant enregistré une consommation aujourd’hui.</p>
      </article>
    </div>
    <p class="block-eyebrow ai-view-title">Consommation par modèle</p>
    <div class="models-info">
      ${usedModels.map(model => `
        <article class="bento-block model-item">
          <span class="model-name">${escapeHtml(model.name)}</span>
          <span class="model-consumption">${Number(model.consumption).toLocaleString("fr-FR")} ${unit}</span>
        </article>
      `).join("")}
      ${usedModels.length === 0 ? "<p class=\"state-msg\">Aucun modèle utilisé aujourd’hui.</p>" : ""}
    </div>
  `;

  chatContainer.innerHTML = limitsHtml;
}

/* ===================== INITIALIZATION ===================== */
async function init() {
  setupModelSelectors();
  setupChatPreferences();
  setupSidebarButtons();
  setupPromptBar();
  setupNavbarRefreshListener();
  initAiMath();

  // Automatically start new conversation when page opens
  startNewConversation();
  await loadModels();
}

function setupNavbarRefreshListener() {
  const handleRefresh = (event) => {
    const detail = event.detail || {};
    const current = detail.current || "home";

    // Only refresh if we're on the AI page
    if (current.toLowerCase() !== "ai") return;
    detail.waitUntil(loadModels());
  };

  window.addEventListener("site-navbar:refresh", handleRefresh);
}

// Start initialization when DOM is ready
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
