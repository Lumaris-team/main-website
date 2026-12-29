import { showQuota } from "/lib/ai-models.js";
import { authedFetch } from "/lib/auth.js";
import { lumarisConfirm } from "/lib/dialog.js";
import { logError, errMsg } from "/lib/log.js";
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
  document.querySelector(".ai-shell")?.setAttribute("data-category", state.selectedCategory);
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
    <div class="chat-message user" data-msg-role="user" data-msg-text="${encodeURIComponent(text)}">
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
      // est déjà journalisé) puis on retire la bulle optimiste.
      const convId = state.conversationId;
      if (convId && userMsgEl) {
        aiPost(`conversations/${convId}/truncate`, { role: "user", content: message })
          .catch(() => {});
        let n = userMsgEl;
        while (n) { const next = n.nextElementSibling; n.remove(); n = next; }
      }
      const promptInput = document.getElementById("prompt-input");
      if (promptInput) { promptInput.value = message; promptInput.style.height = "auto"; promptInput.focus(); }
      chatContainer.insertAdjacentHTML("beforeend",
        `<div class="chat-message ai"><div class="chat-bubble" style="opacity:.55">Interrompu.</div></div>`);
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
  msgEl.outerHTML = userMessageHtml(text);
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
    <div class="ai-welcome-mark" aria-hidden="true"><span>✦</span></div>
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
  if (!selectorBar) return;

  if (state.selectorVisible) {
    selectorBar.style.display = "flex";
  } else {
    selectorBar.style.display = "none";
  }
}

