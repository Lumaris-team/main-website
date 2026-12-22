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
async function loadModels() {
  try {
    const data = await aiGet("categories");
    if (!Array.isArray(data?.availableModels)) throw new Error("Liste des modèles indisponible");
    if (data.availableModels) {
      state.models = data.availableModels;
      state.categorizedModels = data.categorizedModels || {};
      populateModelSelects();
    }
  } catch (error) {
    console.error("Failed to load models:", error);
    document.querySelector("#company-select .custom-select-trigger").textContent = "Indisponible";
    document.querySelector("#model-select .custom-select-trigger").textContent = "Actualisez pour réessayer";
    state.selectedModel = null;
    showError("Modèles indisponibles. Actualisez pour réessayer.");
  }
}

function populateModelSelects() {
  const categorySelect = document.getElementById("category-select");
  const companySelect = document.getElementById("company-select");
  const modelSelect = document.getElementById("model-select");
  
  if (!categorySelect || !companySelect || !modelSelect) return;
  
  if (!categorySelect.dataset.ready) {
    setupCategoryDropdown(categorySelect);
    setupCompanyDropdown(companySelect);
    setupModelDropdown(modelSelect);
    categorySelect.dataset.ready = "1";
  }
  // Initial population
  populateCompanies();
}

function setupCategoryDropdown(select) {
  const trigger = select.querySelector(".custom-select-trigger");
  const optionsContainer = select.querySelector(".custom-options");
  
  select.addEventListener("click", (e) => {
    if (e.target.closest(".custom-option")) return;
    
    // Close all other dropdowns
    document.querySelectorAll(".custom-select.open").forEach(openSelect => {
      if (openSelect !== select) {
        openSelect.classList.remove("open");
      }
    });
    
    select.classList.toggle("open");
  });
  
  optionsContainer.querySelectorAll(".custom-option").forEach(option => {
    option.addEventListener("click", () => {
      optionsContainer.querySelectorAll(".custom-option").forEach(opt => opt.classList.remove("selected"));
      option.classList.add("selected");
      trigger.textContent = option.textContent;
      state.selectedCategory = option.dataset.value;
      state.selectedModel = null; // Reset selected model when category changes
      select.classList.remove("open");
      populateCompanies();
    });
  });
  
  // Set default
  const defaultOption = optionsContainer.querySelector('[data-value="basic"]');
  if (defaultOption) {
    defaultOption.classList.add("selected");
  }
}

function setupCompanyDropdown(select) {
  const trigger = select.querySelector(".custom-select-trigger");
  const optionsContainer = select.querySelector(".custom-options");
  
  select.addEventListener("click", (e) => {
    if (e.target.closest(".custom-option")) return;
    
    // Close all other dropdowns
    document.querySelectorAll(".custom-select.open").forEach(openSelect => {
      if (openSelect !== select) {
        openSelect.classList.remove("open");
      }
    });
    
    select.classList.toggle("open");
  });
  
  document.addEventListener("click", (e) => {
    if (!select.contains(e.target)) {
      select.classList.remove("open");
    }
  });
}

function setupModelDropdown(select) {
  const trigger = select.querySelector(".custom-select-trigger");
  const optionsContainer = select.querySelector(".custom-options");
  
  select.addEventListener("click", (e) => {
    if (e.target.closest(".custom-option")) return;
    
    // Close all other dropdowns
    document.querySelectorAll(".custom-select.open").forEach(openSelect => {
      if (openSelect !== select) {
        openSelect.classList.remove("open");
      }
    });
    
    select.classList.toggle("open");
  });
  
  document.addEventListener("click", (e) => {
    if (!select.contains(e.target)) {
      select.classList.remove("open");
    }
  });
}

