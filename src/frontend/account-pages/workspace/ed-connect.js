// ÉcoleDirecte login flow. The browser extension supports direct browser
// requests; login and 2FA stay in this page, and only filtered feeds go to
// Lumaris for synchronization.

import { appStoreUrl } from "/lib/app-store.js";
import { icon as uiIcon } from "/lib/ui-icons.js";
import { saveEdDirectSession, syncEdImport } from "./ed-direct.js";
import { homeworkDatesMissingDetails, mergeHomeworkDayDetails, nextThreeMonthRange } from "./ed-import-data.js";
import { assertEdRequestsAllowed } from "./ed-policy.js";
import { edBridgeReady, edDeviceFields, edFetch } from "./ed-transport.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const ED_API = "https://api.ecoledirecte.com/v3";
// Version de l'app mobile ED — doit être récente : doubleauth refuse les
// tokens émis sous une version trop ancienne (code 520).
const ED_VER = "4.101.4";
// Set before the page reloads to look for the extension, so that the window
// opens again by itself.
const RECHECK_KEY = "lumaris_ed_recheck";

export function edExtensionReady() {
  hydrateExtensionInfo();
  return !!window.__LUMARIS_ED_CONNECT;
}

// Vrai si l'extension peut faire la connexion automatique : capture du GTK
// sur Chrome, Edge, Opera et Firefox, relais par l'app Lumaris sur Safari.
// Faux avec l'ancienne extension Safari (versions 1.x).
export function edExtensionGtkAuto() {
  hydrateExtensionInfo();
  const ext = window.__LUMARIS_ED_CONNECT;
  return !!ext && ext.gtkAuto !== false;
}

// Navigateur pour lequel l'extension a été construite (chrome, edge, opera,
// firefox, safari) — null si le marqueur est ancien et ne le porte pas.
export function edExtensionBrowser() {
  hydrateExtensionInfo();
  return window.__LUMARIS_ED_CONNECT?.browser || null;
}

// Handshake actif : la page demande et le content script répond, même quand le
// marqueur passif a été manqué (script injecté après le chargement du module).
export function pingEdExtension(timeoutMs = 1500) {
  return new Promise((resolve) => {
    const challenge = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    let done = false;
    let timer;
    const finish = (info) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener("lumaris-ed-connect-ready", onReady);
      resolve(info || null);
    };
    const onReady = (event) => {
      const info = parseBridgeDetail(event.detail);
      if (!info || info.challenge !== challenge || typeof info.gtkAuto !== "boolean") return;
      const { challenge: _challenge, ...verifiedInfo } = info;
      window.__LUMARIS_ED_CONNECT = verifiedInfo;
      finish(verifiedInfo);
    };
    window.addEventListener("lumaris-ed-connect-ready", onReady);
    timer = setTimeout(() => {
      // A marker can survive after the extension was disabled. A timeout means
      // there was no live content-script response in this tab.
      window.__LUMARIS_ED_CONNECT = null;
      try { document.documentElement?.removeAttribute("data-lumaris-ed-connect"); } catch { /* detached document */ }
      finish(null);
    }, timeoutMs);
    try { window.dispatchEvent(new CustomEvent("lumaris-ed-connect-ping", { detail: challenge })); } catch { /* no listener */ }
  });
}

function parseBridgeDetail(detail) {
  if (typeof detail !== "string") return detail && typeof detail === "object" ? detail : null;
  try { return JSON.parse(detail); } catch { return null; }
}

function hydrateExtensionInfo() {
  try {
    const raw = document.documentElement?.dataset?.lumarisEdConnect;
    if (raw && !window.__LUMARIS_ED_CONNECT) window.__LUMARIS_ED_CONNECT = JSON.parse(raw);
    const gtk = document.documentElement?.dataset?.lumarisEdGtk;
    if (gtk && !window.__LUMARIS_ED_GTK) window.__LUMARIS_ED_GTK = gtk;
  } catch { /* malformed extension marker */ }
}

window.addEventListener("lumaris-ed-connect-ready", (event) => {
  const info = parseBridgeDetail(event.detail);
  if (info && typeof info.gtkAuto === "boolean") window.__LUMARIS_ED_CONNECT = info;
});
window.addEventListener("lumaris-ed-gtk", (event) => {
  const data = parseBridgeDetail(event.detail);
  if (typeof data?.gtk === "string" && data.gtk) window.__LUMARIS_ED_GTK = data.gtk;
});
hydrateExtensionInfo();

