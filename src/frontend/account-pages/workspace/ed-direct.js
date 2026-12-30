import { authedFetch } from "/lib/auth.js";
import { assertEdRequestsAllowed } from "./ed-policy.js";
import { edFetch } from "./ed-transport.js";

const ED_API = "https://api.ecoledirecte.com/v3";
const ED_VERSION = "6.15.1";
const SESSION_KEY = `lumaris_ed_local_${location.origin}`;
const PRIVATE_KEY = /(?:token|cookie|password|motdepasse|authorization|^gtk$|^fa$|^cn$|^cv$|^login$|username|email|^mail$|telephone|phone|adresse|address|^commentaires$|^comments?$|^eleve$|^etudiant$|^student$|^account$|^accounts$|^compte$|^personne$|^utilisateur$|^user$|enseignant|professeur|^prof$|teacher|formateur|personnel|intervenant|responsable|auteur|author|created[_-]?by|id[_-]?(?:auteur|author|prof|teacher|enseignant|intervenant|eleve|etudiant|student|utilisateur|account|compte|personne)|(?:nom|prenom|name|firstname|lastname)[_-]?(?:eleve|etudiant|student|personne|utilisateur|user|account|compte|prof|professeur|enseignant|teacher|intervenant))/i;
const PEDAGOGICAL_NAME_CONTEXT = new Set(["matiere", "subject", "discipline", "module", "classe"]);

function safeError(res, json) {
  const code = Number(json?.code ?? res.status);
  if ([401, 403, 520, 525].includes(code) || [401, 403].includes(res.status)) {
    clearEdDirectSession();
    return new Error("La session ÉcoleDirecte a expiré. Reconnecte-toi pour continuer.");
  }
  return new Error(String(json?.message || "ÉcoleDirecte n’a pas pu terminer cette opération.").slice(0, 180));
}

export function sanitizeEdImport(value, parents = []) {
  if (Array.isArray(value)) return value.map((child) => sanitizeEdImport(child, parents));
  if (!value || typeof value !== "object") return value;
  const out = {};
  for (const [key, child] of Object.entries(value)) {
    const lower = key.toLowerCase();
    if (PRIVATE_KEY.test(key)) continue;
    if (["nom", "prenom", "name", "firstname", "lastname"].includes(lower) &&
        !parents.some((parent) => PEDAGOGICAL_NAME_CONTEXT.has(parent.toLowerCase()))) continue;
    out[key] = sanitizeEdImport(child, [...parents.slice(-3), key]);
  }
  return out;
}

export function saveEdDirectSession({ token, eleveId }) {
  const accessToken = String(token || "").trim();
  const studentId = Number(eleveId);
  if (!accessToken || !Number.isSafeInteger(studentId) || studentId <= 0) {
    throw new Error("Session ÉcoleDirecte incomplète.");
  }
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({
      token: accessToken,
      studentId,
      expiresAt: Date.now() + 24 * 60 * 1000,
    }));
  } catch { throw new Error("Le navigateur ne peut pas conserver la session ÉcoleDirecte."); }
}

export function getEdDirectSession() {
  try {
    const value = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null");
    if (value?.token && Number(value.studentId) > 0 && Number(value.expiresAt) > Date.now()) return value;
  } catch { /* empty or invalid browser storage */ }
  return null;
}

export function clearEdDirectSession() {
  try { sessionStorage.removeItem(SESSION_KEY); } catch { /* storage disabled */ }
}

function directURL(path, params = {}) {
  const url = new URL(path, `${ED_API}/`);
  url.searchParams.set("verbe", params.verbe || "get");
  url.searchParams.set("v", ED_VERSION);
  for (const [key, value] of Object.entries(params)) {
    if (key !== "verbe" && value != null && value !== "") url.searchParams.set(key, String(value));
  }
  return url;
}