function populateCompanies() {
  const companySelect = document.getElementById("company-select");
  if (!companySelect) return;
  
  const trigger = companySelect.querySelector(".custom-select-trigger");
  const optionsContainer = companySelect.querySelector(".custom-options");
  
  optionsContainer.innerHTML = "";
  
  const categoryModels = state.categorizedModels[state.selectedCategory] || [];
  
  if (categoryModels.length === 0) {
    state.selectedCompany = state.selectedModel = null;
    document.querySelector("#model-select .custom-options").replaceChildren();
    document.querySelector("#model-select .custom-select-trigger").textContent = "Indisponible";
    trigger.textContent = "Aucun modèle disponible";
    return;
  }
  
  const companies = [...new Set(categoryModels.map(model => model.brand || "Inconnu"))].sort();
  
  companies.forEach(company => {
    const option = document.createElement("div");
    option.className = "custom-option";
    option.textContent = company;
    option.dataset.company = company;
    optionsContainer.appendChild(option);
    
    option.addEventListener("click", () => {
      optionsContainer.querySelectorAll(".custom-option").forEach(opt => opt.classList.remove("selected"));
      option.classList.add("selected");
      trigger.textContent = company;
      state.selectedCompany = company;
      state.selectedModel = null; // Reset selected model when company changes
      companySelect.classList.remove("open");
      populateModels();
    });
  });
  
  // Select first company by default
  if (companies.length > 0) {
    const firstOption = optionsContainer.querySelector(".custom-option");
    if (firstOption) {
      firstOption.classList.add("selected");
      trigger.textContent = companies[0];
      state.selectedCompany = companies[0];
      state.selectedModel = null; // Reset selected model when category changes
      populateModels();
    }
  }
}

function populateModels() {
  const modelSelect = document.getElementById("model-select");
  if (!modelSelect) return;
  
  const trigger = modelSelect.querySelector(".custom-select-trigger");
  const optionsContainer = modelSelect.querySelector(".custom-options");
  
  optionsContainer.innerHTML = "";
  
  const categoryModels = state.categorizedModels[state.selectedCategory] || [];
  const companyModels = categoryModels.filter(model => (model.brand || "Inconnu") === state.selectedCompany);
  
  if (companyModels.length === 0) {
    trigger.textContent = "Aucun modèle pour cette entreprise";
    return;
  }
  
  companyModels.forEach(model => {
    const option = document.createElement("div");
    option.className = "custom-option";
    option.textContent = model.name;
    option.dataset.model = model.name;
    optionsContainer.appendChild(option);
    
    option.addEventListener("click", () => {
      optionsContainer.querySelectorAll(".custom-option").forEach(opt => opt.classList.remove("selected"));
      option.classList.add("selected");
      trigger.textContent = model.name;
      state.selectedModel = model.name;
      modelSelect.classList.remove("open");
      updateConsumptionDisplay();
    });
  });
  
  // Select first model by default
  if (companyModels.length > 0) {
    const firstOption = optionsContainer.querySelector(".custom-option");
    if (firstOption) {
      firstOption.classList.add("selected");
      trigger.textContent = companyModels[0].name;
      state.selectedModel = companyModels[0].name;
      updateConsumptionDisplay();
    }
  }
}