// Miroir de edPost côté worker : renvoie { json, xToken } où xToken est le
// header de réponse « x-token » (exposé par l'extension via
// Access-Control-Expose-Headers) — comme tokenFromHeader dans edLogin.
async function edPost(url, { token, twoFaToken, body }) {
  await assertEdRequestsAllowed();
  const headers = {
    "Content-Type": "application/x-www-form-urlencoded",
    "Accept": "application/json, text/plain, */*",
  };
  if (token) headers["X-Token"] = token;
  // Le 2FA-Token émis par le login 250 est exigé sur doubleauth.awp.
  if (twoFaToken) headers["2FA-Token"] = twoFaToken;
  const res = await edFetch(url, { method: "POST", headers, body });
  const json = await res.json().catch(() => ({}));
  return {
    json,
    xToken: res.headers.get("x-token") || "",
    twoFaToken: res.headers.get("2fa-token") || "",
    xGtk: res.headers.get("x-gtk") || "",
  };
}

function waitEdGtk(timeoutMs) {
  return new Promise((resolve) => {
    const start = Date.now();
    const tick = () => {
      hydrateExtensionInfo();
      if (window.__LUMARIS_ED_GTK) return resolve(window.__LUMARIS_ED_GTK);
      if (Date.now() - start > timeoutMs) return resolve(null);
      setTimeout(tick, 200);
    };
    tick();
  });
}

// GET login.awp?gtk=1 — les
// cookies Set-Cookie sont capturés par l'extension (webRequest) et injectés
// en X-GTK/Cookie sur les POST ; la page ne reçoit que le GTK.
async function edFetchGtk({ reset = false } = {}) {
  await assertEdRequestsAllowed();
  if (edBridgeReady()) {
    // Le premier appel peut ne donner qu'un cookie anti-robot : le second,
    // qui le renvoie, ouvre alors la session.
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await edFetch(`${ED_API}/login.awp?gtk=1&v=${ED_VER}`, {}, { reset: reset && attempt === 0 });
      if (res.edSession) return { gtk: "", cookies: [] };
    }
    throw new Error("ÉcoleDirecte n’a pas ouvert de session. Réessaie dans quelques minutes.");
  }
  window.__LUMARIS_ED_GTK = null;
  document.documentElement?.removeAttribute("data-lumaris-ed-gtk");
  // Même règle que ci-dessus : deux essais, le second avec le cookie anti-robot.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await fetch(`${ED_API}/login.awp?gtk=1&v=${ED_VER}`, {
        headers: { "Accept": "application/json, text/plain, */*" },
        credentials: "omit",
        cache: "no-store",
      });
    } catch { /* l'extension observe quand même la réponse */ }
    const gtk = await waitEdGtk(attempt ? 8000 : 4000);
    if (gtk) return { gtk, cookies: [] };
  }
  return null;
}

// POST login.awp with login data held only in this page flow. The extension
// injects X-Gtk/Cookie; the token is read from the response header or ED JSON.
async function edLogin(user, pass, { gtk, isRelogin = false, fa = null, cn = null, cv = null }) {
  const payload = { identifiant: user, motdepasse: pass, isReLogin: isRelogin, uuid: "", ...edDeviceFields() };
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
    cookies: [],
  };
}

const b64e = (s) => btoa(unescape(encodeURIComponent(s)));
// Les textes ED sont en UTF-8 : atob seul abîme les accents (« février »),
// et la réponse renvoyée serait alors refusée.
const b64d = (s) => {
  const raw = atob(s);
  try { return decodeURIComponent(escape(raw)); } catch { return raw; }
};

