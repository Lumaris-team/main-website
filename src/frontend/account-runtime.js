// Loaded first by every account page: the same static file serves all accounts,
// so the address tells which one is open.
const accountPathMatch = window.location.pathname.match(/^\/account\/([A-Za-z0-9_-]{1,64})(?:\/|$)/);
const sharedAccountPage = /^\/account-pages(?:\/|$)/.test(window.location.pathname);
let sessionUsername = "";
if (!accountPathMatch && sharedAccountPage) {
  try { sessionUsername = sessionStorage.getItem("username") || ""; }
  catch (error) {
    if (error?.name !== "SecurityError") throw error;
    console.warn("Impossible de restaurer le compte : le stockage de session est indisponible.");
  }
}
const accountUsername = accountPathMatch?.[1] ||
  (/^[A-Za-z0-9_-]{1,64}$/.test(sessionUsername) ? sessionUsername : "");
const accountBase = accountUsername ? `/account/${accountUsername}` : "";
window.__ACCOUNT_BASE_PATH__ = accountBase;
window.__ACCOUNT_API_BASE__ = accountUsername ? `/api/u/${accountUsername}` : "";
window.__ACCOUNT_WORKER_BASE__ = accountUsername
  ? `https://main-client-worker.${accountUsername}-cloudflare-account.workers.dev` : "";

if (sharedAccountPage && accountUsername) {
  const pagePath = window.location.pathname.slice("/account-pages".length) || "/";
  window.history.replaceState(window.history.state, "", `${accountBase}/pages${pagePath}${window.location.search}${window.location.hash}`);
}

if (accountBase) {
  // /api/* of a page belongs to its account; website-api-worker forwards it.
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/") || url.pathname.startsWith("/api/u/")) {
      return nativeFetch(input, init);
    }
    const target = new URL(window.__ACCOUNT_API_BASE__ + url.pathname.slice("/api".length) + url.search, location.origin);
    return nativeFetch(new Request(target, new Request(input, init)));
  };

  // Links to /pages/… stay inside the account, including those added later.
  const keepInAccount = (link) => {
    const href = link?.getAttribute?.("href");
    if (href?.startsWith("/pages/")) link.setAttribute("href", accountBase + href);
  };
  const onLink = (event) => keepInAccount(event.target.closest?.("a[href]"));
  for (const name of ["pointerover", "focusin", "pointerdown", "click", "auxclick"]) document.addEventListener(name, onLink, { capture: true, passive: true });
  document.addEventListener("DOMContentLoaded", () => document.querySelectorAll('a[href^="/pages/"]').forEach(keepInAccount));
}
