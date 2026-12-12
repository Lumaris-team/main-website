// Account page initialization script
// Handles JWT exchange, auth guard, and JWT renewal
// Ensures all static assets are loaded before making API calls

import { guardPage, startJWTRenewal, logout, getRole } from "/lib/auth.js";
import { showLoadingOverlay, hideLoadingOverlay } from "/lib/loading.js";

const isPageReload = performance.getEntriesByType("navigation")[0]?.type === "reload";
window.__lumarisPageReload = isPageReload;
if (isPageReload) showLoadingOverlay();

// Handle JWT exchange from URL params (fallback: sessionStorage set by sign-in)
const urlParams = new URLSearchParams(window.location.search);
const jwt = urlParams.get('jwt') || sessionStorage.getItem('jwt');
const oneTimeToken = urlParams.get('token') || sessionStorage.getItem('oneTimeToken');
const username = urlParams.get('username') || sessionStorage.getItem('username') ||
  window.location.pathname.match(/^\/account\/([A-Za-z0-9_-]+)/)?.[1];

// Navbar refresh → loading overlay while the page refreshes its data
let refreshOverlayTimer = null;
window.addEventListener('site-navbar:refresh', () => {
  refreshOverlayTimer = setTimeout(showLoadingOverlay, 120);
});
window.addEventListener('site-navbar:refresh-done', () => {
  if (refreshOverlayTimer) {
    clearTimeout(refreshOverlayTimer);
    refreshOverlayTimer = null;
  }
  hideLoadingOverlay();
});

// Navbar logout → clear session and return to the sign-in page
window.addEventListener('site-navbar:logout', () => {
  logout({ redirectTo: "/sign-in" });
});

async function init() {
  // Store JWT from URL params if present
  if (jwt && oneTimeToken && username) {
    // Expiry comes from the JWT exp claim (1h lifetime set by the auth worker).
    let exp = Math.floor(Date.now() / 1000) + 3600;
    let role = "student";
    try {
      const payload = JSON.parse(atob(String(jwt).split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      if (typeof payload.exp === "number" && payload.exp > 0) exp = payload.exp;
      if (payload.role) role = String(payload.role);
    } catch { /* keep the fallback */ }
    for (const store of [sessionStorage, localStorage]) {
      store.setItem('jwt_token', jwt);
      store.setItem('one_time_token', oneTimeToken);
      store.setItem('username', username);
      store.setItem('jwt_exp', exp);
      store.setItem('user_role', role);
    }
    
    // Clean URL params
    const cleanUrl = window.location.pathname;
    window.history.replaceState({}, document.title, cleanUrl);

    // Persistent "rester connecté" session — only the password form sends an
    // explicit remember=0|1; other login flows leave the cookie untouched.
    const rememberParam = urlParams.get('remember');
    if (rememberParam === '1') {
      fetch('/auth/remember', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ username, oneTimeToken }),
      }).then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) console.warn('[lumaris] /auth/remember a échoué — session persistante non créée', res.status, data);
      }).catch((e) => console.warn('[lumaris] /auth/remember injoignable', e));
    } else if (rememberParam === '0') {
      fetch('/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
    }
  }

  // JWT stocké absent ou expiré → try the first-party "rester connecté"
  // cookie: the site worker resolves it into a fresh JWT + one-time token.
  // (On ne se fie PAS à la présence d'un one_time_token en storage : il est
  // lié à l'IP et peut être mort — le cookie de session persiste 30 jours.)
  const storedJwt = sessionStorage.getItem('jwt_token') || localStorage.getItem('jwt_token');
  const storedExp = Number(sessionStorage.getItem('jwt_exp') || localStorage.getItem('jwt_exp') || 0);
  const jwtStillFresh = !!storedJwt && storedExp > Math.floor(Date.now() / 1000) + 60;
  if (!jwtStillFresh) {
    try {
      const res = await fetch('/auth/session', { credentials: 'same-origin' });
      const data = await res.json().catch(() => null);
      if (res.ok && data && !data.valid) console.warn('[lumaris] /auth/session: pas de session persistante valide');
      if (data?.valid && data.jwt && data.oneTimeToken && data.username) {
        let exp = Math.floor(Date.now() / 1000) + 3600;
        let role = data.role || 'student';
        try {
          const payload = JSON.parse(atob(String(data.jwt).split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
          if (typeof payload.exp === 'number' && payload.exp > 0) exp = payload.exp;
          if (payload.role) role = String(payload.role);
        } catch { /* keep the fallback */ }
        for (const store of [sessionStorage, localStorage]) {
          store.setItem('jwt_token', data.jwt);
          store.setItem('one_time_token', data.oneTimeToken);
          store.setItem('username', data.username);
          store.setItem('jwt_exp', exp);
          store.setItem('user_role', role);
        }
      }
    } catch { /* no persistent session — the guard will send to sign-in */ }
  }
  
  // Wait for DOM to be fully loaded
  if (document.readyState === 'loading') {
    await new Promise(resolve => {
      document.addEventListener('DOMContentLoaded', resolve, { once: true });
    });
  }
  
  // Wait for all resources to load
  await new Promise(resolve => {
    if (document.readyState === 'complete') {
      resolve();
    } else {
      window.addEventListener('load', resolve, { once: true });
    }
  });
  
  // Guard page and start JWT renewal
  const ok = await guardPage();
  // Always reveal the page once the guard settled: on failure the sign-in
  // overlay is already covering it, on success the content is ready.
  document.documentElement.removeAttribute("data-auth-pending");
  if (ok) {
    // Role routing: parent sessions live under /pages/parents only, student
    // sessions never see it. The account base comes from account-runtime.js.
    const base = window.__ACCOUNT_BASE_PATH__ || "";
    const onParents = window.location.pathname.includes("/pages/parents");
    const role = getRole();
    if (role === "parent" && !onParents) {
      window.location.replace(`${base}/pages/parents/`);
      return;
    }
    if (role !== "parent" && onParents) {
      window.location.replace(`${base}/pages/home/`);
      return;
    }
    startJWTRenewal();
    setTimeout(() => {
      if (!window.__lumarisKeepLoading) {
        window.__lumarisPageReload = false;
        hideLoadingOverlay();
      }
    }, 500);
  } else {
    window.__lumarisPageReload = false;
    hideLoadingOverlay();
  }
}

init();