// Complete direct login on the user's device:
// fetchGtk → edLogin → (250) doubleauth?verbe=get → onQcm → verbe=post →
// getGtk → edLogin isRelogin:false + fa. Credentials and the full login
// response stay in this device-side flow; only sanitized feeds are synced.
// onQcm(props, question) doit résoudre avec la proposition choisie (déjà
// décodée) ou null pour annuler.
async function runEdNativeFlow({ user, pass, onStatus, onQcm }) {
  onStatus?.("Ouverture de la session…");
  let gtkRes = await edFetchGtk({ reset: true });
  if (!gtkRes) throw new Error("ÉcoleDirecte n’a pas ouvert de session. Vérifie que l’extension est activée et autorisée sur ecoledirecte.com, recharge la page, puis réessaie.");
  let { gtk, cookies } = gtkRes;

  onStatus?.("Connexion à ÉcoleDirecte…");
  let first = await edLogin(user, pass, { gtk, isRelogin: false });
  let session = first;

  if (first.json.code === 250) {
    const pendingToken = first.token || first.json?.data?.token || "";
    if (!pendingToken) throw new Error("ÉcoleDirecte n’a pas envoyé la question de vérification. Réessaie dans quelques minutes.");
    // data.totp=true → 2FA par application (code à 6 chiffres), pas le
    // questionnaire à choix — doubleauth.awp répondrait 520 « token invalide ».
    if (first.json?.data?.totp === true) {
      throw new Error("Ton compte ÉcoleDirecte demande un code à 6 chiffres d’une application. Lumaris ne le gère pas encore : choisis la vérification par question dans les réglages d’ÉcoleDirecte.");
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
      throw new Error("La session ÉcoleDirecte a expiré avant la question. Recommence la connexion.");
    }
    if (challenge.code !== 200 || !challenge.data) {
      throw new Error("La question de vérification n’est pas disponible. Réessaie dans quelques minutes.");
    }
    const question = challenge.data.question ? b64d(challenge.data.question) : null;
    const propositions = Array.isArray(challenge.data.propositions)
      ? challenge.data.propositions.map((p) => { try { return b64d(p); } catch { return ""; } }).filter(Boolean)
      : [];
    if (!question || propositions.length === 0) {
      throw new Error("La question de vérification n’est pas lisible. Connecte-toi une fois sur ecoledirecte.com, puis réessaie.");
    }

    onStatus?.("Vérification 2FA demandée…");
    const selected = await onQcm(propositions, question);
    if (!selected) throw new Error("Vérification 2FA annulée.");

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
      throw new Error("Ce n’était pas la bonne réponse. Recommence la connexion : après plusieurs erreurs, ÉcoleDirecte peut bloquer le compte.");
    }

    // Request a fresh GTK before repeating the login after 2FA.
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
    throw new Error(session.json.message || (session.json.code === 505
      ? "Identifiant ou mot de passe ÉcoleDirecte incorrect."
      : "ÉcoleDirecte a refusé la connexion. Réessaie dans quelques minutes."));
  }
  const token = session.token || session.json.token || session.json?.data?.token;
  const eleveId = session.json.data?.accounts?.[0]?.id;
  if (!token || !eleveId) throw new Error("Session ÉcoleDirecte incomplète — réessaie.");

  onStatus?.("Récupération des données…");
  const now = new Date();
  let latestToken = token;
  const get = async (u, body) => {
    const result = await edPost(u, {
      token: latestToken,
      body: new URLSearchParams({ data: body || "{}" }).toString(),
    });
    if (result.xToken) latestToken = result.xToken;
    return result.json;
  };
  const payloads = {};
  const timetableRange = nextThreeMonthRange(now);
  payloads.timetable = await get(`${ED_API}/eleves/${eleveId}/emploidutemps.awp?verbe=get&v=${ED_VER}`,
    JSON.stringify({ dateDebut: timetableRange.start, dateFin: timetableRange.end, avecTrous: true }));
  payloads.homeworks = await get(`${ED_API}/Eleves/${eleveId}/cahierdetexte.awp?verbe=get&v=${ED_VER}`,
    JSON.stringify({ anneeScolaire: "" }));
  const homeworkDates = homeworkDatesMissingDetails(payloads.homeworks);
  for (let index = 0; index < homeworkDates.length; index++) {
    const date = homeworkDates[index];
    onStatus?.(`Récupération des consignes ED (${index + 1}/${homeworkDates.length})…`);
    try {
      const detail = await get(`${ED_API}/Eleves/${eleveId}/cahierdetexte/${date}.awp?verbe=get&v=${ED_VER}`, "{}");
      if (Number(detail?.code ?? 200) === 200) {
        payloads.homeworks = mergeHomeworkDayDetails(payloads.homeworks, date, detail);
      }
    } catch { /* conserve le devoir de la liste même si son détail échoue */ }
  }
  payloads.grades = {
    notes: await get(`${ED_API}/eleves/${eleveId}/notes.awp?verbe=get&v=${ED_VER}`, '{"anneeScolaire":""}'),
  };
  return { token: latestToken, eleveId, payloads };
}

