// Client-side auth guard using JWT from authentication-client-worker
// No Supabase - custom JWT system

import { showLoadingOverlay, hideLoadingOverlay } from "/lib/loading.js";

const ACCOUNT_BASE = window.__ACCOUNT_BASE_PATH__ || "";
const ACCOUNT_WORKER_BASE = window.__ACCOUNT_WORKER_BASE__ || "";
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

function getJWT() {
  return sessionStorage.getItem(STORAGE_KEYS.jwt) || localStorage.getItem(STORAGE_KEYS.jwt);
}

function getJWTExpiry() {
  return Number(sessionStorage.getItem(STORAGE_KEYS.jwtExp) || localStorage.getItem(STORAGE_KEYS.jwtExp) || 0);
}

function getOneTimeToken() {
  return sessionStorage.getItem(STORAGE_KEYS.oneTimeToken) || localStorage.getItem(STORAGE_KEYS.oneTimeToken);
}

function getUsername() {
  return sessionStorage.getItem(STORAGE_KEYS.username) || localStorage.getItem(STORAGE_KEYS.username);
}

// "student" | "parent" — baked into the JWT by authentication-client-worker.
export function getRole() {
  const stored = sessionStorage.getItem(STORAGE_KEYS.role) || localStorage.getItem(STORAGE_KEYS.role);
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

function storeJWT(jwt, oneTimeToken, username, expiresIn = 3600) {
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
  // Also store in localStorage for persistence
  localStorage.setItem(STORAGE_KEYS.jwt, jwt);
  localStorage.setItem(STORAGE_KEYS.jwtExp, String(exp));
  localStorage.setItem(STORAGE_KEYS.oneTimeToken, oneTimeToken);
  localStorage.setItem(STORAGE_KEYS.username, username);
  localStorage.setItem(STORAGE_KEYS.role, role);
}

function clearAuth() {
  for (const key of Object.values(STORAGE_KEYS)) {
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

async function doRenewJWT() {
  const username = getUsername();
  const oneTimeToken = getOneTimeToken();
  
  if (!username || !oneTimeToken) {
    return null;
  }

  try {
    // Call main-client-worker to exchange one-time token for new JWT
    const response = await fetch(`${ACCOUNT_WORKER_BASE}/api/auth/exchange`, {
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
    console.error("JWT renewal failed:", e);
    return null;
  }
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
    const response = await fetch(`${ACCOUNT_WORKER_BASE}/api/auth/exchange`, {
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
    console.error("JWT exchange failed:", e);
    return null;
  }
}

// --- Authenticated fetch ----------------------------------------------------

// Pages may set window.__lumarisKeepLoading to own the overlay lifecycle
// (e.g. workspace keeps it until its first data load settles).
let authedFetchPending = 0;

export async function authedFetch(input, init = {}) {
  const shouldShowLoading = sessionStorage.getItem('show_loading') === '1';
  if (!shouldShowLoading) {
    authedFetchPending++;
    showLoadingOverlay();
  }
  
  try {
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
      headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` },
    });

    const requestUrl = typeof input === "string" && input.startsWith("/")
      ? `${ACCOUNT_WORKER_BASE}${input}`
      : input;
    let res = await fetch(requestUrl, withAuth(jwt));

    if (res.status === 401) {
      // JWT expired or invalid — renew it. The one-time token must be kept:
      // it is what allows the renewal exchange to succeed.
      jwt = await renewJWT();
      if (!jwt) {
        redirectToAuth();
        throw new Error("Not authenticated");
      }
      res = await fetch(requestUrl, withAuth(jwt));
    }

    return res;
  } finally {
    if (!shouldShowLoading) {
      // Keep the overlay up until the LAST in-flight authedFetch settles —
      // parallel calls share a single loading screen instead of flashing.
      authedFetchPending = Math.max(0, authedFetchPending - 1);
      if (authedFetchPending === 0) hideLoadingOverlay();
    }
  }
}

// --- Sign-in overlay --------------------------------------------------------
// Instead of navigating to /sign-in when the session is invalid, the real
// sign-in module is embedded in an iframe over a blurred backdrop. When the
// iframe lands on /account/<user>/?jwt=...&token=...&username=..., the tokens
// are stored and the page reloads into an authenticated state.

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
    console.error("Auth overlay failed to load:", e);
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
  const shouldShowLoading = sessionStorage.getItem('show_loading') === '1';
  if (shouldShowLoading) {
    sessionStorage.removeItem('show_loading');
    showLoadingOverlay();
  }
  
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
    // Don't hide loading if it was triggered by login redirect, or if the
    // page owns the overlay and will release it after its data load.
    if (!shouldShowLoading && !window.__lumarisKeepLoading) {
      hideLoadingOverlay();
    }
  }
}

// --- Navigation -------------------------------------------------------------

export function navigateWithAuth(href) {
  const jwt = getJWT();
  const oneTimeToken = getOneTimeToken();
  const username = getUsername();
  
  if (!jwt || !oneTimeToken || !username) {
    window.location.href = href;
    return;
  }

  const url = new URL(href, window.location.origin);
  url.searchParams.set("jwt", jwt);
  url.searchParams.set("token", oneTimeToken);
  url.searchParams.set("username", username);
  window.location.href = url.toString();
}

export function appendAuthParams(href) {
  const jwt = getJWT();
  const oneTimeToken = getOneTimeToken();
  const username = getUsername();
  
  if (!jwt || !oneTimeToken || !username) {
    return href;
  }

  try {
    const url = new URL(href, window.location.origin);
    url.searchParams.set("jwt", jwt);
    url.searchParams.set("token", oneTimeToken);
    url.searchParams.set("username", username);
    return url.toString();
  } catch (e) {
    return href;
  }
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
  return match ? decodeURIComponent(match[1]) : null;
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
  const target = window.location.pathname + window.location.search;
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
  if (normalizePath(target) === normalizePath(window.location.pathname + window.location.search)) {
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
      // JWT renewal failed, show loading and ask for a new session in place
      showLoadingOverlay();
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

export async function logout() {
  clearAuth();
  stopJWTRenewal();
  showAuthOverlay();
}
