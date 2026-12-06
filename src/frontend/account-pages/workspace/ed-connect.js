// ÉcoleDirecte reconnect flow — when the worker reports a cold session
// (ed_session_cold / GTK blocked from Worker IPs), the user grabs the GTK
// cookie from their own browser on ecoledirecte.com (where CORS allows it
// and document.cookie exposes GTK= — it is NOT httponly) and pastes it here.
// The worker then performs the full login.awp POST with that GTK and keeps
// the session warm via its 30-min cron.

import { authedFetch } from "/lib/auth.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** True when an apiEd response means "the ED session is cold — GTK needed". */
export function isEdCold(data) {
  if (!data || typeof data !== "object") return false;
  if (data.ed_session_cold === true) return true;
  const msg = String(data.error || "");
  return /GTK|relais|Accès par relais/i.test(msg);
}

const BOOKMARKLET = `javascript:(()=>{const m=document.cookie.match(/(?:^|;\\s*)GTK=([^;\\s]+)/);if(m){prompt('Copie ce GTK dans Lumaris :',m[1])}else{alert('Connecte-toi d\'abord sur ÉcoleDirecte')}})()`;

// ---------- Mode complet : ÉcoleDirecte bloque même le login depuis les workers ----------
// The only place where BOTH the user's IP and the ED CORS origin are available
// is the user's own browser on www.ecoledirecte.com. The generated console
// script runs the whole flow there (GTK → login → QCM → data fetches) and
// posts the session + raw payloads back to Lumaris, which stores the session,
// refreshes the D1 tables via the cron jobs and answers with the formatted
// data the workspace expects.

function buildRescueScript({ user, pass, api, jwt }) {
  const cfg = JSON.stringify({ user, pass, api, jwt });
  return `(async()=>{
const C=${cfg};
const ED="https://api.ecoledirecte.com/v3",V="4.75.0";
const UA="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 LumarisED/1.0";
const cookies=()=>document.cookie.split(";").map(s=>s.trim()).filter(Boolean).join("; ");
const H=(t)=>({"Content-Type":"application/x-www-form-urlencoded","User-Agent":UA,"Accept":"application/json, text/plain, */*","Referer":"https://www.ecoledirecte.com/","Origin":"https://www.ecoledirecte.com",...(t?{"X-Token":t}:{})});
const post=(u,t,body,extra={})=>fetch(u,{method:"POST",headers:{...H(t),...(extra.headers||{}),...extra},body}).then(r=>r.json().catch(()=>({})));
const gtkGet=async()=>{try{await fetch(ED+"/login.awp?gtk=1&v="+V,{credentials:"include"})}catch(e){}const m=document.cookie.match(/(?:^|;\\s*)GTK=([^;\\s]+)/);return m?m[1]:null};
const login=async(g,fa)=>post(ED+"/login.awp?v="+V,null,new URLSearchParams({data:JSON.stringify({identifiant:C.user,motdepasse:C.pass,isRelogin:false,uuid:"",...(fa?{fa}:{})})}),{"X-Gtk":g,Cookie:cookies()});
const g=await gtkGet();
if(!g){alert("GTK introuvable — connecte-toi d'abord sur ÉcoleDirecte puis réessaie.");return}
let L=await login(g);
if(L.code===250){
  const q=await post(ED+"/connexion/doubleauth.awp?verbe=get",L.token||L.data?.token,new URLSearchParams({data:"{}"}));
  const props=(q.data?.propositions||[]).map(p=>{try{return atob(p)}catch(e){return p}});
  const ans=prompt("ÉcoleDirecte demande une vérification :\\n\\n"+(q.data?.question?atob(q.data.question):"")+"\\n\\n"+props.map((p,i)=>i+". "+p).join("\\n")+"\\n\\nNuméro du choix :");
  const sel=props[Number(ans)];
  if(!sel){alert("QCM annulé");return}
  const pa=await post(ED+"/connexion/doubleauth.awp?verbe=post",L.token||L.data?.token,new URLSearchParams({data:JSON.stringify({choix:btoa(unescape(encodeURIComponent(sel)))})}));
  if(pa.data?.cn&&pa.data?.cv){L=await login(g,[{cn:pa.data.cn,cv:pa.data.cv}])}
}
if(L.code!==200){alert("Login ÉcoleDirecte refusé (code "+L.code+") : "+(L.message||""));return}
const tok=L.token||L.data?.token,eleveId=L.data?.accounts?.[0]?.id;
if(!tok||!eleveId){alert("Session ED incomplète — réessaie.");return}
const get=(u,body)=>post(u,tok,new URLSearchParams({data:body||"{}"}));
const y=new Date().getFullYear(),m=new Date().getMonth();
const yr=m>=8?y:y-1;
const payloads={};
payloads.timetable=await get(ED+"/eleves/"+eleveId+"/emploidutemps.awp?verbe=get",JSON.stringify({dateDebut:yr+"-09-01",dateFin:(yr+1)+"-08-31",avecTrous:true}));
payloads.homeworks=await get(ED+"/Eleves/"+eleveId+"/cahierdetexte.awp?verbe=get",JSON.stringify({anneeScolaire:""}));
payloads.grades={notes:await get(ED+"/eleves/"+eleveId+"/notes.awp?verbe=get",'{"anneeScolaire":""}'),timeline:await get(ED+"/eleves/"+eleveId+"/timeline.awp?verbe=get","{}")};
const res=await fetch(C.api+"/api/ed/session/full",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+C.jwt},body:JSON.stringify({token:tok,cookies:document.cookie,gtk:g,eleveId,informations:L,payloads})});
const out=await res.json().catch(()=>({}));
if(res.ok&&out.ok){alert("✓ Session ÉcoleDirecte transmise à Lumaris.\\n\\nRetourne sur l'onglet Lumaris et réessaie ta synchro — les données remonteront normalement."+(out.errors?"\\n\\nNote : certains endpoints ont répondu en erreur depuis nos serveurs ("+Object.keys(out.errors).join(", ")+") — les données brutes sont conservées.":""));}
else{alert("Envoi à Lumaris échoué : "+(out.error||("HTTP "+res.status)));}
})().catch(e=>alert("Erreur : "+(e&&e.message||e)));`;
}

