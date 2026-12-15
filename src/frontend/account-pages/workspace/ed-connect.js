// ÉcoleDirecte reconnect flow — ÉcoleDirecte bloque les workers (IP relais +
// CORS). The only working path is the "Lumaris ED Connect" browser extension:
// it rewrites Origin/Referer, injects Access-Control-Allow-Origin, captures
// the GTK cookie and auto-injects X-GTK + Cookie on every POST. The whole
// login (identifiant + mot de passe + QCM 2FA) then runs in the page from the
// user's residential IP, and the result is POSTed to /api/ed/session/full.

import { authedFetch } from "/lib/auth.js";
import { icon as uiIcon } from "/lib/ui-icons.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** True when an apiEd response means "the ED session is cold". */
export function isEdCold(data) {
  if (!data || typeof data !== "object") return false;
  if (data.ed_session_cold === true) return true;
  const msg = String(data.error || "");
  return /GTK|relais|Accès par relais/i.test(msg);
}

const ED_API = "https://api.ecoledirecte.com/v3";
// Version de l'app mobile ED — doit être récente : doubleauth refuse les
// tokens émis sous une version trop ancienne (code 520).
const ED_VER = "4.101.4";
// Même User-Agent que le worker ED (edUserAgent() dans informations.ts).
const ED_UA = "Lumaris-Dashboard/1.0";

