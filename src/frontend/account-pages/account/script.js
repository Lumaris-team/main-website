import { authedFetch, logout, getSessionInfo } from "/lib/auth.js";
import { loadIcons } from "/lib/icons.js";
import { lumarisConfirm } from "/lib/dialog.js";

const $ = (sel) => document.querySelector(sel);
const API = "/api/settings/account";

const ERRORS = {
  wrong_password: "Mot de passe actuel incorrect.",
  too_many_attempts: "Trop de tentatives. Réessayez plus tard.",
  invalid_new_password: "Le nouveau mot de passe doit contenir 8 à 200 caractères.",
  same_password: "Le nouveau mot de passe doit être différent de l'actuel.",
  weak_password: "Ce mot de passe est trop facile à deviner. Essayez plusieurs mots sans lien entre eux.",
  password_shared: "Les mots de passe élève et parent doivent être différents.",
  missing_current_password: "Saisissez votre mot de passe actuel.",
  auth_unavailable: "Vérification indisponible, réessayez.",
  update_failed: "Enregistrement du mot de passe impossible.",
  network_is_yours: "C’est le réseau que vous utilisez : vous vous bloqueriez vous-même.",
  login_not_found: "Cette connexion n’est plus dans l’historique.",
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
  const displayName = [profile?.first_name, profile?.last_name].map((value) => String(value || "").trim()).filter(Boolean).join(" ");
  $("#accountDisplayName").textContent = displayName || "Ajoutez votre nom d’affichage dans Profil.";
  const initial = (profile?.first_name || profile?.last_name || getSessionInfo().username || "L").trim().charAt(0).toLocaleUpperCase("fr-FR");
  $("#accountAvatar").textContent = initial || "L";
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

// ---------- Mot de passe parent ----------
// Pas d'ancien mot de passe demandé : la session compte authentifiée suffit.
$("#parentsPasswordForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#parentsPasswordSave");
  const status = $("#parentsPasswordStatus");
  const next = $("#parentsNewPassword").value;
  if (next !== $("#parentsConfirmPassword").value) {
    setStatus(status, "La confirmation ne correspond pas.", true);
    return;
  }
  btn.disabled = true;
  setStatus(status, "Enregistrement…");
  try {
    const result = await call("/parents-password", "POST", { next });
    e.target.reset();
    if (result?.revocationPending) {
      setStatus(status, "Mot de passe changé. Déconnectez tous les appareils dans les réglages.", true);
    } else {
      setStatus(status, "Mot de passe parent mis à jour. Les sessions parent ouvertes sont fermées.");
    }
  } catch (err) {
    setStatus(status, err.message, true);
  } finally {
    btn.disabled = false;
  }
});

// ---------- Luma pour les parents ----------
async function request(path, options) {
  const res = await authedFetch(path, options);
  const payload = await res.json().catch(() => ({}));
  const data = payload?.resp ?? payload;
  if (!res.ok || data?.error) throw new Error("service indisponible");
  return data;
}

function showParentLimits() {
  const unlimited = $("#parentLumaUnlimited").checked;
  $("#parentLumaLimits").hidden = unlimited;
  $("#parentLumaLimit").required = !unlimited;
  $("#parentLumaLimit").disabled = unlimited;
}

function renderParentQuota({ limit, period, used }) {
  $("#parentLumaUnlimited").checked = limit === null;
  if (limit !== null) $("#parentLumaLimit").value = String(limit);
  $("#parentLumaPeriod").value = period;
  showParentLimits();
  const when = period === "week" ? "cette semaine" : "aujourd’hui";
  const count = `${used} question${used > 1 ? "s" : ""} posée${used > 1 ? "s" : ""} ${when}`;
  $("#parentLumaUsage").textContent = limit === 0 ? "Luma est désactivée pour les parents."
    : limit === null ? `${count}.` : `${count} sur ${limit}.`;
  $("#parentLumaSave").disabled = false;
}

const loadParentQuota = async () => renderParentQuota(await request("/api/luma/parent-quota", { method: "GET" }));

$("#parentLumaUnlimited").addEventListener("change", showParentLimits);
$("#parentLumaForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#parentLumaSave");
  const status = $("#parentLumaStatus");
  btn.disabled = true;
  try {
    await request("/api/settings/workspace", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        setting: "luma.parent.quota",
        value: {
          limit: $("#parentLumaUnlimited").checked ? null : Number($("#parentLumaLimit").value),
          period: $("#parentLumaPeriod").value,
        },
      }),
    });
    await loadParentQuota();
    setStatus(status, "Réglage enregistré.");
  } catch (err) {
    setStatus(status, `Enregistrement échoué : ${err.message}`, true);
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
  const summaryUnread = $("#accountUnreadCount");
  if (summaryUnread) summaryUnread.textContent = String(unread || 0);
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

// ---------- Connexions ----------
// Pagination par curseur : chaque page est bornée côté worker (hasMore=false
// quand les logs sont épuisés → le bouton « Charger plus » disparaît).
const sessionState = { cursor: null, hasMore: false, loading: false };
const SESSION_PAGE = 20;

function sessionItem(login) {
  const li = document.createElement("li");
  li.className = "account-notif";
  const text = document.createElement("div");
  text.className = "account-notif-text";
  const title = document.createElement("strong");
  title.textContent = `${login.ok === false ? "Connexion refusée · " : ""}${login.channel === "app" ? "Application" : "Site web"}`;
  const date = document.createElement("time");
  date.textContent = login.at
    ? new Date(login.at.replace(" ", "T") + "Z").toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" })
    : "";
  const network = document.createElement("span");
  network.textContent = login.current ? "Votre réseau actuel" : `Réseau ${login.network || "inconnu"}${login.blocked ? " · bloqué" : ""}`;
  text.append(title, network, date);
  li.append(text);
  if (login.network && (!login.current || login.blocked)) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button secondary";
    button.textContent = login.blocked ? "Débloquer" : "Bloquer";
    button.addEventListener("click", async () => {
      if (!login.blocked && !await lumarisConfirm("Plus personne ne pourra se connecter à votre compte depuis ce réseau. Continuer ?")) return;
      button.disabled = true;
      try {
        await call("/logins/block", "POST", { seq: login.seq, blocked: !login.blocked });
        await fetchSessions();
      } catch (err) {
 setStatus($("#sessionStatus"), err.message, true);
 button.disabled = false;
      }
    });
    li.append(button);
  }
  return li;
}