async function directRequest(path, { data = {}, params = {}, formData = null, rawBody = null, response = "json" } = {}) {
  await assertEdRequestsAllowed();
  const session = getEdDirectSession();
  if (!session) throw new Error("Reconnecte ÉcoleDirecte pour accéder aux fichiers.");
  const url = directURL(path, params);
  const headers = {
    Accept: "application/json, text/plain, */*",
    "User-Agent": "EDMOBILE",
    "X-Token": session.token,
    "X-Version": ED_VERSION,
  };
  let body = rawBody;
  if (formData) body = formData;
  else if (typeof rawBody === "string") headers["Content-Type"] = "application/x-www-form-urlencoded";
  else if (rawBody == null) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams({ data: JSON.stringify(data ?? {}) }).toString();
  }
  const res = await edFetch(url, { method: "POST", headers, body, credentials: "include", cache: "no-store" });
  const rotated = res.headers.get("x-token");
  if (rotated) saveEdDirectSession({ token: rotated, eleveId: session.studentId });
  if (response === "raw") {
    if (!res.ok || !/^attachment/i.test(res.headers.get("content-disposition") || "")) {
      const json = await res.clone().json().catch(() => ({}));
      throw safeError(res, json);
    }
    return res;
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok || Number(json?.code ?? 200) !== 200 || json?.error || json?.success === false) throw safeError(res, json);
  return json;
}

function edData(json) { return json?.data ?? json; }
function validPath(path, session, scope = "E", allowRoot = true) {
  if (typeof path !== "string" || /[\u0000-\u001f/]/.test(path)) throw new Error("Chemin de fichier invalide.");
  const parts = path.split("\\").filter(Boolean);
  if (parts.some((part) => [".", ".."].includes(part.trim()))) throw new Error("Chemin de fichier invalide.");
  if (path && parts.length) {
    const [entity, id] = scope === "E" ? ["E", String(session.studentId)] : scope.split(":");
    if (parts[1] !== entity || parts[2] !== id || (!allowRoot && parts.length < 4)) throw new Error("Chemin hors de cet espace.");
  }
}
function fileName(value) {
  const name = String(value || "").trim();
  if (!name || name === "." || name === ".." || /[\u0000-\u001f\\/]/.test(name)) throw new Error("Nom de fichier invalide.");
  return name;
}
function normalizeNode(node) {
  if (!node || typeof node !== "object") return null;
  return {
    id: String(node.id || ""), name: String(node.libelle || ""), folder: node.type === "folder",
    size: Number(node.taille) || 0, date: node.date || "", readonly: !!node.readonly,
    loaded: node.isLoaded !== false, link: /^https:\/\//i.test(node.url || "") ? node.url : null, node,
  };
}

export async function edDirectWorkspaces() {
  const s = getEdDirectSession();
  if (!s) throw new Error("Reconnecte ÉcoleDirecte pour accéder aux fichiers.");
  const raw = edData(await directRequest(`E/${s.studentId}/espacestravail.awp`));
  const list = Array.isArray(raw) ? raw : raw?.espacesTravail ?? raw?.workspaces;
  if (!Array.isArray(list)) throw new Error("Liste des espaces de travail indisponible.");
  return list.filter((w) => w?.id && w.cloud && (w.estMembre !== false || w.estAdmin)).map((w) => ({
    id: w.id, titre: w.titre || "", description: w.description || "", resume: w.resume || "",
    cloud: !!w.cloud, discussion: !!w.discussion, agenda: !!w.agenda, public: !!w.public,
    ouvert: !!w.ouvert, estMembre: !!w.estMembre, estAdmin: !!w.estAdmin,
    salleDesProfs: !!w.salleDesProfs, creePar: w.creePar || "", nbMembres: w.nbMembres ?? null,
    couleur: w.couleurEvenementAgenda || "", creeLe: w.creeLe || "",
  }));
}

