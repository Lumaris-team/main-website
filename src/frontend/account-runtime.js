const accountMatch = window.location.pathname.match(/^\/account\/([A-Za-z0-9_-]+)/);
const accountBase = accountMatch ? `/account/${accountMatch[1]}` : "";
const accountUsername = accountMatch?.[1] || "";
const accountWorkerBase = accountUsername
  ? `https://main-client-worker.${accountUsername}-cloudflare-account.workers.dev`
  : "";
window.__ACCOUNT_BASE_PATH__ = accountBase;
window.__ACCOUNT_WORKER_BASE__ = accountWorkerBase;

// Same-origin /api/* calls are proxied by the site worker to the account's
// main-client-worker under /account/<user>/api/* — DevTools shows clean,
// consistent request names instead of the workers.dev hostname.
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input, location.href);
  if (!accountBase || url.origin !== location.origin || !url.pathname.startsWith("/api/")) {
    return originalFetch(input, init);
  }
  const target = new URL(accountBase + url.pathname + url.search, location.origin);
  const request = new Request(input, init);
  return originalFetch(new Request(target, request));
};