// ---------- Install guide ----------

function detectBrowser() {
  const ua = navigator.userAgent;
  // iOS : toutes les navigatrices sont WebKit et aucune ne peut charger
  // l'extension — seul le relais Safari de l'app Lumaris fonctionne.
  if (/iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "ios";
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
      "Autorise l’accès aux sites : <strong>Extensions → Lumaris ED Connect → Permissions</strong>, puis active <code>lumaris.fr.eu.org</code> et <code>ecoledirecte.com</code>",
      "Reviens ici et clique <strong>« Vérifier l’installation »</strong>. Firefox retire ce module temporaire à chaque fermeture : il faudra alors refaire les étapes 2 et 3",
    ],
  },
};

// Safari : l'extension est fournie avec l'app Lumaris (iPhone, iPad, Mac).
function safariCardHTML(detected, platform = "safari") {
  const mac = platform === "safari" && /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints < 2;
  const iosOnly = platform === "ios";
  const store = appStoreUrl(iosOnly || !mac ? "ios" : "mac");
  const enable = iosOnly
    ? "Ouvre <strong>Réglages → Apps → Safari → Extensions</strong> et active <strong>Lumaris ED Connect</strong>"
    : mac
      ? "Dans Safari → <strong>Réglages → Extensions</strong>, coche <strong>Lumaris ED Connect</strong>"
      : "Ouvre <strong>Réglages → Apps → Safari → Extensions</strong> et active <strong>Lumaris ED Connect</strong>";
  const name = iosOnly ? "Safari / iOS" : "Safari";
  const intro = iosOnly
    ? "Sur iPhone et iPad, aucune extension ne peut être installée dans le navigateur : la connexion passe par l’app <strong>Lumaris</strong>, qui fournit l’extension à Safari."
    : "L’extension est fournie avec l’app Lumaris (iPhone, iPad, Mac).";
  return `
    <div class="edc-browser${detected ? " is-detected" : ""}">
      <div class="edc-browser-head">
        <strong>${name}</strong>
        ${detected ? `<span class="edc-badge">Navigateur détecté</span>` : ""}
      </div>
      <ol class="edc-steps">
        <li>${intro}</li>
        <li>Installe l’app <strong>Lumaris</strong> sur cet appareil et ouvre-la une fois : l’extension est incluse</li>
        <li>${enable}</li>
        <li>Autorise-la sur <code>lumaris.fr.eu.org</code></li>
        <li>Reviens ici et <strong>recharge la page</strong></li>
      </ol>
      ${store ? `<a class="ws-btn ws-btn-primary edc-dl" href="${store}">Ouvrir dans l’App Store</a>` : ""}
    </div>`;
}