export async function edDirectList(scope, idfolder = "") {
  const s = getEdDirectSession();
  if (!s) throw new Error("Reconnecte ÉcoleDirecte pour accéder aux fichiers.");
  let path;
  if (scope === "E") path = `cloud/E/${s.studentId}.awp`;
  else if (/^W:\d+$/.test(scope)) path = `cloud/W/${scope.slice(2)}.awp`;
  else throw new Error("Espace de travail invalide.");
  validPath(idfolder, s, scope);
  const params = idfolder ? { idfolder } : {};
  const raw = edData(await directRequest(path, { data: { profondeur: 3 }, params }));
  const rows = Array.isArray(raw) ? raw : raw?.children;
  if (!Array.isArray(rows)) throw new Error("Dossier ÉcoleDirecte indisponible.");
  const folders = [], files = [];
  for (const item of rows) {
    const node = normalizeNode(item);
    if (!node?.id || node.name === "/") continue;
    (node.folder ? folders : files).push(node);
  }
  folders.sort((a, b) => a.name.localeCompare(b.name));
  files.sort((a, b) => a.name.localeCompare(b.name));
  if (files.length) {
    const rows = files.map((file) => ({
      id: file.id, path: file.id.replace(/\\/g, "/"), name: file.name, size: file.size,
      last_modified: file.date || null, source: "ed", remote_path: file.id,
    }));
    for (let offset = 0; offset < rows.length; offset += 100) {
      try {
        const registered = await authedFetch("/api/storage/files/register", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ files: rows.slice(offset, offset + 100) }),
        });
        if (!registered.ok) throw new Error("metadata unavailable");
      } catch { /* opening the ED listing must remain available if metadata sync fails */ }
    }
  }
  return { scope, path: idfolder, folders, files, readonly: scope !== "E" };
}

export async function edDirectMkdir(parent, name) {
  const s = getEdDirectSession();
  if (!s) throw new Error("Reconnecte ÉcoleDirecte pour accéder aux fichiers.");
  validPath(parent || "", s);
  const result = await directRequest(`cloud/E/${s.studentId}.awp`, {
    params: { verbe: "post" }, data: { parentNode: { id: parent || "", type: "folder" }, libelle: fileName(name), typeRessource: "folder" },
  });
  return normalizeNode(edData(result));
}

export async function edDirectRename(node, newName) {
  const s = getEdDirectSession();
  if (!s) throw new Error("Reconnecte ÉcoleDirecte pour accéder aux fichiers.");
  validPath(node?.id, s, "E", false);
  if (node?.readonly) throw new Error("Cet espace est en lecture seule.");
  const rawNode = node?.node || node;
  const edNode = { ...rawNode, id: rawNode?.id || node?.id, libelle: rawNode?.libelle || node?.name || node?.libelle,
    type: rawNode?.type || (node?.folder ? "folder" : "file") };
  return directRequest(`cloud/E/${s.studentId}.awp`, { params: { verbe: "put" }, data: { node: edNode, newLibelle: fileName(newName) } });
}

export async function edDirectDelete(nodes) {
  const s = getEdDirectSession();
  if (!s) throw new Error("Reconnecte ÉcoleDirecte pour accéder aux fichiers.");
  const list = (Array.isArray(nodes) ? nodes : [nodes]).map((node) => node?.node || node);
  if (!list.length) throw new Error("Aucun élément à supprimer.");
  for (const node of list) {
    validPath(node?.id, s, "E", false);
    if (node?.readonly) throw new Error("Cet espace est en lecture seule.");
  }
  return directRequest(`cloud/E/${s.studentId}/visibility.awp`, { params: { verbe: "delete" }, data: { tabNodes: list } });
}

