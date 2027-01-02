// Transport des requêtes ÉcoleDirecte.
// Chrome, Edge, Opera et Firefox : fetch direct, l'extension adapte les
// en-têtes. Safari ne le permet pas : l'extension fournie avec l'app Lumaris
// reçoit la requête par événement et l'app l'envoie depuis l'appareil.

const MOBILE_VERSION = "6.15.1";
const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 45_000;

export function edBridgeReady() {
  try { return JSON.parse(document.documentElement.dataset.lumarisEdConnect || "null")?.bridge === true; }
  catch { return false; }
}

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function askBridge(request) {
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      window.removeEventListener("lumaris-ed-response", onReply);
    };
    const onReply = (event) => {
      let detail = null;
      try { detail = JSON.parse(event.detail); } catch { return; }
      if (detail?.id !== id) return;
      finish();
      if (detail.reply?.ok) resolve(detail.reply);
      else reject(new Error(detail.reply?.error || "L’extension Lumaris n’a pas pu joindre ÉcoleDirecte."));
    };
    const timer = setTimeout(() => {
      finish();
      reject(new Error("L’extension Lumaris ne répond pas. Recharge la page puis réessaie."));
    }, TIMEOUT_MS);
    window.addEventListener("lumaris-ed-response", onReply);
    window.dispatchEvent(new CustomEvent("lumaris-ed-request", { detail: JSON.stringify({ id, request }) }));
  });
}

// Même contrat que fetch(). `reset` oublie la session ÉcoleDirecte précédente.
export async function edFetch(input, init = {}, { reset = false } = {}) {
  if (!edBridgeReady()) {
    // L'extension autorise toutes les origines (*) : un navigateur refuse alors
    // les requêtes avec cookies, et ces deux en-têtes ne sont pas autorisés.
    const { "User-Agent": _agent, "X-Version": _version, ...headers } = init.headers || {};
    try {
      return await fetch(input, { ...init, headers, credentials: "omit" });
    } catch {
      throw new Error(navigator.onLine === false
        ? "Tu es hors ligne. Vérifie ta connexion, puis réessaie."
        : "Le navigateur n’a pas pu joindre ÉcoleDirecte. Vérifie que l’extension Lumaris ED Connect est activée et autorisée sur ecoledirecte.com, puis recharge la page.");
    }
  }
  const url = new URL(input);
  url.searchParams.set("v", MOBILE_VERSION);
  const headers = { ...init.headers };
  let body = "";
  if (init.body != null) {
    // Response encode les formulaires de fichiers avec leur séparateur.
    const encoded = new Response(init.body);
    const buffer = await encoded.arrayBuffer();
    if (buffer.byteLength > MAX_BYTES) throw new Error("Fichier trop volumineux pour l’extension Safari (5 Mo maximum).");
    if (init.body instanceof FormData) headers["Content-Type"] = encoded.headers.get("content-type");
    body = toBase64(buffer);
  }
  const reply = await askBridge({ url: url.href, method: init.method || "GET", headers, body, reset });
  const status = Number(reply.status) || 502;
  const bytes = Uint8Array.from(atob(reply.body || ""), (char) => char.charCodeAt(0));
  const response = new Response([204, 205, 304].includes(status) ? null : bytes, { status, headers: reply.headers });
  return Object.assign(response, { edSession: reply.session === true });
}

// Identifiant d'appareil attendu par la connexion mobile : ÉcoleDirecte évite
// ainsi de redemander la vérification à chaque connexion.
export function edDeviceFields() {
  if (!edBridgeReady()) return {};
  const key = "lumaris_ed_device";
  let uuid = "";
  try { uuid = localStorage.getItem(key) || ""; } catch { /* stockage désactivé */ }
  if (!uuid) {
    uuid = crypto.randomUUID();
    try { localStorage.setItem(key, uuid); } catch { /* stockage désactivé */ }
  }
  return { sesouvenirdemoi: true, uuid };
}