async function fetchSessions(append = false) {
  if (sessionState.loading) return;
  sessionState.loading = true;
  const btn = $("#sessionMore");
  const status = $("#sessionStatus");
  btn.disabled = true;
  try {
    const data = await call("/logins", "POST", append
      ? { cursor: sessionState.cursor, limit: SESSION_PAGE, all: true }
      : { limit: SESSION_PAGE, all: true });
    const logins = data.logins || [];
    const list = $("#sessionList");
    if (!append) list.textContent = "";
    for (const login of logins) list.append(sessionItem(login));
    $("#sessionEmpty").hidden = list.children.length > 0;
    $("#accountSessionCount").textContent = String(list.children.length);
    sessionState.cursor = data.nextCursor ?? null;
    sessionState.hasMore = !!data.hasMore && !!sessionState.cursor;
    btn.hidden = !sessionState.hasMore;
    setStatus(status, "");
  } catch (err) {
    setStatus(status, `Historique indisponible : ${err.message}`, true);
  } finally {
    sessionState.loading = false;
    btn.disabled = false;
  }
}

$("#sessionMore").addEventListener("click", () => fetchSessions(true));

// ---------- Lumaris Pro ----------
async function loadPlan() {
  const plan = await request("/api/settings/plan", { method: "GET" });
  const date = plan.pro_until ? new Date(plan.pro_until).toLocaleDateString("fr-FR", { dateStyle: "long" }) : "";
  $("#planTitle").textContent = plan.pro ? "Lumaris Pro est actif" : "Lumaris Pro n’est pas actif";
  $("#planDetail").textContent = !plan.managed ? "Toutes les fonctions sont ouvertes sur ce compte."
    : plan.pro ? `Jusqu’au ${date}. Aucun prélèvement automatique : rien ne sera débité à cette date.`
      : `${date ? `Terminé depuis le ${date}. ` : ""}Vos cours, devoirs et fichiers restent accessibles. Luma, l’IA et la synchronisation ÉcoleDirecte sont en pause.`;
  $("#planMessage").textContent = [plan.reason, plan.message].filter(Boolean).join(" ");
  $("#planMessage").hidden = !(plan.reason || plan.message);
  $("#planLink").hidden = plan.pro;
  $("#planVisits").replaceChildren(...(plan.visits || []).map((visit) => {
    const li = document.createElement("li");
    li.className = "account-notif";
    const text = document.createElement("div");
    text.className = "account-notif-text";
    const title = document.createElement("strong");
    title.textContent = visit.action;
    const at = document.createElement("time");
    at.textContent = new Date(visit.at).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" });
    text.append(title, at);
    li.append(text);
    return li;
  }));
  $("#planNoVisit").hidden = !!plan.visits?.length;
}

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

// ---------- Sidebar anchors (même comportement que settings) ----------
function wireSidebar() {
  const links = [...document.querySelectorAll(".settings-nav[data-target]")];
  const sections = [...document.querySelectorAll(".settings-theme")];
  if (!links.length || !sections.length) return;

  const setActive = (id) => {
    links.forEach((link) => {
      const active = link.dataset.target === id;
      link.dataset.active = String(active);
      if (active) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
  };

  links.forEach((link) => {
    link.addEventListener("click", () => setActive(link.dataset.target));
  });

  const spy = new IntersectionObserver((entries) => {
    const visible = entries
      .filter((entry) => entry.isIntersecting)
      .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
    if (visible[0]) setActive(visible[0].target.id);
  }, { rootMargin: "-30% 0px -60% 0px" });
  sections.forEach((s) => spy.observe(s));
}

wireSidebar();
loadIcons("[data-icon]").catch(() => undefined);

// ---------- Chargement ----------
async function load() {
  loadPlan().catch(() => { $("#planTitle").textContent = "Informations indisponibles pour le moment"; });
  loadParentQuota().catch(() => setStatus($("#parentLumaStatus"), "Réglage indisponible pour le moment.", true));
  const username = getSessionInfo().username || "Compte Lumaris";
  $("#accountIdentity").textContent = username;
  $("#accountAvatar").textContent = username.trim().charAt(0).toLocaleUpperCase("fr-FR") || "L";
  try {
    const data = await call("", "GET");
    renderProfile(data.profile);
    renderNotifications(data.notifications || [], data.unread || 0);
    fetchSessions();
  } catch (err) {
    setStatus($("#profileStatus"), `Chargement impossible : ${err.message}`, true);
    fetchSessions();
  }
}

load();