function browserCardHTML(id, detected) {
  if (id === "safari") return safariCardHTML(detected, "safari");
  if (id === "ios") return safariCardHTML(detected, "ios");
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

// Avertit quand l'extension détectée a été compilée pour un autre navigateur
// (les archives chrome/edge/opera/firefox partagent le même code, mais une
// version trop ancienne ou un build Safari sans relais peut quand même poser
// problème — le message reste indicatif, la connexion tente quand même).
function extensionMismatchNote() {
  const extBrowser = edExtensionBrowser();
  const pageBrowser = detectBrowser();
  if (!extBrowser || pageBrowser === "ios" || extBrowser === pageBrowser) return "";
  const ext = window.__LUMARIS_ED_CONNECT || {};
  const names = { chrome: "Chrome", edge: "Edge", opera: "Opera", firefox: "Firefox", safari: "Safari" };
  return `<p class="edc-note">Extension détectée : build ${esc(names[extBrowser] || extBrowser)} v${esc(String(ext.version || "?"))}, navigateur actuel : ${esc(names[pageBrowser] || pageBrowser)}. Si la connexion échoue, réinstalle l’archive prévue pour ce navigateur.</p>`;
}

function installGuideHTML(browser, notFound) {
  const known = [...Object.keys(BROWSER_INSTALL), "safari", "ios"];
  const detected = known.includes(browser) ? browser : null;
  const primary = detected || "chrome";
  const others = known.filter((b) => b !== primary);
  return `
    <div class="edc-install">
      ${notFound ? `<p class="edc-error" role="alert">L’extension n’est pas détectée. Vérifie qu’elle est activée, qu’elle a accès à lumaris.fr.eu.org et que tu utilises bien le navigateur où tu l’as installée.</p>` : ""}
      <p class="edc-lead"><strong>Une extension à installer.</strong> ÉcoleDirecte refuse les connexions venant de nos serveurs. L’extension <strong>Lumaris ED Connect</strong> te connecte directement depuis ton navigateur.</p>
      ${browserCardHTML(primary, detected === primary)}
      <p class="edc-alt-title">Autres navigateurs</p>
      <div class="edc-browser-grid">${others.map((b) => browserCardHTML(b, false)).join("")}</div>
      <button class="ws-btn ws-btn-primary" type="button" data-recheck>Vérifier l’installation</button>
      <p class="edc-note">La page se recharge pour chercher l’extension. Dès qu’elle est trouvée, tu peux saisir tes identifiants ÉcoleDirecte.</p>
    </div>`;
}

/** True once after « Vérifier l’installation » reloaded the page. */
export function takeEdRecheck() {
  try {
    const at = Number(sessionStorage.getItem(RECHECK_KEY));
    sessionStorage.removeItem(RECHECK_KEY);
    return Date.now() - at < 60_000;
  } catch { return false; }
}

export function openEdConnectModal({ onDone, onCancel, toast, rechecked = false } = {}) {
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
            <p class="edc-lead"><strong>L’extension est prête.</strong> Saisis tes identifiants ÉcoleDirecte. Une question de vérification peut suivre.</p>
            ${extensionMismatchNote()}
            <label>Identifiant ÉcoleDirecte <input class="edc-input" data-native-user autocomplete="username" placeholder="prenom.nom"></label>
            <label>Mot de passe ÉcoleDirecte <input class="edc-input" data-native-pass type="password" autocomplete="current-password"></label>
            <button class="ws-btn ws-btn-primary" type="button" data-native-go>Tout connecter</button>
            <p class="edc-note" data-native-status hidden></p>
            <div data-native-qcm hidden></div>
            <p class="edc-error" data-native-error hidden></p>
          </div>` : installGuideHTML(detectBrowser(), rechecked)}
        </div>
        <div class="ws-modal-foot">
          <button class="ws-btn ws-btn-ghost" type="button" data-close>Annuler</button>
        </div>
      </div>
    </div>`;

    const close = (value) => { root.hidden = true; root.innerHTML = ""; value ? onDone?.() : onCancel?.(); };
    root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => close(false)));
    root.querySelector(".ws-modal-backdrop").addEventListener("click", (e) => { if (e.target.classList.contains("ws-modal-backdrop")) close(false); });

    root.querySelector("[data-recheck]")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      // Toujours vérifier le content script actif, même si un ancien marqueur
      // passif affirme que l’extension est installée.
      btn.disabled = true;
      const info = await pingEdExtension(1500);
      if (info) return render();
      btn.disabled = false;
      // A page opened before the installation cannot see the extension.
      try { sessionStorage.setItem(RECHECK_KEY, String(Date.now())); } catch { /* the page still reloads */ }
      location.reload();
    });

    if (auto) wireNativeFlow(root, close, toast);
    else setTimeout(() => root.querySelector("[data-recheck]")?.focus(), 50);
  };

  render();
}