// Mémoire locale des réponses au QCM 2FA — localStorage, par navigateur
// (équivalent du Keychain ed_qcm_answers côté iOS). Une question répondue
// une fois est auto-résolue aux prochaines connexions sans solliciter
// l'utilisateur. JSON {question_normalisée: proposition}.
const QCM_STORE_KEY = "lumaris_ed_qcm_answers";
const normQcm = (s) => String(s ?? "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
function qcmMemoryLoad() {
  try { return JSON.parse(localStorage.getItem(QCM_STORE_KEY) || "{}") || {}; }
  catch { return {}; }
}
// Proposition mémorisée pour cette question, ou null si inconnue / choix
// qui n'est plus proposé (ED varie les propositions d'une session à l'autre).
function qcmMemoryAnswer(question, propositions) {
  const stored = qcmMemoryLoad()[normQcm(question)];
  if (!stored) return null;
  const target = normQcm(stored);
  return (propositions || []).find((p) => normQcm(p) === target) || null;
}
function qcmMemoryRecord(question, answer) {
  if (!question || !answer) return;
  try {
    const map = qcmMemoryLoad();
    map[normQcm(question)] = answer;
    localStorage.setItem(QCM_STORE_KEY, JSON.stringify(map));
  } catch { /* quota / mode privé — best-effort */ }
}

export function edExtensionReady() {
  return !!window.__LUMARIS_ED_CONNECT;
}

// Vrai si l'extension peut faire la connexion automatique (capture GTK via
// webRequest). Faux sur Safari — le frontend doit alors rester sur les
// méthodes manuelles même si l'extension est détectée.
export function edExtensionGtkAuto() {
  const ext = window.__LUMARIS_ED_CONNECT;
  return !!ext && ext.gtkAuto !== false;
}

// Miroir de edPost côté worker : renvoie { json, xToken } où xToken est le
// header de réponse « x-token » (exposé par l'extension via
// Access-Control-Expose-Headers) — comme tokenFromHeader dans edLogin.
async function edPost(url, { token, twoFaToken, body }) {
  const headers = {
    "Content-Type": "application/x-www-form-urlencoded",
    "User-Agent": ED_UA,
    "Accept": "application/json, text/plain, */*",
  };
  if (token) headers["X-Token"] = token;
  // Le 2FA-Token émis par le login 250 est exigé sur doubleauth.awp.
  if (twoFaToken) headers["2FA-Token"] = twoFaToken;
  const res = await fetch(url, { method: "POST", headers, body });
  const json = await res.json().catch(() => ({}));
  return {
    json,
    xToken: res.headers.get("x-token") || "",
    twoFaToken: res.headers.get("2fa-token") || "",
    xGtk: res.headers.get("x-gtk") || "",
  };
}

function waitEdGtk(timeoutMs = 10000) {
  return new Promise((resolve) => {
    const start = Date.now();
    const tick = () => {
      if (window.__LUMARIS_ED_GTK) return resolve(window.__LUMARIS_ED_GTK);
      if (Date.now() - start > timeoutMs) return resolve(null);
      setTimeout(tick, 200);
    };
    tick();
  });
}

// Miroir de fetchGtk() dans informations.ts : GET login.awp?gtk=1 — les
// cookies Set-Cookie sont capturés par l'extension (webRequest) et injectés
// en X-GTK/Cookie sur les POST ; la page récupère gtk + cookies via
// window.__LUMARIS_ED_*.
async function edFetchGtk() {
  window.__LUMARIS_ED_GTK = null;
  window.__LUMARIS_ED_COOKIES = null;
  try {
    await fetch(`${ED_API}/login.awp?gtk=1&v=${ED_VER}`, {
      headers: { "User-Agent": ED_UA, "Accept": "application/json, text/plain, */*" },
    });
  } catch { /* l'extension observe quand même la réponse */ }
  const gtk = await waitEdGtk();
  if (!gtk) return null;
  return { gtk, cookies: window.__LUMARIS_ED_COOKIES || [] };
}

// Miroir de edLogin() : POST login.awp avec data={identifiant,motdepasse,
// isRelogin,uuid[,fa]} — X-Gtk/Cookie injectés par l'extension, X-Token lu
// depuis le header de réponse (fallback json.token comme le worker).
async function edLogin(user, pass, { gtk, isRelogin = false, fa = null, cn = null, cv = null }) {
  const payload = { identifiant: user, motdepasse: pass, isReLogin: isRelogin, uuid: "" };
  // cn/cv au niveau racine EN PLUS de fa[] — comme le client web ED.
  if (cn) payload.cn = cn;
  if (cv) payload.cv = cv;
  if (Array.isArray(fa) && fa.length > 0) payload.fa = fa;
  const res = await edPost(`${ED_API}/login.awp?v=${ED_VER}`, {
    body: new URLSearchParams({ data: JSON.stringify(payload) }).toString(),
  });
  const { json, xToken, twoFaToken, xGtk } = res;
  const dataToken = json?.data?.token || "";
  return {
    json,
    token: xToken || json.token || dataToken,
    twoFaToken,
    gtk,
    cookies: window.__LUMARIS_ED_COOKIES || [],
  };
}

const b64e = (s) => btoa(unescape(encodeURIComponent(s)));

// Miroir exact du script de login du worker ED (informations.ts) :
// fetchGtk → edLogin → (250) doubleauth?verbe=get → onQcm → verbe=post →
// getGtk → edLogin isRelogin:false + fa → session {json, gtk, cookies, token}.
// onQcm(props, question) doit résoudre avec la proposition choisie (déjà
// décodée) ou null pour annuler.
async function runEdNativeFlow({ user, pass, onStatus, onQcm }) {
  onStatus?.("Récupération du GTK…");
  let gtkRes = await edFetchGtk();
  if (!gtkRes) throw new Error("GTK non reçu — vérifie que l'extension Lumaris ED Connect est active sur cette page.");
  let { gtk, cookies } = gtkRes;

  onStatus?.("Connexion à ÉcoleDirecte…");
  let first = await edLogin(user, pass, { gtk, isRelogin: false });
  let session = first;

  if (first.json.code === 250) {
    const pendingToken = first.token || first.json?.data?.token || "";
    if (!pendingToken) throw new Error(`Token absent sur le login 250: ${JSON.stringify(first.json)}`);
    // data.totp=true → 2FA par application (code à 6 chiffres), pas le
    // questionnaire à choix — doubleauth.awp répondrait 520 « token invalide ».
    if (first.json?.data?.totp === true) {
      throw new Error("ÉcoleDirecte exige une vérification par application (TOTP) — désactive-la dans les réglages ED ou reconnecte-toi sur ecoledirecte.com");
    }
    onStatus?.("Vérification 2FA demandée…");

    // verbe=get — X-Token (du login) + 2FA-Token exigés ; X-Token tourne à
    // chaque réponse et est recapturé pour la suite.
    const challengeRes = await edPost(`${ED_API}/connexion/doubleauth.awp?verbe=get&v=${ED_VER}`, {
      token: pendingToken,
      twoFaToken: first.twoFaToken,
      body: new URLSearchParams({ data: JSON.stringify({}) }).toString(),
    });
    const challenge = challengeRes.json;
    if (challenge.code === 520) {
      throw new Error(`Token invalide pendant l'accès au QCM: ${JSON.stringify(challenge).slice(0, 200)}`);
    }
    if (challenge.code !== 200 || !challenge.data) {
      throw new Error(`QCM 2FA introuvable: ${JSON.stringify(challenge).slice(0, 200)}`);
    }
    const question = challenge.data.question ? atob(challenge.data.question) : null;
    const propositions = Array.isArray(challenge.data.propositions)
      ? challenge.data.propositions.map((p) => { try { return atob(p); } catch { return ""; } }).filter(Boolean)
      : [];
    if (!question || propositions.length === 0) {
      throw new Error(`QCM 2FA introuvable: ${JSON.stringify(challenge).slice(0, 200)}`);
    }

    // Mémoire locale d'abord : une question déjà résolue est auto-répondue
    // sans afficher le sélecteur ; sinon on pose la question à l'utilisateur
    // et on mémorise sa réponse une fois validée par ED.
    let selected = qcmMemoryAnswer(question, propositions);
    if (selected) {
      onStatus?.("Réponse 2FA connue — validation…");
    } else {
      onStatus?.("Vérification 2FA demandée…");
      selected = await onQcm(propositions, question);
      if (!selected) throw new Error("Vérification 2FA annulée.");
    }

    // verbe=post + relogin fa — cn/cv au niveau racine ET dans fa[], comme le
    // client web ED (fa seul fait rejeter le challenge).
    const curToken = challengeRes.xToken || pendingToken;
    const curTwoFa = challengeRes.twoFaToken || first.twoFaToken || "";
    const qcmRes = await edPost(`${ED_API}/connexion/doubleauth.awp?verbe=post&v=${ED_VER}`, {
      token: curToken,
      twoFaToken: curTwoFa,
      body: new URLSearchParams({ data: JSON.stringify({ choix: b64e(selected) }) }).toString(),
    });
    const qcmJson = qcmRes.json;
    if (qcmJson.code !== 200 || !qcmJson.data?.cn || !qcmJson.data?.cv) {
      throw new Error(`Échec QCM: ${JSON.stringify(qcmJson)}`);
    }
    // Réponse validée par ED → mémorisée localement (localStorage).
    qcmMemoryRecord(question, selected);

    // getGtk côté worker : gtk=1 frais, sinon GTK précédent (cached).
    const gtk2 = await edFetchGtk();
    if (gtk2) { gtk = gtk2.gtk; cookies = gtk2.cookies; }
    session = await edLogin(user, pass, {
      gtk, isRelogin: false,
      cn: qcmJson.data.cn,
      cv: qcmJson.data.cv,
      fa: [{ cn: qcmJson.data.cn, cv: qcmJson.data.cv, uniq: false }],
    });
  }

  if (session.json.code !== 200) {
    throw new Error(session.json.message || `Login failed with code ${session.json.code}`);
  }
  const token = session.token || session.json.token || session.json?.data?.token;
  const eleveId = session.json.data?.accounts?.[0]?.id;
  if (!token || !eleveId) throw new Error("Session ÉcoleDirecte incomplète — réessaie.");

  onStatus?.("Récupération des données…");
  const now = new Date();
  const yr = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
  const get = async (u, body) => (await edPost(u, {
    token,
    body: new URLSearchParams({ data: body || "{}" }).toString(),
  })).json;
  const payloads = {};
  payloads.timetable = await get(`${ED_API}/eleves/${eleveId}/emploidutemps.awp?verbe=get&v=${ED_VER}`,
    JSON.stringify({ dateDebut: `${yr}-09-01`, dateFin: `${yr + 1}-08-31`, avecTrous: true }));
  payloads.homeworks = await get(`${ED_API}/Eleves/${eleveId}/cahierdetexte.awp?verbe=get&v=${ED_VER}`,
    JSON.stringify({ anneeScolaire: "" }));
  payloads.grades = {
    notes: await get(`${ED_API}/eleves/${eleveId}/notes.awp?verbe=get&v=${ED_VER}`, '{"anneeScolaire":""}'),
    timeline: await get(`${ED_API}/eleves/${eleveId}/timeline.awp?verbe=get&v=${ED_VER}`, "{}"),
  };
  return { token, gtk, cookies, eleveId, json: session.json, informations: session.json, payloads };
}

// ---------- Install guide ----------

function detectBrowser() {
  const ua = navigator.userAgent;
  if (/edg\//i.test(ua)) return "edge";
  if (/opr\//i.test(ua) || /opera/i.test(ua)) return "opera";
  if (/firefox/i.test(ua)) return "firefox";
  if (/safari/i.test(ua) && !/chrome|chromium/i.test(ua)) return "safari";
  return "chrome";
}

// Fiches d'installation par navigateur : chaque carte propose le téléchargement
// direct de l'archive (.zip) + la marche à suivre une fois dézippée.
const EXT_ZIP = (b) => `/ed-extension/lumaris-ed-connect-${b}.zip`;

const BROWSER_INSTALL = {
  chrome: {
    name: "Google Chrome",
    steps: [
      "Télécharge l’archive et dézippe-la — tu obtiens un dossier <code>lumaris-ed-connect</code>",
      "Ouvre <code>chrome://extensions</code> et active le <strong>mode développeur</strong> (en haut à droite)",
      "Clique <strong>« Charger l’extension non empaquetée »</strong> et sélectionne le dossier <code>lumaris-ed-connect</code>",
      "Reviens ici et clique <strong>« Vérifier l’installation »</strong>",
    ],
  },
  edge: {
    name: "Microsoft Edge",
    steps: [
      "Télécharge l’archive et dézippe-la — tu obtiens un dossier <code>lumaris-ed-connect</code>",
      "Ouvre <code>edge://extensions</code> et active le <strong>mode développeur</strong> (en bas à gauche)",
      "Clique <strong>« Charger l’extension non empaquetée »</strong> et sélectionne le dossier <code>lumaris-ed-connect</code>",
      "Reviens ici et clique <strong>« Vérifier l’installation »</strong>",
    ],
  },
  opera: {
    name: "Opera",
    steps: [
      "Télécharge l’archive et dézippe-la — tu obtiens un dossier <code>lumaris-ed-connect</code>",
      "Ouvre <code>opera://extensions</code> et active le <strong>mode développeur</strong>",
      "Clique <strong>« Charger l’extension non empaquetée »</strong> et sélectionne le dossier <code>lumaris-ed-connect</code>",
      "Reviens ici et clique <strong>« Vérifier l’installation »</strong>",
    ],
  },
  firefox: {
    name: "Firefox",
    steps: [
      "Télécharge l’archive et dézippe-la — tu obtiens un dossier <code>lumaris-ed-connect</code>",
      "Ouvre <code>about:debugging#/runtime/this-firefox</code> et clique <strong>« Charger un module temporaire… »</strong>",
      "Sélectionne le fichier <code>manifest.json</code> dans le dossier <code>lumaris-ed-connect</code>",
      "Reviens ici et clique <strong>« Vérifier l’installation »</strong> — l’extension temporaire disparaît à la fermeture de Firefox",
    ],
  },
};

function browserCardHTML(id, detected) {
  const b = BROWSER_INSTALL[id];
  return `
    <div class="edc-browser${detected ? " is-detected" : ""}">
      <div class="edc-browser-head">
        <strong>${b.name}</strong>
        ${detected ? `<span class="edc-badge">Navigateur détecté</span>` : ""}
      </div>
      <ol class="edc-steps">${b.steps.map((s) => `<li>${s}</li>`).join("")}</ol>
      <a class="ws-btn ws-btn-primary edc-dl" href="${EXT_ZIP(id)}" download>Télécharger pour ${b.name} (.zip)</a>
    </div>`;
}

function installGuideHTML(browser) {
  const detected = BROWSER_INSTALL[browser] ? browser : null;
  const primary = detected || "chrome";
  const others = Object.keys(BROWSER_INSTALL).filter((b) => b !== primary);
  return `
    <div class="edc-install">
      <p class="edc-lead"><strong>Extension requise.</strong> ÉcoleDirecte bloque nos serveurs — la connexion passe par l’extension <strong>Lumaris ED Connect</strong>, qui fait le login (identifiants + QCM) directement dans ton navigateur :</p>
      ${browserCardHTML(primary, detected === primary)}
      <p class="edc-alt-title">Autres navigateurs</p>
      <div class="edc-browser-grid">${others.map((b) => browserCardHTML(b, false)).join("")}</div>
      <div class="edc-browser edc-browser-safari">
        <div class="edc-browser-head"><strong>Safari</strong></div>
        <p class="edc-note" style="margin:0">Safari ne peut pas installer d’extension hors App Store. Le plus simple : connecte-toi depuis Chrome, Edge, Firefox ou Opera — la session est enregistrée côté serveur et Safari en profitera aussi. Sur iPhone/iPad : ouvre l’app Lumaris → Emploi du temps → « Reconnecter ÉcoleDirecte », connexion native sans extension.</p>
      </div>
      <button class="ws-btn ws-btn-ghost" type="button" data-recheck>Vérifier l’installation</button>
      <p class="edc-note">Une fois l’extension installée et activée sur ce site, entre tes identifiants ci-dessous et tout se fait en un clic.</p>
    </div>`;
}

export function openEdConnectModal({ onDone, onCancel, toast } = {}) {
  // Root dédié : modalRoot est partagé par toutes les autres modals du
  // workspace — l'utiliser ici ferait disparaître la fenêtre ED dès
  // qu'une autre modale s'ouvre (fermeture « sauvage »).
  let root = document.getElementById("edConnectModalRoot");
  if (!root) {
    root = document.createElement("div");
    root.id = "edConnectModalRoot";
    root.className = "ws-modal-root";
    document.body.appendChild(root);
  }
  root.hidden = false;
  const title = "Reconnecter ÉcoleDirecte";

  const render = () => {
    const auto = edExtensionGtkAuto();
    root.innerHTML = `
    <div class="ws-modal-backdrop">
      <div class="ws-modal edc-modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="ws-modal-head"><h2>${esc(title)}</h2><button class="ws-icon-btn" type="button" data-close>${uiIcon("x", 13)}</button></div>
        <div class="ws-modal-body">
          ${auto ? `
          <div class="edc-native">
            <p class="edc-lead"><strong>Extension Lumaris ED Connect détectée</strong> — connexion automatique en un clic, directement depuis ton navigateur. Identifiant + mot de passe + QCM, rien d'autre à faire :</p>
            <label>Identifiant ÉcoleDirecte <input class="edc-input" data-native-user autocomplete="username" placeholder="prenom.nom"></label>
            <label>Mot de passe ÉcoleDirecte <input class="edc-input" data-native-pass type="password" autocomplete="current-password"></label>
            <button class="ws-btn ws-btn-primary" type="button" data-native-go>Tout connecter</button>
            <p class="edc-note" data-native-status hidden></p>
            <div data-native-qcm hidden></div>
            <p class="edc-error" data-native-error hidden></p>
          </div>` : installGuideHTML(detectBrowser())}
        </div>
        <div class="ws-modal-foot">
          <button class="ws-btn ws-btn-ghost" type="button" data-close>Annuler</button>
        </div>
      </div>
    </div>`;

    const close = (value) => { root.hidden = true; root.innerHTML = ""; value ? onDone?.() : onCancel?.(); };
    root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => close(false)));
    root.querySelector(".ws-modal-backdrop").addEventListener("click", (e) => { if (e.target.classList.contains("ws-modal-backdrop")) close(false); });

    root.querySelector("[data-recheck]")?.addEventListener("click", () => {
      if (edExtensionGtkAuto()) render();
      else toast?.("Extension toujours introuvable — vérifie qu'elle est activée sur lumaris.fr.");
    });

    if (auto) wireNativeFlow(root, close, toast);
    else setTimeout(() => root.querySelector("[data-recheck]")?.focus(), 50);
  };

  render();
}

// ---------- Manual credential refresh ----------
// « Actualiser » buttons (Notes, Planning): the client asks for the stored
// D1 data first (the views already render `cached` snapshots), then this
// modal collects the ÉcoleDirecte identifiant + mot de passe and POSTs them
// to /api/ed/session/login — the worker logs in server-side, caches the
// session and kicks the D1 refresh jobs. The 2FA QCM is relayed inline.
export function openEdRefreshModal({ onDone, toast } = {}) {
  let root = document.getElementById("edRefreshModalRoot");
  if (!root) {
    root = document.createElement("div");
    root.id = "edRefreshModalRoot";
    root.className = "ws-modal-root";
    document.body.appendChild(root);
  }
  root.hidden = false;

  const render = () => {
    root.innerHTML = `
    <div class="ws-modal-backdrop">
      <div class="ws-modal edc-modal" role="dialog" aria-modal="true" aria-label="Actualiser ÉcoleDirecte">
        <div class="ws-modal-head"><h2>Actualiser ÉcoleDirecte</h2><button class="ws-icon-btn" type="button" data-close>${uiIcon("x", 13)}</button></div>
        <div class="ws-modal-body">
          <div class="edc-native">
            <p class="edc-lead">La mise à jour automatique a échoué — connecte-toi avec ton identifiant ÉcoleDirecte pour relancer la synchronisation (notes, devoirs, emploi du temps).</p>
            <label>Identifiant ÉcoleDirecte <input class="edc-input" data-rf-user autocomplete="username" placeholder="prenom.nom"></label>
            <label>Mot de passe ÉcoleDirecte <input class="edc-input" data-rf-pass type="password" autocomplete="current-password"></label>
            <button class="ws-btn ws-btn-primary" type="button" data-rf-go>Actualiser</button>
            <p class="edc-note" data-rf-status hidden></p>
            <div data-rf-qcm hidden></div>
            <p class="edc-error" data-rf-error hidden></p>
          </div>
        </div>
        <div class="ws-modal-foot">
          <button class="ws-btn ws-btn-ghost" type="button" data-close>Annuler</button>
        </div>
      </div>
    </div>`;

    const close = (ok) => { root.hidden = true; root.innerHTML = ""; if (ok) onDone?.(); };
    root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => close(false)));
    root.querySelector(".ws-modal-backdrop").addEventListener("click", (e) => { if (e.target.classList.contains("ws-modal-backdrop")) close(false); });

    wireRefresh(root, close, toast);
    setTimeout(() => root.querySelector("[data-rf-user]")?.focus(), 50);
  };

  render();
}

