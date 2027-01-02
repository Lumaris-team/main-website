// Client-side auth guard using JWT from authentication-client-worker
// No Supabase - custom JWT system

import { hideLoadingOverlay } from "/lib/loading.js";
import { logError, errMsg } from "/lib/log.js";

try { localStorage.removeItem("lumaris_ed_qcm_answers"); } catch {}
const ACCOUNT_BASE = window.__ACCOUNT_BASE_PATH__ || "";
const ACCOUNT_WORKER_BASE = window.__ACCOUNT_WORKER_BASE__ || "";
const ACCOUNT_API_BASE = window.__ACCOUNT_API_BASE__ || "";
// On an account page, /api/* becomes /api/u/<user>/*: same origin, forwarded by
// website-api-worker to the account's own worker.
const accountApiUrl = (path) => ACCOUNT_API_BASE && !path.startsWith(`${ACCOUNT_API_BASE}/`)
  ? ACCOUNT_API_BASE + path.slice("/api".length) : `${ACCOUNT_API_BASE ? "" : ACCOUNT_WORKER_BASE}${path}`;
const accountPath = (path) => `${ACCOUNT_BASE}${path}`;
const AUTH_PAGE = accountPath("/pages/auth");
const HOME_PAGE = accountPath("/pages/home");
const LANDING_PATHS = [accountPath("/pages"), accountPath("/pages/")];
const REDIRECT_COOKIE = "post_auth_redirect";
const REDIRECT_COOKIE_TTL = 600; // seconds

const STORAGE_KEYS = {
  jwt: "jwt_token",
  jwtExp: "jwt_exp",
  oneTimeToken: "one_time_token",
  username: "username",
  role: "user_role",
};

// --- JWT management ---------------------------------------------------------

const accountUser = ACCOUNT_BASE.split("/")[2];
const matchesAccount = username => !accountUser || username === accountUser;
function getUsername() {
  const name = sessionStorage.getItem(STORAGE_KEYS.username);
  return matchesAccount(name) ? name : null;
}

function getJWT() {
  return getUsername() && sessionStorage.getItem(STORAGE_KEYS.jwt);
}

function getJWTExpiry() {
  return Number(sessionStorage.getItem(STORAGE_KEYS.jwtExp) || 0);
}

function getOneTimeToken() {
  return getUsername() && sessionStorage.getItem(STORAGE_KEYS.oneTimeToken);
}