function startNewConversation() {
  switchView();
  state.conversationId = null;
  state.conversationName = null;
  state.isNewConversation = true;
  state.currentConversationModel = null;
  state.messagesOffset = 0;

  const chatContainer = document.getElementById("chat-container");
  if (!chatContainer) return;

  renderWelcome();

  // Show selector when starting new conversation
  state.selectorVisible = true;
  updateSelectorVisibility();

  // Show and activate toggle-selector button (since selector is visible)
  const toggleSelectorBtn = document.getElementById("toggle-selector-btn");
  if (toggleSelectorBtn) {
    toggleSelectorBtn.style.display = "flex";
    toggleSelectorBtn.classList.add("active");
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
  // Hide selector when showing conversations
  state.selectorVisible = false;
  updateSelectorVisibility();

  // Hide toggle-selector button when showing conversations
  const toggleSelectorBtn = document.getElementById("toggle-selector-btn");
  if (toggleSelectorBtn) {
    toggleSelectorBtn.style.display = "none";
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
    chatContainer.innerHTML = `
      <div class="chat-message ai">
        <div class="chat-bubble">Chargement des conversations...</div>
      </div>
    `;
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
    chatContainer.innerHTML = "";
  }

  if (error) {
    chatContainer.innerHTML = `
      <div class="chat-message ai">
        <div class="chat-bubble" style="color: #ff6b6b;">Erreur lors du chargement des conversations : ${escapeHtml(error)}</div>
      </div>
    `;
    return;
  }

  if (!conversations || conversations.length === 0) {
    if (offset === 0) {
      chatContainer.innerHTML = `
        <p class="state-msg">Aucune conversation trouvée.</p>
      `;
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
        <span class="conversation-date">${new Date(conv.lastPromptDate).toLocaleDateString()}</span>
      </div>
      <div class="conversation-actions">
        <button 
          class="conversation-btn load-btn"
          data-load-conv="${conv.id}"
        >
          Charger
        </button>
        <button 
          class="conversation-btn delete-btn"
          data-delete-conv="${conv.id}"
        >
          Supprimer
        </button>
      </div>
    </div>
  `).join("");

  chatContainer.insertAdjacentHTML("beforeend", conversationsHtml);

  // Add event listeners to load buttons
  chatContainer.querySelectorAll('[data-load-conv]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const convId = btn.dataset.loadConv;
      loadConversation(convId);
    });
  });

  // Add event listeners to delete buttons
  chatContainer.querySelectorAll('[data-delete-conv]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const convId = btn.dataset.deleteConv;
      deleteConversation(convId);
    });
  });

  // Add "Load more" button if there are more conversations
  if (hasMore) {
    const loadMoreBtn = document.getElementById("load-more-conversations");
    if (!loadMoreBtn) {
      const loadMoreHtml = `
        <button id="load-more-conversations" style="margin: 8px auto; display: block; padding: 8px 16px; background: var(--accent); border: none; border-radius: 6px; color: #1a1a1a; cursor: pointer; font-size: 0.85rem;">
          Voir plus
        </button>
      `;
      chatContainer.insertAdjacentHTML("beforeend", loadMoreHtml);
      document.getElementById("load-more-conversations").addEventListener("click", () => {
        showConversations(offset + 100);
      });
    }
  } else {
    const loadMoreBtn = document.getElementById("load-more-conversations");
    if (loadMoreBtn) loadMoreBtn.remove();
  }
}

async function loadConversation(conversationId, offset = 0, limit = 100) {
  const version = switchView();
  try {
    const url = `conversations/${conversationId}?offset=${offset}&limit=${limit}`;
    const data = await aiGet(url, "Load Conversation");
    if (version !== chatVersion) return;

    if (data && data.messages) {
      state.conversationId = conversationId;
      state.conversationName = data.conversationName || "Sans titre";
      state.isNewConversation = false;
      state.messagesOffset = offset;

      const chatContainer = document.getElementById("chat-container");
      if (!chatContainer) return;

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
          const loadMoreHtml = `
            <button id="load-more-messages" style="margin: 8px auto; display: block; padding: 8px 16px; background: var(--accent); border: none; border-radius: 6px; color: #1a1a1a; cursor: pointer; font-size: 0.85rem;">
              Voir plus
            </button>
          `;
          chatContainer.insertAdjacentHTML("afterbegin", loadMoreHtml);
          document.getElementById("load-more-messages").addEventListener("click", () => {
            loadConversation(conversationId, offset + limit, limit);
          });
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
        toggleSelectorBtn.style.opacity = "0.5";
      }

      // Show prompt bar when in a conversation
      const promptBar = document.querySelector(".ai-composer-wrap");
      if (promptBar) {
        promptBar.style.display = "flex";
      }
    }
  } catch (error) {
    if (version !== chatVersion) return;
    showError("Échec du chargement de la conversation");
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
  // Hide selector when showing limits
  state.selectorVisible = false;
  updateSelectorVisibility();

  // Hide toggle-selector button
  const toggleSelectorBtn = document.getElementById("toggle-selector-btn");
  if (toggleSelectorBtn) {
    toggleSelectorBtn.style.display = "none";
  }

  // Hide prompt bar
  const promptBar = document.querySelector(".ai-composer-wrap");
  if (promptBar) {
    promptBar.style.display = "none";
  }

  const chatContainer = document.getElementById("chat-container");
  if (!chatContainer) return;

  // Clear current chat and show loading
  chatContainer.innerHTML = `
    <div class="chat-message ai">
      <div class="chat-bubble">Chargement de l’utilisation…</div>
    </div>
  `;

  // Load limits in background
  const limits = await loadLimits();
  if (version !== chatVersion) return;

  // Clear current chat
  chatContainer.innerHTML = "";

  if (!limits) {
    chatContainer.innerHTML = `
      <div class="chat-message ai">
        <div class="chat-bubble">Statistiques indisponibles.</div>
      </div>
    `;
    return;
  }

  const unit = "tokens";
  const limitsHtml = `
    <article class="bento-block limit-item">
      <p class="block-eyebrow">Utilisation quotidienne enregistrée</p>
      <strong class="card-value">${limits.daily?.used?.toLocaleString("fr-FR") ?? "—"}</strong>
      <p class="card-desc">Tokens enregistrés par la passerelle IA. Les quotas sont affichés à la sélection du modèle.</p>
    </article>
    <p class="block-eyebrow" style="margin-top: 16px;">Consommation par modèle</p>
    <div class="models-info">
      ${(limits.models || []).filter(m => m.consumption > 0).map(model => `
        <article class="bento-block model-item" style="grid-column: span 12; display: flex; justify-content: space-between; align-items: center; padding: 16px;">
          <span class="model-name" style="font-weight: 500;">${escapeHtml(model.name)}</span>
          <span class="model-consumption" style="font-weight: 600;">${model.consumption.toLocaleString()} ${unit}</span>
        </article>
      `).join("")}
      ${(limits.models || []).filter(m => m.consumption > 0).length === 0 ? "<p style=\"color: var(--muted);\">Aucun modèle utilisé aujourd'hui.</p>" : ''}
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
