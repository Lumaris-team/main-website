import { authedFetch } from "/lib/auth.js";

const SETTING = "ed.requests.policy";
const accountScope = (() => {
  const match = location.pathname.match(/^\/account\/([^/]+)/);
  try { return match ? decodeURIComponent(match[1]) : "default"; }
  catch { return match?.[1] || "default"; }
})();
const LOCAL_KEY = `lumaris.ed.requests.policy.v1:${accountScope}`;
const CACHE_MS = 30_000;
let cached = null;
let checkedAt = 0;
let pendingRead = null;
let extensionPolicyState = null;

function publishExtensionPolicy(policy) {
  const paused = policy.paused || policy.unavailable === true;
  if (extensionPolicyState === paused) return;
  extensionPolicyState = paused;
  window.dispatchEvent(new CustomEvent("lumaris-ed-request-policy", {
    detail: JSON.stringify({ paused }),
  }));
}

function parsePolicy(value) {
  if (!value || typeof value !== "object") return { paused: false, until: null };
  const until = value.until == null ? null : Number(value.until);
  return {
    paused: value.paused === true && (until == null || (Number.isFinite(until) && until > Date.now())),
    until: Number.isFinite(until) ? until : null,
  };
}

function readLocal() {
  try {
    const stored = JSON.parse(localStorage.getItem(LOCAL_KEY) || "null");
    return { ...parsePolicy(stored), checkedAt: Number(stored?.checkedAt) || 0 };
  }
  catch { return { paused: false, until: null }; }
}

function saveLocal(policy) {
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify({ ...policy, checkedAt: Date.now() })); } catch { /* private browsing */ }
}

export async function getEdRequestPolicy({ refresh = false } = {}) {
  const local = readLocal();
  if (!refresh && local.paused && Date.now() - local.checkedAt < CACHE_MS) return local;
  if (!refresh && cached && Date.now() - checkedAt < CACHE_MS) return cached;
  if (pendingRead) return pendingRead;
  pendingRead = (async () => {
    try {
      const res = await authedFetch("/api/settings/workspace", { method: "GET" });
      const payload = await res.json().catch(() => ({}));
      const data = payload?.resp ?? payload;
      if (!res.ok || data?.error) throw new Error("État ÉcoleDirecte indisponible");
      const policy = parsePolicy(data?.prefs?.[SETTING]?.value);
      cached = policy;
      checkedAt = Date.now();
      saveLocal(policy);
      return policy;
    } catch {
      cached = { ...local, unavailable: true };
      checkedAt = Date.now();
      return cached;
    } finally { pendingRead = null; }
  })();
  return pendingRead;
}

export async function assertEdRequestsAllowed() {
  const policy = await getEdRequestPolicy();
  publishExtensionPolicy(policy);
  if (policy.unavailable) throw new Error("État ÉcoleDirecte impossible à vérifier. Les requêtes restent bloquées jusqu’au rétablissement des réglages.");
  if (!policy.paused) return;
  const until = policy.until == null
    ? "jusqu’à réactivation manuelle"
    : `jusqu’au ${new Date(policy.until).toLocaleString("fr-FR")}`;
  throw new Error(`Les requêtes ÉcoleDirecte sont en pause ${until}. Réactive-les dans Réglages.`);
}

export async function setEdRequestPause(until) {
  const policy = { paused: true, until: until == null ? null : Number(until) };
  // Persist the account setting before reporting success; the browser copy is
  // then available synchronously to every Lumaris tab on this device.
  const res = await authedFetch("/api/settings/workspace", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ setting: SETTING, value: policy }),
  });
  const payload = await res.json().catch(() => ({}));
  const data = payload?.resp ?? payload;
  if (!res.ok || data?.error || !data?.saved?.includes(SETTING)) throw new Error("La pause ÉcoleDirecte n’a pas été enregistrée.");
  cached = policy;
  checkedAt = Date.now();
  saveLocal(policy);
  publishExtensionPolicy(policy);
  return policy;
}

export async function resumeEdRequests() {
  const policy = { paused: false, until: null };
  const res = await authedFetch("/api/settings/workspace", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ setting: SETTING, value: policy }),
  });
  const payload = await res.json().catch(() => ({}));
  const data = payload?.resp ?? payload;
  if (!res.ok || data?.error || !data?.saved?.includes(SETTING)) throw new Error("La réactivation ÉcoleDirecte n’a pas été enregistrée.");
  cached = policy;
  checkedAt = Date.now();
  saveLocal(policy);
  publishExtensionPolicy(policy);
  return policy;
}

window.addEventListener("storage", (event) => {
  if (event.key !== LOCAL_KEY) return;
  cached = null;
  checkedAt = 0;
});

// Let each loaded tab tell its browser extension to remove the GTK rule if a
// pause is already active. The extension independently restricts that rule
// to requests initiated by Lumaris.
getEdRequestPolicy().then((policy) => {
  publishExtensionPolicy(policy);
}).catch(() => {});