// ---------- Mode extension : flux ED 100% navigateur ----------
// When the "Lumaris ED Connect" browser extension is installed, api.ecoledirecte.com
// becomes directly reachable from this page: the extension rewrites Origin/Referer,
// injects Access-Control-Allow-Origin on responses, captures the GTK cookie and
// auto-injects X-GTK + Cookie on every POST. The whole login flow then runs here,
// from the user's residential IP — no GTK paste, no console script.

const ED_API = "https://api.ecoledirecte.com/v3";
const ED_VER = "4.75.0";
const ED_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 LumarisED/1.0";

export function edExtensionReady() {
  return !!window.__LUMARIS_ED_CONNECT;
}

function edPost(url, token, body) {
  const headers = {
    "Content-Type": "application/x-www-form-urlencoded",
    "User-Agent": ED_UA,
    "Accept": "application/json, text/plain, */*",
  };
  if (token) headers["X-Token"] = token;
  return fetch(url, { method: "POST", headers, body }).then((r) => r.json().catch(() => ({})));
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

function edLogin(user, pass, fa) {
  return edPost(`${ED_API}/login.awp?v=${ED_VER}`, null, new URLSearchParams({
    data: JSON.stringify({ identifiant: user, motdepasse: pass, isRelogin: false, uuid: "", ...(fa ? { fa } : {}) }),
  }));
}

const b64d = (s) => { try { return atob(s); } catch { return s; } };
const b64e = (s) => btoa(unescape(encodeURIComponent(s)));

// Runs the entire ED flow in the page. onQcm(props, question) must resolve with
// the user's chosen proposition (already base64-decoded) or null to abort.
async function runEdNativeFlow({ user, pass, onStatus, onQcm }) {
  onStatus?.("Récupération du GTK…");
  window.__LUMARIS_ED_GTK = null;
  try {
    await fetch(`${ED_API}/login.awp?gtk=1&v=${ED_VER}`, {
      headers: { "User-Agent": ED_UA, "Accept": "application/json, text/plain, */*" },
    });
  } catch { /* the extension still observes the response headers */ }
  const gtk = await waitEdGtk();
  if (!gtk) throw new Error("GTK non reçu — vérifie que l'extension Lumaris ED Connect est active sur cette page.");

  onStatus?.("Connexion à ÉcoleDirecte…");
  let login = await edLogin(user, pass, null);
  if (login.code === 250) {
    onStatus?.("Vérification 2FA demandée…");
    const token = login.token || login.data?.token;
    const q = await edPost(`${ED_API}/connexion/doubleauth.awp?verbe=get`, token, new URLSearchParams({ data: "{}" }));
    const props = (q.data?.propositions || []).map(b64d);
    const question = q.data?.question ? b64d(q.data.question) : "";
    const sel = await onQcm(props, question);
    if (!sel) throw new Error("Vérification 2FA annulée.");
    const pa = await edPost(`${ED_API}/connexion/doubleauth.awp?verbe=post`, token,
      new URLSearchParams({ data: JSON.stringify({ choix: b64e(sel) }) }));
    if (pa.data?.cn && pa.data?.cv) login = await edLogin(user, pass, [{ cn: pa.data.cn, cv: pa.data.cv }]);
  }
  if (login.code !== 200) throw new Error(`Login ÉcoleDirecte refusé (code ${login.code}) : ${login.message || ""}`);

  const token = login.token || login.data?.token;
  const eleveId = login.data?.accounts?.[0]?.id;
  if (!token || !eleveId) throw new Error("Session ÉcoleDirecte incomplète — réessaie.");

  onStatus?.("Récupération des données…");
  const now = new Date();
  const yr = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
  const get = (u, body) => edPost(u, token, new URLSearchParams({ data: body || "{}" }));
  const payloads = {};
  payloads.timetable = await get(`${ED_API}/eleves/${eleveId}/emploidutemps.awp?verbe=get`,
    JSON.stringify({ dateDebut: `${yr}-09-01`, dateFin: `${yr + 1}-08-31`, avecTrous: true }));
  payloads.homeworks = await get(`${ED_API}/Eleves/${eleveId}/cahierdetexte.awp?verbe=get`,
    JSON.stringify({ anneeScolaire: "" }));
  payloads.grades = {
    notes: await get(`${ED_API}/eleves/${eleveId}/notes.awp?verbe=get`, '{"anneeScolaire":""}'),
    timeline: await get(`${ED_API}/eleves/${eleveId}/timeline.awp?verbe=get`, "{}"),
  };
  return { token, gtk, eleveId, informations: login, payloads };
}

function openRescueSection(root, toast) {
  const section = root.querySelector("[data-rescue]");
  if (!section) return;
  section.hidden = false;
  const userInput = section.querySelector("[data-ed-user]");
  const passInput = section.querySelector("[data-ed-pass]");
  const goBtn = section.querySelector("[data-rescue-go]");
  const out = section.querySelector("[data-rescue-out]");

  goBtn.addEventListener("click", () => {
    const user = userInput.value.trim();
    const pass = passInput.value;
    if (!user || !pass) { out.hidden = false; out.textContent = "Identifiant et mot de passe requis."; return; }
    const api = window.__ACCOUNT_WORKER_BASE__ || "";
    const jwt = localStorage.getItem("jwt_token") || "";
    if (!api || !jwt) { out.hidden = false; out.textContent = "Session Lumaris introuvable — recharge la page."; return; }
    const script = buildRescueScript({ user, pass, api, jwt });
    out.hidden = false;
    out.innerHTML = `
      <p class="edc-note"><strong>1.</strong> Ouvre <a href="https://www.ecoledirecte.com" target="_blank" rel="noopener">ecoledirecte.com</a> et connecte-toi.<br>
      <strong>2.</strong> F12 → onglet <strong>Console</strong> → colle ce script → Entrée :</p>
      <pre class="edc-code edc-code-tall">${esc(script)}</pre>
      <button class="ws-btn ws-btn-ghost" type="button" data-copy>Copier le script</button>
      <p class="edc-note">Le script contient tes identifiants ED et ton jeton Lumaris — ne le partage pas. Une fois exécuté, retourne ici et réessaie la synchro.</p>`;
    out.querySelector("[data-copy]").addEventListener("click", async (e) => {
      try { await navigator.clipboard.writeText(script); e.target.textContent = "Copié ✓"; }
      catch { e.target.textContent = "Copie manuelle nécessaire"; }
    });
  });
}

export function openEdConnectModal({ onDone, onCancel, toast } = {}) {
  const root = document.getElementById("modalRoot");
  root.hidden = false;
  const title = "Reconnecter ÉcoleDirecte";
  root.innerHTML = `
    <div class="ws-modal-backdrop">
      <div class="ws-modal edc-modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="ws-modal-head"><h2>${esc(title)}</h2><button class="ws-icon-btn" type="button" data-close>✕</button></div>
        <div class="ws-modal-body">
          ${edExtensionReady() ? `
          <div class="edc-native">
            <p class="edc-lead"><strong>Extension Lumaris ED Connect détectée</strong> — connexion automatique en un clic, directement depuis ton navigateur :</p>
            <label>Identifiant ÉcoleDirecte <input class="edc-input" data-native-user autocomplete="username" placeholder="prenom.nom"></label>
            <label>Mot de passe ÉcoleDirecte <input class="edc-input" data-native-pass type="password" autocomplete="current-password"></label>
            <button class="ws-btn ws-btn-primary" type="button" data-native-go>Connecter automatiquement ▶</button>
            <p class="edc-note" data-native-status hidden></p>
            <div data-native-qcm hidden></div>
            <p class="edc-error" data-native-error hidden></p>
          </div>` : `
          <p class="edc-lead">ÉcoleDirecte bloque nos serveurs au moment d'obtenir le cookie <strong>GTK</strong>. Ton navigateur, lui, peut le lire sur ecoledirecte.com — voici comment le récupérer en 30 secondes :</p>
          <ol class="edc-steps">
            <li>Ouvre <a href="https://www.ecoledirecte.com" target="_blank" rel="noopener">ecoledirecte.com</a> et connecte-toi.</li>
            <li>F12 → onglet <strong>Console</strong>, tape <code>document.cookie</code> et copie la valeur <code>GTK=…</code> (ou tout le cookie).</li>
            <li>Colle-la ci-dessous — le serveur termine la connexion et garde la session au chaud.</li>
          </ol>
          <details class="edc-bookmarklet">
            <summary>Astuce : copier le GTK en un clic</summary>
            <p>Crée un favori avec ce code, puis clique-le depuis un onglet ecoledirecte.com — il affiche le GTK à copier :</p>
            <pre class="edc-code">${esc(BOOKMARKLET)}</pre>
          </details>
          <textarea class="edc-input" rows="3" data-gtk-input placeholder="GTK=616d68…  (ou tout le document.cookie)"></textarea>
          <p class="edc-error" data-error hidden></p>
          <p class="edc-note">Le GTK est à usage unique côté ÉcoleDirecte : si la session expire, il suffira de le renouveler de la même façon. Rien n'est stocké chez nous en clair — il sert uniquement à ouvrir la session.</p>`}

          <details class="edc-bookmarklet" data-rescue>
            <summary>ED bloque tout, même avec le GTK ? Mode complet</summary>
            <div class="edc-rescue">
              <p>Si la connexion échoue encore, ÉcoleDirecte bloque aussi nos serveurs. Ton navigateur sur ecoledirecte.com peut tout faire : identifiants → login → questionnaire → données → envoi à Lumaris.</p>
              <label>Identifiant ÉcoleDirecte <input class="edc-input" data-ed-user autocomplete="username" placeholder="prenom.nom"></label>
              <label>Mot de passe ÉcoleDirecte <input class="edc-input" data-ed-pass type="password" autocomplete="current-password"></label>
              <button class="ws-btn ws-btn-ghost" type="button" data-rescue-go>Générer le script de connexion ▶</button>
              <div data-rescue-out hidden></div>
            </div>
          </details>
        </div>
        <div class="ws-modal-foot">
          <button class="ws-btn ws-btn-ghost" type="button" data-close>Annuler</button>
          <button class="ws-btn ws-btn-primary" type="button" data-go>Connecter ▶</button>
        </div>
      </div>
    </div>`;
  const close = (value) => { root.hidden = true; root.innerHTML = ""; value ? onDone?.() : onCancel?.(); };
  root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => close(false)));
  root.querySelector(".ws-modal-backdrop").addEventListener("click", (e) => { if (e.target.classList.contains("ws-modal-backdrop")) close(false); });

  const native = edExtensionReady();
  const input = root.querySelector("[data-gtk-input]");
  const errorEl = root.querySelector("[data-error]");
  const go = root.querySelector("[data-go]");
  if (native) {
    // Extension mode: the footer GTK button is replaced by the in-page flow.
    go.hidden = true;
    wireNativeFlow(root, close, toast);
  } else {
    go.addEventListener("click", async () => {
      const value = input.value.trim();
      if (!value) { errorEl.textContent = "Colle d'abord la valeur du cookie GTK."; errorEl.hidden = false; return; }
      go.disabled = true;
      go.textContent = "Connexion…";
      try {
        const res = await authedFetch("/api/ed/session/gtk", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ gtk: value }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data?.error) throw new Error(data?.error || `HTTP ${res.status}`);
        if (data?.qcm_required) {
          toast?.("GTK accepté — ÉcoleDirecte demande une vérification 2FA, relance la synchro.");
        } else {
          toast?.("✓ ÉcoleDirecte reconnecté — session gardée au chaud.");
        }
        close(true);
      } catch (err) {
        errorEl.textContent = err.message || "Connexion impossible";
        errorEl.hidden = false;
        go.disabled = false;
        go.textContent = "Connecter ▶";
      }
    });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); go.click(); } });
    setTimeout(() => input.focus(), 50);
  }
  openRescueSection(root, toast);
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
          cookies: "",
          gtk: session.gtk || window.__LUMARIS_ED_GTK || "",
          eleveId: session.eleveId,
          informations: session.informations,
          payloads: session.payloads,
        }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || out?.error) throw new Error(out?.error || `HTTP ${res.status}`);
      toast?.("✓ ÉcoleDirecte connecté — données synchronisées.");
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