// ---------- Client-side credential refresh ----------
// Credentials and the ED session stay in this browser. The import endpoint
// receives only the filtered school feeds after the direct ED requests.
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
            <p class="edc-lead">Connecte-toi à ÉcoleDirecte dans ce navigateur pour relancer la synchronisation des notes, devoirs et de l’emploi du temps. L’extension Lumaris ED Connect doit être activée.</p>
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
  const askQcm = (props, question) => new Promise((resolve) => {
    qcmEl.hidden = false;
    qcmEl.innerHTML = `<div class="edc-qcm">
      ${question ? `<p class="edc-note"><strong>Question :</strong> ${esc(question)}</p>` : ""}
      <p class="edc-note">Vérification 2FA ÉcoleDirecte — choisis la bonne proposition :</p>
      ${props.map((p, i) => `<button class="ws-btn ws-btn-ghost edc-qcm-choice" type="button" data-i="${i}">${i + 1}. ${esc(p)}</button>`).join("")}
      <button class="ws-btn ws-btn-ghost" type="button" data-qcm-cancel>Annuler</button></div>`;
    qcmEl.querySelectorAll("[data-i]").forEach((button) => button.addEventListener("click", () => {
      qcmEl.hidden = true; qcmEl.innerHTML = ""; resolve(props[Number(button.dataset.i)]);
    }));
    qcmEl.querySelector("[data-qcm-cancel]").addEventListener("click", () => {
      qcmEl.hidden = true; qcmEl.innerHTML = ""; resolve(null);
    });
  });

  goBtn.addEventListener("click", async () => {
    const user = userInput.value.trim();
    const pass = passInput.value;
    if (!user || !pass) { setError("Identifiant et mot de passe requis."); return; }
    if (!edExtensionGtkAuto()) { setError("Active l’extension Lumaris ED Connect pour actualiser ÉcoleDirecte dans ce navigateur."); return; }
    setError(null); goBtn.disabled = true;
    const label = goBtn.textContent;
    try {
      const session = await runEdNativeFlow({ user, pass, onStatus: setStatus, onQcm: askQcm });
      saveEdDirectSession({ token: session.token, eleveId: session.eleveId });
      setStatus("Synchronisation des données utiles…");
      const imported = await syncEdImport(session.payloads);
      passInput.value = "";
      const missing = [
        imported.imported?.grades !== true ? "notes" : null,
        imported.imported?.homeworks !== true ? "devoirs" : null,
      ].filter(Boolean);
      toast?.(missing.length
        ? `Emploi du temps synchronisé; ${missing.join(" et ")} indisponibles.`
        : "ÉcoleDirecte actualisé — emploi du temps, notes et devoirs synchronisés.");
      close(true);
    } catch (err) {
      setStatus(null); setError(err.message || "Actualisation impossible");
      goBtn.disabled = false; goBtn.textContent = label;
    }
  });
}

// Login and data fetch stay in the browser. The Lumaris API receives only
// sanitized grades, homework and timetable feeds.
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
    qcmEl.innerHTML = `<div class="edc-qcm">
      ${question ? `<p class="edc-note"><strong>Question :</strong> ${esc(question)}</p>` : ""}
      <p class="edc-note">Choisis la bonne proposition :</p>
      ${props.map((p, i) => `<button class="ws-btn ws-btn-ghost edc-qcm-choice" type="button" data-i="${i}">${i + 1}. ${esc(p)}</button>`).join("")}
      <button class="ws-btn ws-btn-ghost" type="button" data-qcm-cancel>Annuler</button></div>`;
    qcmEl.querySelectorAll("[data-i]").forEach((button) => button.addEventListener("click", () => {
      qcmEl.hidden = true; qcmEl.innerHTML = ""; resolve(props[Number(button.dataset.i)]);
    }));
    qcmEl.querySelector("[data-qcm-cancel]").addEventListener("click", () => {
      qcmEl.hidden = true; qcmEl.innerHTML = ""; resolve(null);
    });
  });

  goBtn.addEventListener("click", async () => {
    const user = userInput.value.trim();
    const pass = passInput.value;
    if (!user || !pass) { setError("Identifiant et mot de passe requis."); return; }
    setError(null); goBtn.disabled = true;
    const label = goBtn.textContent;
    try {
      const session = await runEdNativeFlow({ user, pass, onStatus: setStatus, onQcm: askQcm });
      saveEdDirectSession({ token: session.token, eleveId: session.eleveId });
      setStatus("Synchronisation des données utiles…");
      const imported = await syncEdImport(session.payloads);
      passInput.value = "";
      const missing = [
        imported.imported?.grades !== true ? "notes" : null,
        imported.imported?.homeworks !== true ? "devoirs" : null,
      ].filter(Boolean);
      toast?.(missing.length
        ? `Emploi du temps synchronisé; ${missing.join(" et ")} indisponibles.`
        : "ÉcoleDirecte connecté — emploi du temps, notes et devoirs synchronisés.");
      close(true);
    } catch (err) {
      setStatus(null); setError(err.message || "Connexion impossible");
      goBtn.disabled = false; goBtn.textContent = label;
    }
  });
  setTimeout(() => userInput.focus(), 50);
}