function wireRefresh(root, close, toast) {
  const userInput = root.querySelector("[data-rf-user]");
  const passInput = root.querySelector("[data-rf-pass]");
  const goBtn = root.querySelector("[data-rf-go]");
  const statusEl = root.querySelector("[data-rf-status]");
  const qcmEl = root.querySelector("[data-rf-qcm]");
  const errorEl = root.querySelector("[data-rf-error]");

  const setStatus = (msg) => { statusEl.hidden = !msg; statusEl.textContent = msg || ""; };
  const setError = (msg) => { errorEl.hidden = !msg; errorEl.textContent = msg || ""; };

  const post = async (path, payload) => {
    const res = await authedFetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, data };
  };

  const askQcm = (question, propositions) => new Promise((resolve) => {
    qcmEl.hidden = false;
    qcmEl.innerHTML = `
      <div class="edc-qcm">
        ${question ? `<p class="edc-note"><strong>Question :</strong> ${esc(question)}</p>` : ""}
        <p class="edc-note">Vérification 2FA ÉcoleDirecte — choisis la bonne proposition :</p>
        ${propositions.map((p, i) => `<button class="ws-btn ws-btn-ghost edc-qcm-choice" type="button" data-i="${i}">${i + 1}. ${esc(p)}</button>`).join("")}
        <button class="ws-btn ws-btn-ghost" type="button" data-qcm-cancel>Annuler</button>
      </div>`;
    qcmEl.querySelectorAll("[data-i]").forEach((b) => b.addEventListener("click", () => {
      qcmEl.hidden = true; qcmEl.innerHTML = "";
      resolve(Number(b.dataset.i));
    }));
    qcmEl.querySelector("[data-qcm-cancel]").addEventListener("click", () => {
      qcmEl.hidden = true; qcmEl.innerHTML = "";
      resolve(null);
    });
  });

  goBtn.addEventListener("click", async () => {
    const username = userInput.value.trim();
    const password = passInput.value;
    if (!username || !password) { setError("Identifiant et mot de passe requis."); return; }
    setError(null);
    goBtn.disabled = true;
    const label = goBtn.textContent;
    try {
      setStatus("Connexion à ÉcoleDirecte…");
      let { ok, data } = await post("/api/ed/session/login", { username, password });
      // 2FA relay — same /qcm endpoint the cold-session flow uses. La
      // mémoire locale (localStorage) auto-répond aux questions déjà
      // résolues ; sinon l'utilisateur choisit et sa réponse est mémorisée.
      while (data?.qcm_required) {
        const q = data.question;
        const props = data.propositions || [];
        const known = qcmMemoryAnswer(q, props);
        const choice = known !== null ? props.indexOf(known) : await askQcm(q, props);
        if (choice === null || choice < 0) throw new Error("Vérification 2FA annulée.");
        setStatus("Validation 2FA…");
        ({ ok, data } = await post("/api/ed/qcm", { choice }));
        if (ok && !data?.error && q) qcmMemoryRecord(q, props[choice]);
      }
      if (!ok || data?.error) {
        throw new Error(data?.error || `HTTP ${ok ? "?" : "err"}`);
      }
      // Success shapes: { ok:true } from session/login, or the raw session
      // object { json, token } returned by /qcm.
      if (!(data?.ok || data?.token || data?.json)) {
        throw new Error(data?.error || "Réponse ÉcoleDirecte invalide");
      }
      toast?.("ÉcoleDirecte actualisé — synchronisation lancée.");
      close(true);
    } catch (err) {
      setStatus(null);
      setError(err.message || "Actualisation impossible");
      goBtn.disabled = false;
      goBtn.textContent = label;
    }
  });
}

