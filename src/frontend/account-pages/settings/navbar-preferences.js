import { authedFetch } from "/lib/auth.js";

const SETTING = "site.navbar.order";
const DEFAULT_ORDER = Object.freeze(["workspace", "all", "luma"]);
const ITEMS = Object.freeze([
  { id: "workspace", label: "Workspace", description: "Matières, chapitres et apprentissage.", icon: "grid", required: true },
  { id: "all", label: "Tout", description: "Le répertoire de toutes les pages.", icon: "all", required: true },
  { id: "home", label: "Accueil", description: "Le tableau de bord de votre compte.", icon: "home" },
  { id: "luma", label: "Luma", description: "Votre assistant vocal Lumaris.", icon: "luma" },
  { id: "ai", label: "Intelligence", description: "Les conversations et outils IA.", icon: "sparkles" },
  { id: "files", label: "Fichiers", description: "Votre espace de stockage.", icon: "database" },
  { id: "tools", label: "Outils", description: "Les utilitaires de Lumaris.", icon: "wrench" },
  { id: "websites", label: "Websites", description: "Vos sites enregistrés.", icon: "web" },
]);

const $ = (selector) => document.querySelector(selector);
const byId = new Map(ITEMS.map((item) => [item.id, item]));

function normalizeOrder(value) {
  const source = Array.isArray(value) ? value : DEFAULT_ORDER;
  const result = [...new Set(source.filter((id) => typeof id === "string" && byId.has(id)))];
  for (const id of ["workspace", "all"]) if (!result.includes(id)) result.push(id);
  return result;
}