// "student" | "parent" — baked into the JWT by authentication-client-worker.
export function getRole() {
  const stored = sessionStorage.getItem(STORAGE_KEYS.role);
  if (stored) return stored;
  const jwt = getJWT();
  if (!jwt) return "student";
  try {
    const payload = JSON.parse(atob(String(jwt).split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return payload?.role || "student";
  } catch { return "student"; }
}

// Real expiry comes from the JWT exp claim — the lifetime is set by
// authentication-client-worker (currently 1 hour), not by this client.
function jwtExpiry(jwt, fallbackSeconds = 3600) {
  try {
    const payload = JSON.parse(atob(String(jwt).split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    if (typeof payload.exp === "number" && payload.exp > 0) return payload.exp;
  } catch { /* fall through to the fallback */ }
  return Math.floor(Date.now() / 1000) + fallbackSeconds;
}

export function storeJWT(jwt, oneTimeToken, username, expiresIn = 3600) {
  const exp = jwtExpiry(jwt, expiresIn);
  let role = "student";
  try {
    const payload = JSON.parse(atob(String(jwt).split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    if (payload?.role) role = payload.role;
  } catch { /* keep default */ }
  sessionStorage.setItem(STORAGE_KEYS.jwt, jwt);
  sessionStorage.setItem(STORAGE_KEYS.jwtExp, String(exp));
  sessionStorage.setItem(STORAGE_KEYS.oneTimeToken, oneTimeToken);
  sessionStorage.setItem(STORAGE_KEYS.username, username);
  sessionStorage.setItem(STORAGE_KEYS.role, role);
  // Persistence is provided by the first-party HttpOnly cookie only.
  for (const key of Object.values(STORAGE_KEYS)) localStorage.removeItem(key);
}

function clearAuth() {
  for (const key of [...Object.values(STORAGE_KEYS), "jwt", "oneTimeToken"]) {
    sessionStorage.removeItem(key);
    localStorage.removeItem(key);
  }
}

function isJWTValid() {
  const jwt = getJWT();
  const exp = getJWTExpiry();
  if (!jwt) return false;
  const now = Math.floor(Date.now() / 1000);
  return exp > now + 60; // 60 seconds buffer
}

// --- JWT renewal ------------------------------------------------------------

// Several callers can need a renewal at once (guardPage + parallel authedFetch
// on page load). The one-time token is single-use: without sharing the
// in-flight exchange, the losers get a 404 and trigger a spurious sign-in
// overlay even though the session was just renewed successfully.
let renewPromise = null;

async function renewJWT() {
  if (renewPromise) return renewPromise;
  renewPromise = doRenewJWT().finally(() => { renewPromise = null; });
  return renewPromise;
}

let authEpoch = 0;
async function doRenewJWT() {
  const epoch = authEpoch;
  const username = getUsername();
  const oneTimeToken = getOneTimeToken();

  if (username && oneTimeToken) {
    try {
      // Call main-client-worker to exchange one-time token for new JWT
      const response = await fetch(accountApiUrl("/api/auth/exchange"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        redirect:"error",
        body: JSON.stringify({ username, oneTimeToken }),
      });

      if (response.ok) {
        const data = await response.json();
        if (authEpoch === epoch && data.valid && data.jwt && data.oneTimeToken) {
          storeJWT(data.jwt, data.oneTimeToken, username);
          return data.jwt;
        }
      }
    } catch (e) {
      logError("auth.jwt_renewal.failed", { error: errMsg(e) });
    }
  }

  // Fallback: the persistent "rester connecté" cookie session can mint a
  // fresh JWT + rotated one-time token even when the stored OTT is dead
  // (IP change, evicted cache, consumed by another tab…).
  try {
    const res = await fetch("/auth/session", { credentials: "include", cache: "no-store" });
    const data = await res.json().catch(() => null);
    if (authEpoch === epoch && data?.valid && data.jwt && data.oneTimeToken && data.username && matchesAccount(data.username)) {
      storeJWT(data.jwt, data.oneTimeToken, data.username);
      return data.jwt;
    }
  } catch { /* no persistent session — caller handles the null */ }
  return null;
}

// Returns a valid JWT, renewing it when expired. Null when unauthenticated.
export async function ensureSessionToken() {
  let jwt = getJWT();
  if (!jwt || !isJWTValid()) {
    jwt = await renewJWT();
  }
  return jwt || null;
}

// Force a session renewal (used by the manual refresh button).
// Returns true when a fresh JWT is available.
export async function refreshSession() {
  const jwt = await renewJWT();
  return !!jwt;
}

// Session info for display (username + expiry timestamp).
export function getSessionInfo() {
  return { username: getUsername(), jwtExp: getJWTExpiry() };
}

// --- Initial JWT exchange ---------------------------------------------------

export async function exchangeOneTimeToken(username, oneTimeToken) {
  try {
    const response = await fetch(accountApiUrl("/api/auth/exchange"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, oneTimeToken }),
    });

    if (!response.ok) {
      return null;
    }

    const data = await response.json();
    if (data.valid && data.jwt && data.oneTimeToken) {
      storeJWT(data.jwt, data.oneTimeToken, username);
      return data.jwt;
    }
    return null;
  } catch (e) {
    logError("auth.jwt_exchange.failed", { error: errMsg(e) });
    return null;
  }
}

// --- Authenticated fetch ----------------------------------------------------

export async function authedFetch(input, init = {}) {
  let jwt = getJWT();
  if (!jwt || !isJWTValid()) {
    // Try to renew JWT
    jwt = await renewJWT();
    if (!jwt) {
      redirectToAuth();
      throw new Error("Not authenticated");
    }
  }

  const withAuth = (token) => ({
    ...init,
    redirect:"error", cache:"no-store", credentials:"omit", referrerPolicy:"no-referrer",
    headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` },
  });

  const rawInput = input instanceof Request ? input.url : input;
  const target = new URL(rawInput, location.origin);
  const workerOrigin = ACCOUNT_WORKER_BASE ? new URL(ACCOUNT_WORKER_BASE).origin : null;
  const allowed = target.origin === location.origin || (workerOrigin && target.origin === workerOrigin);
  if (!allowed || !target.pathname.startsWith("/api/") || target.username || target.password) {
    throw new Error("Destination non autorisée");
  }
  const requestUrl = accountApiUrl(target.pathname + target.search);
  let res = await fetch(requestUrl, withAuth(jwt));

  if (res.status === 401) {
    // JWT expired or invalid — renew it. The one-time token must be kept:
    // it is what allows the renewal exchange to succeed.
    const rejected = jwt;
    jwt = getJWT() !== rejected && isJWTValid() ? getJWT() : await renewJWT();
    if (!jwt) {
      if (getJWT() === rejected) clearAuth();
      redirectToAuth();
      throw new Error("Not authenticated");
    }
    res = await fetch(requestUrl, withAuth(jwt));
  }

  return res;
}

// --- Sign-in overlay --------------------------------------------------------
// The same-origin card uses the standalone sign-in form and tab storage.
let authOverlay = null;
let authOverlayPoll = null;
let authOverlayFailures = 0;

const AUTH_OVERLAY_STYLE = `
  #auth-overlay {
    position: fixed;
    inset: 0;
    z-index: 10000;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(8, 9, 18, 0.6);
    backdrop-filter: blur(14px);
    -webkit-backdrop-filter: blur(14px);
    padding: 20px;
    animation: auth-overlay-in 220ms ease-out;
  }
  @keyframes auth-overlay-in {
    from { opacity: 0; }
    to { opacity: 1; }
  }
  #auth-overlay .signin-shell {
    animation: auth-card-in 260ms cubic-bezier(.22, 1, .36, 1);
    max-height: 100%;
    overflow-y: auto;
  }
  @keyframes auth-card-in {
    from { opacity: 0; transform: translateY(14px) scale(.98); }
    to { opacity: 1; transform: none; }
  }
`;

let authCardCache = null;

async function loadAuthCard() {
  if (authCardCache) return authCardCache;
  const res = await fetch("/sign-in-card");
  if (!res.ok) throw new Error("auth_card_fetch_failed");
  const html = await res.text();
  const doc = new DOMParser().parseFromString(html, "text/html");
  const shell = doc.querySelector(".signin-shell");
  if (!shell) throw new Error("auth_card_missing");
  shell.classList.add("is-embedded");
  authCardCache = shell;
  return shell;
}

function ensureAuthOverlayAssets() {
  if (!document.getElementById("auth-overlay-signin-css")) {
    const link = document.createElement("link");
    link.id = "auth-overlay-signin-css";
    link.rel = "stylesheet";
    link.href = "/pages/sign-in/style.css";
    document.head.appendChild(link);
  }
}

function hideAuthOverlay() {
  if (authOverlayPoll) {
    clearInterval(authOverlayPoll);
    authOverlayPoll = null;
  }
  if (authOverlay && authOverlay.parentNode) {
    authOverlay.parentNode.removeChild(authOverlay);
  }
  authOverlay = null;
}

export async function showAuthOverlay() {
  if (authOverlay) return;
  if (!document.getElementById("auth-overlay-style")) {
    const style = document.createElement("style");
    style.id = "auth-overlay-style";
    style.textContent = AUTH_OVERLAY_STYLE;
    document.head.appendChild(style);
  }
  ensureAuthOverlayAssets();

  authOverlay = document.createElement("div");
  authOverlay.id = "auth-overlay";
  document.body.appendChild(authOverlay);

  try {
    const shell = await loadAuthCard();
    authOverlay.appendChild(shell.cloneNode(true));
    // Fresh module instance each open so listeners bind to the new DOM.
    await import(`/pages/sign-in/script.js?overlay=${Date.now()}`);
    authOverlayFailures = 0;
  } catch (e) {
    logError("auth.overlay.load_failed", { error: errMsg(e) });
    hideAuthOverlay();
    // Persistent load failure: fall back to the standalone sign-in page
    // instead of looping show/hide forever.
    if (++authOverlayFailures >= 2) {
      authOverlayFailures = 0;
      window.location.href = AUTH_PAGE;
      return;
    }
    redirectToAuth();
  }
}

// --- Page guard -------------------------------------------------------------

export async function guardPage() {
  try {
    // Check if we have a valid JWT
    let jwt = getJWT();
    if (!jwt || !isJWTValid()) {
      // Try to renew JWT if we have one-time token
      jwt = await renewJWT();
      if (!jwt) {
        redirectToAuth();
        return false;
      }
    }

    // Check if we need to redirect to post-auth page
    if (consumePostAuthRedirect()) {
      return false;
    }

    // If we landed on "/pages/", redirect to home
    if (isLandingPath()) {
      navigateWithAuth(HOME_PAGE);
      return false;
    }

    return true;
  } finally {
    if (!window.__lumarisPageReload && !window.__lumarisKeepLoading) {
      hideLoadingOverlay();
    }
  }
}

// --- Navigation -------------------------------------------------------------

export function navigateWithAuth(href) {
  window.location.assign(href);
}

// --- Post-auth redirect -----------------------------------------------------

function normalizePath(path) {
  return path.replace(/\/?$/, "/");
}

function setCookie(name, value, maxAgeSeconds) {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax${secure}`;
}

function getCookie(name) {
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  try { return match ? decodeURIComponent(match[1]) : null; } catch { return null; }
}

function deleteCookie(name) {
  document.cookie = `${name}=; Path=/; Max-Age=0; SameSite=Lax`;
}

function isAuthPage() {
  return normalizePath(window.location.pathname) === normalizePath(AUTH_PAGE);
}

function isLandingPath() {
  return LANDING_PATHS.includes(window.location.pathname);
}

function redirectToAuth() {
  if (isAuthPage()) return;
  // A concurrent renewal may have just stored a fresh JWT — the caller that
  // lost the race must not kick the user back to sign-in.
  if (isJWTValid()) return;
  const target = window.location.pathname + window.location.search + window.location.hash;
  if (target && !normalizePath(target).startsWith(normalizePath(AUTH_PAGE))) {
    setCookie(REDIRECT_COOKIE, target, REDIRECT_COOKIE_TTL);
  }
  showAuthOverlay();
}

function consumePostAuthRedirect() {
  const target = getCookie(REDIRECT_COOKIE);
  if (!target) return false;
  deleteCookie(REDIRECT_COOKIE);
  if (!target.startsWith(accountPath("/pages/"))) return false;
  if (normalizePath(target).startsWith(normalizePath(AUTH_PAGE))) return false;
  if (normalizePath(target) === normalizePath(window.location.pathname + window.location.search + window.location.hash)) {
    return false;
  }
  navigateWithAuth(target);
  return true;
}

// --- JWT auto-renewal -------------------------------------------------------

let renewalInterval = null;

export function startJWTRenewal() {
  if (renewalInterval) clearInterval(renewalInterval);
  
  // Renew JWT every 45 minutes (JWT lifetime is 1 hour — 15 min margin).
  // On-demand renewal in ensureSessionToken covers any missed tick.
  renewalInterval = setInterval(async () => {
    const jwt = await renewJWT();
    if (!jwt) {
      redirectToAuth();
    }
  }, 2700000); // 45 minutes
}

export function stopJWTRenewal() {
  if (renewalInterval) {
    clearInterval(renewalInterval);
    renewalInterval = null;
  }
}

// --- Logout -----------------------------------------------------------------

export async function logout({ redirectTo = null } = {}) {
  const token = getJWT();
  authEpoch++;
  clearAuth();
  stopJWTRenewal();
  // Revoke the persistent "rester connecté" session + expire its cookie.
  const revoke = token ? fetch(accountApiUrl("/api/auth/logout"), {
    method:"POST", headers:{Authorization:"Bearer "+token}, redirect:"error", keepalive:true,
    signal:AbortSignal.timeout(6000)
  }).catch(() => null) : null;
  await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin', keepalive: true, signal: AbortSignal.timeout(6000) }).catch(() => {});
  await revoke;
  // Deliberate logout → send the user to the sign-in page; session expiry
  // keeps the embedded overlay (redirectToAuth callers don't pass redirectTo).
  if (redirectTo) {
    window.location.href = redirectTo;
    return;
  }
  showAuthOverlay();
}
