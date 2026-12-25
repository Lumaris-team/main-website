import { showQuota } from "/lib/ai-models.js";
import { authedFetch } from "/lib/auth.js";
import { lumarisConfirm } from "/lib/dialog.js";

const AI_BASE = "/api/ai";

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
  isNewConversation: true,
  selectorVisible: true,
  conversationsOffset: 0,
  messagesOffset: 0,
  currentConversationModel: null,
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

async function aiPost(sub, body, customName = null) {
  const requestName = customName || `AI POST ${sub}`;
  const res = await authedFetch(`${AI_BASE}/${sub}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Request-Name": requestName,
    },
    body: JSON.stringify(body),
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

function setupPromptBar() {
  const promptInput = document.getElementById("prompt-input");
  const submitButton = document.getElementById("prompt-submit");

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
    const message = promptInput.value.trim();
    if (!message || state.loading) return;
    if (!state.selectedModel) {
      showError("Choisissez un modèle disponible avant l’envoi.");
      return;
    }

    promptInput.value = "";
    promptInput.style.height = "auto";

    sendMessage(message);
  });
}

let chatVersion = 0;
function switchView() {
  state.loading = false;
  state.lastAssistantResponse = null;
  document.getElementById("prompt-submit").disabled = false;
  return ++chatVersion;
}

async function sendMessage(message) {
  const version = chatVersion;
  const chatContainer = document.getElementById("chat-container");
  if (!chatContainer) return;

  state.loading = true;
  document.getElementById("prompt-submit").disabled = true;
  // Add user message
  const userMessageHtml = `
    <div class="chat-message user">
      <div class="chat-bubble">${escapeHtml(message)}</div>
    </div>
  `;
  chatContainer.insertAdjacentHTML("beforeend", userMessageHtml);

  // Add loading message
  const loadingHtml = `
    <div class="chat-message ai loading">
      <div class="chat-bubble">
        <div class="loading-dot"></div>
        <div class="loading-dot" style="animation-delay: 0.2s;"></div>
        <div class="loading-dot" style="animation-delay: 0.4s;"></div>
      </div>
    </div>
  `;
  chatContainer.insertAdjacentHTML("beforeend", loadingHtml);

  document.querySelector(".ai-prompt-bar").scrollIntoView({ block: "end" });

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
    });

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
      displayAIMessage(result.response);
      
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
    console.error("Failed to send message:", error);
    
    if (version !== chatVersion) return;
    // Remove loading message
    const loadingMessage = chatContainer.querySelector(".chat-message.loading");
    if (loadingMessage) {
      loadingMessage.remove();
    }
    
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
  } finally {
    if (version === chatVersion) {
      state.loading = false;
      updateQuota();
      document.getElementById("prompt-submit").disabled = false;
    }
  }
}

function displayAIMessage(content) {
  const chatContainer = document.getElementById("chat-container");
  if (!chatContainer) return;

  // Check if content is a base64 image
  let messageContent;
  if (content && content.startsWith('data:image/')) {
    messageContent = `<img src="${escapeHtml(content)}" alt="Image générée" style="max-width: 100%; border-radius: 8px;">`;
  } else {
    messageContent = formatMessage(content);
  }

  const aiMessageHtml = `
    <div class="chat-message ai">
      <div class="chat-bubble">${messageContent}</div>
    </div>
  `;
  chatContainer.insertAdjacentHTML("beforeend", aiMessageHtml);
  chatContainer.lastElementChild.scrollIntoView({ block: "start" });
}

function formatMessage(content) {
  // Basic formatting - you can extend this
  return escapeHtml(content)
    .replace(/\n/g, "<br>")
    .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML.replaceAll('"', "&quot;");
}

function showError(message) {
  const chatContainer = document.getElementById("chat-container");
  if (!chatContainer) return;

  const errorHtml = `
    <div class="chat-message ai">
      <div class="chat-bubble" style="color: #ff6b6b;">${escapeHtml(message)}</div>
    </div>
  `;
  chatContainer.insertAdjacentHTML("beforeend", errorHtml);
  if (chatContainer.childElementCount > 1) chatContainer.lastElementChild.scrollIntoView({ block: "nearest" });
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

  chatContainer.innerHTML = "";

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
  const promptBar = document.querySelector(".ai-prompt-bar");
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
  const promptBar = document.querySelector(".ai-prompt-bar");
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
          Charger plus de conversations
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
      messages.forEach((msg, index) => {
        if (msg.role === "user") {
          const userHtml = `
            <div class="chat-message user">
              <div class="chat-bubble">${escapeHtml(msg.content)}</div>
            </div>
          `;
          if (offset === 0) {
            chatContainer.insertAdjacentHTML("beforeend", userHtml);
          } else {
            chatContainer.insertAdjacentHTML("afterbegin", userHtml);
          }
        } else if (msg.role === "assistant") {
          // Check if content is a base64 image
          let messageContent;
          if (msg.content && msg.content.startsWith('data:image/')) {
            messageContent = `<img src="${escapeHtml(msg.content)}" alt="Image générée" style="max-width: 100%; border-radius: 8px;">`;
          } else {
            messageContent = formatMessage(msg.content);
          }
          
          const aiHtml = `
            <div class="chat-message ai">
              <div class="chat-bubble">${messageContent}</div>
            </div>
          `;
          if (offset === 0) {
            chatContainer.insertAdjacentHTML("beforeend", aiHtml);
          } else {
            chatContainer.insertAdjacentHTML("afterbegin", aiHtml);
          }
        }
      });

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
              Charger plus de messages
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
      const promptBar = document.querySelector(".ai-prompt-bar");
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
    console.error("Failed to delete conversation:", error);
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
  const promptBar = document.querySelector(".ai-prompt-bar");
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
  setupSidebarButtons();
  setupPromptBar();
  setupNavbarRefreshListener();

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