async function request(method, body) {
  const response = await authedFetch("/api/settings/workspace", {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  const data = payload?.resp ?? payload;
  if (!response.ok || data?.error) throw new Error(data?.error || `HTTP ${response.status}`);
  return data;
}

function dispatchOrder(order) {
  window.dispatchEvent(new CustomEvent("lumaris:navbar-order-updated", { detail: { order } }));
}

export async function initNavbarPreferences() {
  const choices = $("#navbarItemChoices");
  const orderList = $("#navbarOrderList");
  const saveButton = $("#navbarSaveOrder");
  const resetButton = $("#navbarResetOrder");
  const status = $("#navbarOrderStatus");
  if (!choices || !orderList || !saveButton || !resetButton || !status) return;

  let order = [...DEFAULT_ORDER];
  let savedOrder = [...DEFAULT_ORDER];
  try {
    const data = await request("GET");
    const stored = data?.prefs?.[SETTING]?.value;
    if (Array.isArray(stored)) order = normalizeOrder(stored);
    savedOrder = [...order];
  } catch (error) {
    status.textContent = "Réglages hors ligne : l’ordre initial est affiché.";
    status.dataset.error = "true";
  }

  const render = () => {
    choices.replaceChildren();
    for (const item of ITEMS) {
      const label = document.createElement("label");
      label.className = `navbar-choice${item.required ? " is-required" : ""}`;
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = order.includes(item.id);
      input.disabled = !!item.required;
      input.dataset.navbarItem = item.id;
      const icon = document.createElement("span");
      icon.className = "navbar-choice-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = item.icon === "all" ? "▦" : item.icon === "luma" ? "✧" : item.icon === "files" ? "▤" : item.icon === "web" ? "↗" : item.icon === "tools" ? "⌘" : item.icon === "sparkles" ? "✦" : item.icon === "home" ? "⌂" : "◫";
      const copy = document.createElement("span");
      copy.className = "navbar-choice-copy";
      const name = document.createElement("strong");
      name.textContent = item.label;
      const description = document.createElement("small");
      description.textContent = item.description;
      copy.append(name, description);
      label.append(input, icon, copy);
      if (item.required) {
        const badge = document.createElement("span");
        badge.className = "navbar-required-badge";
        badge.textContent = "Toujours visible";
        label.append(badge);
      }
      choices.append(label);
    }

    orderList.replaceChildren();
    order.forEach((id, index) => {
      const item = byId.get(id);
      if (!item) return;
      const row = document.createElement("li");
      row.className = "navbar-order-row";
      row.dataset.item = id;
      row.tabIndex = -1;
      const position = document.createElement("span");
      position.className = "navbar-order-position";
      position.textContent = String(index + 1).padStart(2, "0");
      const copy = document.createElement("span");
      copy.className = "navbar-order-copy";
      copy.textContent = item.label;
      if (item.required) {
        const badge = document.createElement("small");
        badge.textContent = "Obligatoire";
        copy.append(" ", badge);
      }
      const controls = document.createElement("span");
      controls.className = "navbar-order-controls";
      for (const direction of [-1, 1]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "navbar-order-move";
        button.dataset.move = String(direction);
        button.dataset.item = id;
        button.disabled = direction < 0 ? index === 0 : index === order.length - 1;
        button.setAttribute("aria-label", `${direction < 0 ? "Monter" : "Descendre"} ${item.label}`);
        button.textContent = direction < 0 ? "↑" : "↓";
        controls.append(button);
      }
      row.append(position, copy, controls);
      orderList.append(row);
    });
    saveButton.disabled = order.length === savedOrder.length && order.every((id, index) => savedOrder[index] === id);
    resetButton.disabled = order.length === DEFAULT_ORDER.length && order.every((id, index) => DEFAULT_ORDER[index] === id);
  };

  choices.addEventListener("change", (event) => {
    const input = event.target.closest("input[data-navbar-item]");
    if (!input || input.disabled) return;
    const changedId = input.dataset.navbarItem;
    if (input.checked && !order.includes(changedId)) order.push(changedId);
    if (!input.checked) order = order.filter((id) => id !== changedId);
    order = normalizeOrder(order);
    status.textContent = "Modifications en attente d’enregistrement.";
    delete status.dataset.error;
    render();
    choices.querySelector(`[data-navbar-item="${CSS.escape(changedId)}"]`)?.focus();
  });

  orderList.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-move]");
    if (!button) return;
    const index = order.indexOf(button.dataset.item);
    const target = index + Number(button.dataset.move);
    if (index < 0 || target < 0 || target >= order.length) return;
    const movedId = order[index];
    [order[index], order[target]] = [order[target], order[index]];
    status.textContent = "Modifications en attente d’enregistrement.";
    delete status.dataset.error;
    render();
    orderList.querySelector(`[data-item="${CSS.escape(movedId)}"]`)?.focus();
  });

  saveButton.addEventListener("click", async () => {
    saveButton.disabled = true;
    status.textContent = "Enregistrement…";
    delete status.dataset.error;
    try {
      const next = normalizeOrder(order);
      const data = await request("PUT", { setting: SETTING, value: next, default_value: [...DEFAULT_ORDER], active: true });
      if (!data?.saved?.includes(SETTING)) throw new Error("Préférence non confirmée.");
      order = next;
      savedOrder = [...next];
      dispatchOrder(order);
      status.textContent = "La barre de navigation a été mise à jour.";
    } catch (error) {
      status.textContent = error?.message || "Impossible d’enregistrer cet ordre.";
      status.dataset.error = "true";
    } finally { render(); }
  });

  resetButton.addEventListener("click", async () => {
    resetButton.disabled = true;
    status.textContent = "Rétablissement…";
    delete status.dataset.error;
    try {
      await request("DELETE", { setting: SETTING });
      order = [...DEFAULT_ORDER];
      savedOrder = [...DEFAULT_ORDER];
      dispatchOrder(order);
      status.textContent = "L’ordre initial est rétabli.";
    } catch (error) {
      status.textContent = error?.message || "Impossible de rétablir l’ordre initial.";
      status.dataset.error = "true";
    } finally { render(); }
  });

  render();
}