// Wires the automatic in-page ED flow (requires the Lumaris ED Connect
// extension): credentials → gtk=1 → login → optional 2FA picker → data
// fetches → POST /api/ed/session/full.
function wireNativeFlow(root, close, toast) {
  const userInput = root.querySelector("[data-native-user]");
  const passInput = root.querySelector("[data-native-pass]");
  const goBtn = root.querySelector("[data-native-go]");
  const statusEl = root.querySelector("[data-native-status]");
  const qcmEl = root.querySelector("[data-native-qcm]");
  const errorEl = root.querySelector("[data-native-error]");

  const setStatus = (msg) => { statusEl.hidden = !msg; statusEl.textContent = msg || ""; };
  const setError = (msg) => { errorEl.hidden = !msg; errorEl.textContent = msg || ""; };

  const askQcm = (props, question) => new Promise((resolve) => {
    qcmEl.hidden = false;
    qcmEl.innerHTML = `
      <div class="edc-qcm">
        ${question ? `<p class="edc-note"><strong>Question :</strong> ${esc(question)}</p>` : ""}
        <p class="edc-note">Choisis la bonne proposition :</p>
        ${props.map((p, i) => `<button class="ws-btn ws-btn-ghost edc-qcm-choice" type="button" data-i="${i}">${i + 1}. ${esc(p)}</button>`).join("")}
        <button class="ws-btn ws-btn-ghost" type="button" data-qcm-cancel>Annuler</button>
      </div>`;
    qcmEl.querySelectorAll("[data-i]").forEach((b) => b.addEventListener("click", () => {
      qcmEl.hidden = true;
      qcmEl.innerHTML = "";
      resolve(props[Number(b.dataset.i)]);
    }));
    qcmEl.querySelector("[data-qcm-cancel]").addEventListener("click", () => {
      qcmEl.hidden = true;
      qcmEl.innerHTML = "";
      resolve(null);
    });
  });

  goBtn.addEventListener("click", async () => {
    const user = userInput.value.trim();
    const pass = passInput.value;
    if (!user || !pass) { setError("Identifiant et mot de passe requis."); return; }
    setError(null);
    goBtn.disabled = true;
    const label = goBtn.textContent;
    try {
      const session = await runEdNativeFlow({ user, pass, onStatus: setStatus, onQcm: askQcm });
      setStatus("Envoi à Lumaris…");
      const res = await authedFetch("/api/ed/session/full", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: session.token,
          cookies: session.cookies,
          gtk: session.gtk || window.__LUMARIS_ED_GTK || "",
          eleveId: session.eleveId,
          json: session.json,
          informations: session.informations,
          payloads: session.payloads,
        }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || out?.error) throw new Error(out?.error || `HTTP ${res.status}`);
      toast?.("ÉcoleDirecte connecté — données synchronisées.");
      close(true);
    } catch (err) {
      setStatus(null);
      setError(err.message || "Connexion impossible");
      goBtn.disabled = false;
      goBtn.textContent = label;
    }
  });
  setTimeout(() => userInput.focus(), 50);
}