export async function edDirectSetHomeworkDone(id, done) {
  const homeworkId = Number(id);
  if (!Number.isSafeInteger(homeworkId) || homeworkId <= 0) throw new Error("Identifiant de devoir invalide.");
  const value = !!done;
  const idText = String(homeworkId);
  const s = getEdDirectSession();
  if (s) {
    try {
      await directRequest(`Eleves/${s.studentId}/cahierdetexte.awp`, {
        params: { verbe: "put" },
        data: { idDevoirsEffectues: value ? [homeworkId] : [], idDevoirsNonEffectues: value ? [] : [homeworkId] },
      });
      // Best-effort mirror acknowledgement. If it fails, a task toggle may
      // still be present in the queue, and the next iPhone import refreshes it.
      const ack = await postHomeworkMutation("done", idText, value).catch(() => null);
      return { ok: true, done: value, pending: ack?.pending === true };
    } catch { /* no local ED session, a paused connection or an ED refusal: queue below */ }
  }

  const queued = await postHomeworkMutation("queue-done", idText, value);
  if (queued?.queued !== true) throw new Error("Lumaris n’a pas pu enregistrer la mise à jour pour la prochaine synchronisation ÉcoleDirecte.");
  return { ok: true, done: value, pending: true };
}

async function postHomeworkMutation(route, id, done) {
  const res = await authedFetch(`/api/ed/homeworks/${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, done }),
  });
  const data = await res.json().catch(() => ({}));
  const result = data?.resp ?? data;
  if (!res.ok || result?.error) throw new Error(result?.error || "Mise à jour du devoir impossible.");
  return result;
}

export async function edDirectUpload(file, parent = "") {
  const s = getEdDirectSession();
  if (!s) throw new Error("Reconnecte ÉcoleDirecte pour accéder aux fichiers.");
  validPath(parent, s);
  fileName(file?.name);
  const body = new FormData();
  body.append("file", file, file.name || "fichier");
  return directRequest("televersement.awp", { params: { verbe: "post", mode: "CLOUD", dest: parent || "" }, formData: body });
}

export async function edDirectDownload(unc) {
  const s = getEdDirectSession();
  if (!s) throw new Error("Reconnecte ÉcoleDirecte pour accéder aux fichiers.");
  if (!unc) throw new Error("Chemin de fichier manquant.");
  const parts = String(unc).split("\\").filter(Boolean);
  const isWorkspace = parts[1] === "W" && /^\d+$/.test(parts[2] || "");
  const entity = isWorkspace ? { idEntity: Number(parts[2]), typeEntity: "W" } : { idEntity: s.studentId, typeEntity: "E" };
  validPath(unc, s, isWorkspace ? `W:${entity.idEntity}` : "E", false);
  const body = new URLSearchParams({ leTypeDeFichier: "CLOUD", fichierId: unc, token: s.token, data: JSON.stringify(entity) });
  return directRequest("telechargement.awp", { params: { verbe: "get" }, rawBody: body.toString(), response: "raw" });
}

export async function syncEdImport(payloads) {
  const clean = sanitizeEdImport(payloads);
  if (!clean || !Object.keys(clean).length) throw new Error("Aucune donnée ÉcoleDirecte à synchroniser.");
  const res = await authedFetch("/api/ed/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ payloads: clean }),
  });
  const envelope = await res.json().catch(() => ({}));
  // main-client-worker wraps successful API results as { resp }. Inspect the
  // actual import result so a partial timetable failure cannot look successful.
  const result = envelope?.resp ?? envelope;
  if (!res.ok || result?.error || result?.ok === false) {
    throw new Error(result?.error || envelope?.error || "Synchronisation ÉcoleDirecte impossible.");
  }
  if (result?.imported?.timetable !== true) {
    const detail = result?.sync?.timetable?.error || result?.sync?.timetable?.skipped;
    throw new Error(`La connexion ÉcoleDirecte a répondu, mais l’emploi du temps n’a pas été enregistré${detail ? ` : ${detail}` : "."}`);
  }
  window.dispatchEvent(new CustomEvent("lumaris-ed-imported", { detail: { timetable: true } }));
  return result;
}
