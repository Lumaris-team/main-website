import { authedFetch, logout } from "/lib/auth.js";

const $ = (sel) => document.querySelector(sel);
const API = "/api/settings/account";

const ERRORS = {
  wrong_password: "Mot de passe actuel incorrect.",
  too_many_attempts: "Trop de tentatives. Réessayez plus tard.",
  invalid_new_password: "Le nouveau mot de passe doit contenir 8 à 200 caractères.",
  same_password: "Le nouveau mot de passe doit être différent de l'actuel.",
  missing_current_password: "Saisissez votre mot de passe actuel.",
  auth_unavailable: "Vérification indisponible, réessayez.",
  update_failed: "Enregistrement du mot de passe impossible.",
};

function setStatus(el, text, isError = false) {
  el.textContent = text;
  el.classList.toggle("is-error", isError);
}

async function call(path, method, body) {
  const res = await authedFetch(`${API}${path}`, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const payload = await res.json().catch(() => ({}));
  const data = payload?.resp ?? payload;
  if (!res.ok || data?.error) {
    const err = new Error(ERRORS[data?.error] || data?.error || `HTTP ${res.status}`);
    err.code = data?.error;
    throw err;
  }
  return data;
}

// ---------- Profil ----------
function renderProfile(profile) {
  $("#firstName").value = profile?.first_name ?? "";
  $("#lastName").value = profile?.last_name ?? "";
}

$("#profileForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#profileSave");
  const status = $("#profileStatus");
  btn.disabled = true;
  try {
    const data = await call("/profile", "PUT", {
      first_name: $("#firstName").value,
      last_name: $("#lastName").value,
    });
    renderProfile(data.profile);
    setStatus(status, "Profil enregistré.");
  } catch (err) {
    setStatus(status, `Enregistrement échoué : ${err.message}`, true);
  } finally {
    btn.disabled = false;
  }
});

// ---------- Mot de passe ----------
$("#passwordForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#passwordSave");
  const status = $("#passwordStatus");
  const current = $("#currentPassword").value;
  const next = $("#newPassword").value;
  if (next !== $("#confirmPassword").value) {
    setStatus(status, "La confirmation ne correspond pas.", true);
    return;
  }
  btn.disabled = true;
  setStatus(status, "Vérification…");
  try {
    const result = await call("/password", "POST", { current, next });
    e.target.reset();
    if (result?.revocationPending) {
      setStatus(status, "Mot de passe changé. Déconnectez tous les appareils dans les réglages.",true);
    } else {
      setStatus(status,"Mot de passe changé. Veuillez vous reconnecter.");
      await logout({redirectTo:"/sign-in"});
    }
  } catch (err) {
    setStatus(status, err.message, true);
  } finally {
    btn.disabled = false;
  }
});

// ---------- Notifications ----------
function renderNotifications(notifications, unread) {
  const list = $("#notifList");
  list.replaceChildren();
  for (const n of notifications) {
    const li = document.createElement("li");
    li.className = `account-notif${n.read ? "" : " is-unread"}`;

    const text = document.createElement("div");
    text.className = "account-notif-text";
    const title = document.createElement("strong");
    title.textContent = n.title;
    text.append(title);
    if (n.body) {
      const body = document.createElement("span");
      body.textContent = n.body;
      text.append(body);
    }
    const date = document.createElement("time");
    date.textContent = n.created_at ? new Date(n.created_at.replace(" ", "T") + "Z").toLocaleString("fr-FR") : "";
    text.append(date);

    const actions = document.createElement("div");
    actions.className = "account-notif-actions";
    if (!n.read) {
      const read = document.createElement("button");
      read.type = "button";
      read.className = "button secondary";
      read.textContent = "Lu";
      read.addEventListener("click", () => mutateNotif(() => call("/notifications/read", "POST", { id: n.id })));
      actions.append(read);
    }
    const del = document.createElement("button");
    del.type = "button";
    del.className = "button secondary";
    del.textContent = "Supprimer";
    del.addEventListener("click", () => mutateNotif(() => call("/notifications", "DELETE", { id: n.id })));
    actions.append(del);

    li.append(text, actions);
    list.append(li);
  }
  $("#notifEmpty").hidden = notifications.length > 0;
  const badge = $("#notifUnread");
  badge.hidden = !unread;
  badge.textContent = unread ? String(unread) : "";
  $("#notifReadAll").disabled = !unread;
}

async function mutateNotif(fn) {
  const status = $("#notifStatus");
  try {
    const data = await fn();
    renderNotifications(data.notifications || [], data.unread || 0);
    setStatus(status, "");
  } catch (err) {
    setStatus(status, `Action impossible : ${err.message}`, true);
  }
}

$("#notifReadAll").addEventListener("click", () =>
  mutateNotif(() => call("/notifications/read", "POST", { all: true })));

// ---------- Entrée animée ----------
// Découpe le titre mot par mot pour que chaque mot se révèle en décalé (CSS).
function splitHeadline(el) {
  const words = el.textContent.trim().split(/\s+/);
  el.setAttribute("aria-label", el.textContent.trim());
  el.textContent = "";
  words.forEach((word, i) => {
    const span = document.createElement("span");
    span.className = "acc-word";
    span.setAttribute("aria-hidden", "true");
    span.style.setProperty("--w", i);
    span.textContent = word;
    el.append(span, " ");
  });
}

splitHeadline($(".account-hero h1"));

// ---------- Chargement ----------
async function load() {
  try {
    const data = await call("", "GET");
    renderProfile(data.profile);
    renderNotifications(data.notifications || [], data.unread || 0);
  } catch (err) {
    setStatus($("#profileStatus"), `Chargement impossible : ${err.message}`, true);
  }
}

load();