function updateConsumptionDisplay() {
  const consumptionDisplay = document.getElementById("consumption-display");
  if (!consumptionDisplay) return;
  
  const categoryModels = state.categorizedModels[state.selectedCategory] || [];
  const model = categoryModels.find(m => m.name === state.selectedModel);
  
  if (model) {
    const percentage = model.consumptionPercentage || 0;
    const barColor = percentage > 80 ? '#ff6b6b' : percentage > 50 ? '#ffd93d' : '#52d6a8';
    
    consumptionDisplay.innerHTML = `
      <div class="consumption-bar-container">
        <div class="consumption-bar-fill" style="width: ${percentage}%; background: ${barColor};"></div>
      </div>
    `;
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

  // Scroll to bottom
  chatContainer.scrollTop = chatContainer.scrollHeight;

  try {
    const category = CATEGORY_ALIASES[state.selectedCategory] || state.selectedCategory;
    
    // Find the full model ID from the categorized models
    const categoryModels = state.categorizedModels[state.selectedCategory] || [];
    const selectedModelData = categoryModels.find(m => m.name === state.selectedModel);
    const modelId = selectedModelData?.id || state.selectedModel;
    
    // Find the lowest consumption text generation model for title generation
    // Exclude security/guard models and only use text generation models
    const allModels = state.categorizedModels[state.selectedCategory] || [];
    const textGenModels = allModels.filter(m => 
      !m.id.includes('guard') && 
      !m.id.includes('security') &&
      !m.id.includes('shield')
    );
    const lowestConsumptionModel = textGenModels.reduce((min, m) => 
      (m.consumptionPercentage < min.consumptionPercentage ? m : min), textGenModels[0] || allModels[0]);
    const titleGenerationModel = lowestConsumptionModel?.id || modelId;

    const response = await aiPost("chat", {
      prompt: message,
      model: modelId,
      category,
      conversationId: state.conversationId || null,
      conversationName: state.conversationName || null,
      titleGenerationModel: (!state.conversationId) ? titleGenerationModel : null,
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
    messageContent = `<img src="${content}" alt="Image générée" style="max-width: 100%; border-radius: 8px;">`;
  } else {
    messageContent = formatMessage(content);
  }

  const aiMessageHtml = `
    <div class="chat-message ai">
      <div class="chat-bubble">${messageContent}</div>
    </div>
  `;
  chatContainer.insertAdjacentHTML("beforeend", aiMessageHtml);
  chatContainer.scrollTop = chatContainer.scrollHeight;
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
  return div.innerHTML;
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
  chatContainer.scrollTop = chatContainer.scrollHeight;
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
            messageContent = `<img src="${msg.content}" alt="Image générée" style="max-width: 100%; border-radius: 8px;">`;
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
          state.currentConversationModel = lastUserMessage.model;
          const categoryModels = state.categorizedModels[state.selectedCategory] || [];
          const modelData = categoryModels.find(m => m.id === lastUserMessage.model);
          if (modelData) {
            state.selectedModel = modelData.name;
            // Update model dropdown
            const modelSelect = document.getElementById("model-select");
            if (modelSelect) {
              const trigger = modelSelect.querySelector(".custom-select-trigger");
              if (trigger) {
                trigger.textContent = modelData.name;
              }
              const options = modelSelect.querySelectorAll(".custom-option");
              options.forEach(opt => {
                opt.classList.remove("selected");
                if (opt.dataset.model === modelData.name) {
                  opt.classList.add("selected");
                }
              });
            }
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

    if (res.ok) {
      // Refresh the conversations list
      showConversations(0);
    } else {
      showError("Échec de la suppression de la conversation");
    }
  } catch (error) {
    console.error("Failed to delete conversation:", error);
    showError("Échec de la suppression de la conversation");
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
      <div class="chat-bubble">Chargement des limites...</div>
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
        <div class="chat-bubble">Échec du chargement des limites.</div>
      </div>
    `;
    return;
  }

  // Display limits
  const unit = limits.daily?.unit || "neurones";
  const limitsHtml = `
    <div class="bento-grid">
      <article class="bento-block limit-item" style="grid-column: span 4;">
        <p class="block-eyebrow">Utilisation quotidienne</p>
        <strong class="card-value">${limits.daily?.used || 0}</strong>
        <p class="card-desc">${unit} utilisés aujourd'hui</p>
      </article>
      <article class="bento-block limit-item" style="grid-column: span 4;">
        <p class="block-eyebrow">Limite</p>
        <strong class="card-value">${limits.daily?.limit || 10000}</strong>
        <p class="card-desc">Limite quotidienne (${unit})</p>
      </article>
      <article class="bento-block limit-item" style="grid-column: span 4;">
        <p class="block-eyebrow">Pourcentage</p>
        <strong class="card-value" data-tone="accent">${limits.daily?.percentage || 0}%</strong>
        <p class="card-desc">Pourcentage d'utilisation</p>
      </article>
    </div>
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
