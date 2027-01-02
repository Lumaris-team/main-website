// Account page initialization script
// Handles JWT exchange, auth guard, and JWT renewal
// Ensures all static assets are loaded before making API calls

import { guardPage, startJWTRenewal, logout, getRole } from "/lib/auth.js";
import { showLoadingOverlay, hideLoadingOverlay } from "/lib/loading.js";
import { loadDisplayPreferences } from "/account-pages/settings/display-preferences.js";

const isPageReload = performance.getEntriesByType("navigation")[0]?.type === "reload";
window.__lumarisPageReload = isPageReload;
if (isPageReload) showLoadingOverlay();

// Older clients put credentials in the URL and retained a stale second copy
// in the tab. Never overwrite the current rotated token on navigation.
for (const key of ['jwt', 'oneTimeToken']) sessionStorage.removeItem(key);
for (const key of ['jwt_token','jwt_exp','one_time_token','username','user_role']) localStorage.removeItem(key);
const url = new URL(location.href);
if (url.searchParams.has('jwt') || url.searchParams.has('token')) {
  for (const key of ['jwt','token','username','remember']) url.searchParams.delete(key);
  history.replaceState(history.state, '', url.pathname + url.search + url.hash);
}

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
  // All page modules share guardPage's in-flight renewal, including the
  // fallback to the persistent cookie. Never block on external images or fonts.
  // Guard page and start JWT renewal
  const ok = await guardPage();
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
    const sessionWarning = sessionStorage.getItem('lumaris_session_warning');
    if (sessionWarning) {
      sessionStorage.removeItem('lumaris_session_warning');
      const message = document.createElement('p');
      message.setAttribute('role','alert');
      message.textContent = sessionWarning === 'logout'
        ? 'La session précédente n’a pas pu être révoquée. Déconnectez-la depuis cet appareil si vous ne souhaitez plus y rester connecté.'
        : 'La préférence « Rester connecté » n’a pas pu être enregistrée. Déconnectez-vous avant de quitter cet appareil.';
      document.querySelector('main')?.prepend(message);
    }
    startJWTRenewal();
    // The page was reloaded to look for the ÉcoleDirecte extension.
    if (sessionStorage.getItem("lumaris_ed_recheck")) {
      import("/account-pages/workspace/ed-connect.js").then(({ takeEdRecheck, openEdConnectModal }) => {
        // The extension announces itself a moment after the page has loaded.
        if (takeEdRecheck()) setTimeout(() => openEdConnectModal({ rechecked: true, onDone: () => location.reload() }), 600);
      }).catch(() => undefined);
    }
    loadDisplayPreferences().catch(() => undefined);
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
  // Reveal the authorized page (or sign-in overlay), never the intermediate
  // page when a parent or student is being redirected to their own space.
  document.documentElement.removeAttribute("data-auth-pending");
}

init();
