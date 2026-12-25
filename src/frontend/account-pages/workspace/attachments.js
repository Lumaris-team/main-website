// File attachments — uploads go to MEGA via /api/files/upload (the worker
// registers each file in the storage D1 `files` table, id = MEGA node ID).
// Files can also be linked from ÉcoleDirecte (cloud + workspaces): the chip
// id is the ED UNC path and the row is registered with source="ed" so lookup,
// download and chapter linking stay uniform. The field stores a JSON array
// of file ids resolved through /api/storage/files/lookup.

import { authedFetch } from "/lib/auth.js";
import { lumarisAlert } from "/lib/dialog.js";
import { icon as uiIcon } from "/lib/ui-icons.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Stored value → array of MEGA node IDs. Accepts JSON array (of strings or
// {id} objects) or legacy newline-separated ids.
export function attIds(value) {
  const p = (() => { try { return typeof value === "string" ? JSON.parse(value) : value; } catch { return null; } })();
  if (Array.isArray(p)) return p.map((x) => (typeof x === "string" ? x : x?.id)).filter(Boolean);
  return String(value ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
}

export function attJSON(value) {
  return JSON.stringify(attIds(value));
}

export function attFieldHTML(f, value, kind = "items") {
  const ids = attIds(value);
  return `
    <div class="ws-att" data-att-field="${esc(f.key)}" data-att-kind="${esc(kind)}">
      <div class="ws-att-list" data-att-list>${ids.map((id) => `<span class="ws-att-chip" data-att-id="${esc(id)}">…</span>`).join("")}</div>
      <div class="ws-att-bar">
        <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" data-att-add>+ Joindre un fichier</button>
        <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" data-att-link title="Lier un fichier déjà présent dans tes fichiers">${uiIcon("link", 13)} Fichier existant</button>
        <input type="file" data-att-input hidden multiple>
        <span class="ws-att-hint">MEGA ou ÉcoleDirecte — les IDs sont enregistrés avec l'élément.</span>
      </div>
      <input type="hidden" data-att-ids value='${esc(JSON.stringify(ids))}'>
    </div>`;
}

function attSync(wrap) {
  const ids = [...wrap.querySelectorAll("[data-att-id]")].map((c) => c.dataset.attId);
  wrap.querySelector("[data-att-ids]").value = JSON.stringify(ids);
}

const fileCache = new Map(); // id -> {name,size,path}

async function lookupFiles(ids) {
  const missing = ids.filter((id) => !fileCache.has(id));
  if (missing.length) {
    try {
      const res = await authedFetch("/api/storage/files/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: missing }),
      });
      const data = await res.json().catch(() => ({}));
      for (const f of data?.resp?.files || data?.files || []) {
        fileCache.set(String(f.id), { name: f.name, size: f.size, path: f.path, source: f.source || "mega", remote: f.remote_path || f.path });
      }
    } catch { /* keep fallback labels */ }
    for (const id of missing) if (!fileCache.has(id)) fileCache.set(id, { name: id, size: 0, path: null });
  }
  return ids.map((id) => fileCache.get(String(id)) || { name: id, size: 0, path: null });
}

function fmtSize(bytes) {
  if (!bytes) return "";
  const k = 1024, s = ["o", "Ko", "Mo", "Go"];
  const i = Math.min(s.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return `${(bytes / Math.pow(k, i)).toFixed(i ? 1 : 0)} ${s[i]}`;
}

async function renderAttChips(wrap) {
  const list = wrap.querySelector("[data-att-list]");
  if (!list) return;
  const ids = [...wrap.querySelectorAll("[data-att-id]")].map((c) => c.dataset.attId);
  const files = await lookupFiles(ids);
  // Keep in-flight upload chips (no data-att-id yet) — a rebuild must not
  // wipe progress indicators for files still uploading.
  const pending = [...list.querySelectorAll(":scope > :not([data-att-id])")];
  list.innerHTML = ids.map((id, i) => {
    const f = files[i] || {};
    const size = fmtSize(f.size);
    return `
      <span class="ws-att-chip" data-att-id="${esc(id)}" data-att-path="${esc(f.path || "")}" data-att-source="${esc(f.source || "mega")}" data-att-remote="${esc(f.remote || "")}" title="${esc(f.path || id)}">
        <span class="ws-att-name">${esc(f.name || id)}${f.source === "ed" ? ' <span class="ws-att-src">ED</span>' : ""}</span>
        ${size ? `<span class="ws-att-size">${size}</span>` : ""}
        <button type="button" class="ws-att-x" data-att-del title="Détacher">${uiIcon("x", 13)}</button>
      </span>`;
  }).join("");
  for (const p of pending) list.appendChild(p);
}

async function openAttFile(chip) {
  const path = chip.dataset.attPath;
  if (!path) return;
  const ed = chip.dataset.attSource === "ed";
  const remote = ed ? chip.dataset.attRemote || path : path.replace(/^files\//, "");
  const route = ed ? "/api/ed/files/download/" : "/api/files/content/";
  try {
    const res = await authedFetch(route + encodeURIComponent(remote));
    if (res.status === 409) throw new Error("Reconnecte ÉcoleDirecte depuis l’emploi du temps.");
    if (!res.ok || !/^attachment/i.test(res.headers.get("content-disposition") || ""))
      throw new Error("Téléchargement impossible.");
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = remote.split(/[\\/]/).pop() || "fichier";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (e) {
    lumarisAlert(e.message || "Échec de l'ouverture du fichier");
  }
}

// Picker modal — link an existing file from storage (MEGA) or ÉcoleDirecte
// (cloud élève + espaces de travail). ED picks register the UNC path in the
// storage `files` table (source="ed") so the chip/lookup/download flow is
// identical to MEGA.
async function openFilePicker(wrap) {
  const list = wrap.querySelector("[data-att-list]");
  const linked = new Set([...wrap.querySelectorAll("[data-att-id]")].map((c) => c.dataset.attId));

  const root = document.createElement("div");
  root.className = "ws-modal-root att-picker-root";
  root.innerHTML = `
    <div class="ws-modal-backdrop"></div>
    <div class="ws-modal att-picker" role="dialog" aria-modal="true">
      <div class="ws-modal-head">
        <h2>Lier un fichier existant</h2>
        <button class="ws-icon-btn" type="button" data-close>${uiIcon("x", 13)}</button>
      </div>
      <div class="att-picker-tabs" data-tabs>
        <button type="button" class="files-tab active" data-tab="storage">Stockage</button>
        <button type="button" class="files-tab" data-tab="edcloud">${uiIcon("cloud", 13)} Cloud ED</button>
        <button type="button" class="files-tab" data-tab="edws">${uiIcon("users", 13)} Espaces ED</button>
      </div>
      <div class="att-picker-search" data-search-wrap>
        <input type="search" data-search placeholder="Rechercher par nom ou dossier…" autocomplete="off">
      </div>
      <div class="att-picker-crumbs" data-crumbs hidden></div>
      <div class="ws-modal-body att-picker-body" data-results>
        <p class="ct-note">Chargement…</p>
      </div>
      <div class="ws-modal-foot">
        <button class="ws-btn ws-btn-ghost" type="button" data-close>Fermer</button>
      </div>
    </div>`;
  document.body.appendChild(root);

  const close = () => { document.removeEventListener("keydown", escH); root.remove(); };
  const escH = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", escH);
  root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
  root.querySelector(".ws-modal-backdrop").addEventListener("click", close);

  const results = root.querySelector("[data-results]");
  const search = root.querySelector("[data-search]");
  const tabs = root.querySelector("[data-tabs]");
  const crumbs = root.querySelector("[data-crumbs]");
  const searchWrap = root.querySelector("[data-search-wrap]");
  let debounce = null;
  let revision = 0;
  let tab = "storage";
  // ED browse state: trail = [{label, scope, idfolder}] ; mode wslist | cloud | ws
  let edMode = "cloud";
  let edTrail = [{ label: "Cloud", scope: "E", idfolder: "" }];
  let edWorkspaces = [];

  const currentEntry = () => edTrail[edTrail.length - 1] || { label: "Cloud", scope: "E", idfolder: "" };

  const addChip = (id, name, size, path, source, remote) => {
    fileCache.set(String(id), { name, size, path, source: source || "mega", remote: remote || path });
    const c = document.createElement("span");
    c.className = "ws-att-chip";
    c.dataset.attId = id;
    c.dataset.attPath = path || "";
    c.dataset.attSource = source || "mega";
    c.dataset.attRemote = remote || path || "";
    list.appendChild(c);
    linked.add(String(id));
    attSync(wrap);
    renderAttChips(wrap);
  };

  const onPick = (btn, meta) => {
    if (linked.has(String(meta.id))) return;
    addChip(meta.id, meta.name, meta.size, meta.path, meta.source, meta.remote);
    btn.disabled = true;
    btn.textContent = "Lié";
  };

  const rowHTML = (m, pickLabel = "+ Lier") => `
    <div class="att-picker-row" data-kind="${m.kind || "file"}" data-meta='${esc(JSON.stringify(m))}'>
      <div class="att-picker-info">
        <span class="att-picker-name">${m.kind === "folder" ? `${uiIcon("folder", 13)} ` : ""}${esc(m.name || m.id)}${m.source === "ed" ? ' <span class="ws-att-src">ED</span>' : ""}${m.readonly ? ' <span class="ws-att-src">RO</span>' : ""}</span>
        <span class="att-picker-meta">${esc(m.meta || "")}${m.size ? ` · ${fmtSize(m.size)}` : ""}</span>
      </div>
      ${m.kind === "file"
        ? `<button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" data-pick ${linked.has(String(m.id)) ? "disabled" : ""}>${linked.has(String(m.id)) ? `${uiIcon("check", 11)} Lié` : pickLabel}</button>`
        : `<button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" data-enter>Ouvrir ›</button>`}
    </div>`;

  results.addEventListener("click", async (e) => {
    const enter = e.target.closest("[data-enter]");
    if (enter) {
      const row = enter.closest("[data-meta]");
      const m = JSON.parse(row.dataset.meta);
      if (m.kind === "ws") { edMode = "ws"; edTrail = [{ label: m.name, scope: `W:${m.id}`, idfolder: "" }]; }
      else { const cur = currentEntry(); edTrail.push({ label: m.name, scope: cur.scope, idfolder: m.id }); }
      load();
      return;
    }
    const pick = e.target.closest("[data-pick]");
    if (!pick || pick.disabled) return;
    const row = pick.closest("[data-meta]");
    const m = JSON.parse(row.dataset.meta);
    if (m.source === "ed") {
      // Register the ED node in the storage files table (id = UNC path).
      const remote = m.remote || m.id;
      pick.disabled = true;
      try {
        const response = await authedFetch("/api/storage/files/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ file: { id: remote, path: remote.replace(/\\/g, "/"), name: m.name, size: m.size || 0, source: "ed", remote_path: remote } }),
        });
        if (!response.ok || (await response.json()).resp?.registered !== 1) throw new Error();
      } catch {
        pick.disabled = false;
        lumarisAlert("Impossible de lier ce fichier. Réessaie dans un instant.");
        return;
      }
      if (!root.isConnected) return;
      onPick(pick, { id: remote, name: m.name, size: m.size, path: remote.replace(/\\/g, "/"), source: "ed", remote });
    } else {
      onPick(pick, { id: m.id, name: m.name, size: m.size, path: m.path, source: "mega", remote: m.path });
    }
  });

  // ---------- storage tab (existing MEGA search) ----------
  const renderStorage = (files) => {
    if (!files.length) { results.innerHTML = `<p class="ct-note">Aucun fichier${search.value.trim() ? " pour cette recherche" : ""}.</p>`; return; }
    results.innerHTML = files.map((f) => {
      const already = linked.has(String(f.id));
      const size = fmtSize(f.size);
      const dir = String(f.path || "").replace(/^files\//, "").split("/").slice(0, -1).join("/");
      const src = f.source === "ed" ? "ed" : "mega";
      const meta = {
        kind: "file", id: f.id, name: f.name || f.id, size: f.size || 0,
        path: f.path || "", source: src, remote: f.remote_path || f.path || "",
        meta: `${dir || "racine"} · ${src === "ed" ? "ÉcoleDirecte" : "MEGA"}`,
      };
      return rowHTML(meta);
    }).join("");
  };

  const loadStorage = async () => {
    const request = ++revision;
    results.innerHTML = `<p class="ct-note">Chargement…</p>`;
    try {
      const res = await authedFetch("/api/storage/files/list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ search: search.value.trim(), limit: 200 }),
      });
      const data = await res.json().catch(() => ({}));
      if (revision !== request) return;
      if (!res.ok) throw new Error("Stockage indisponible.");
      renderStorage(data?.resp?.files || data?.files || []);
    } catch (e) {
      if (revision !== request) return;
      results.innerHTML = `<p class="ct-note">Erreur : ${esc(e.message)}</p>`;
    }
  };

  // ---------- ED tabs ----------
  const edList = async (scope, idfolder = "") => {
    const seg = idfolder ? `/${encodeURIComponent(idfolder)}` : "";
    const res = await authedFetch(`/api/ed/files/list/${scope}${seg}`);
    const data = await res.json().catch(() => ({}));
    if (res.status === 409 || data?.resp?.qcm_required || data?.resp?.ed_session_cold) throw new Error("Reconnecte ÉcoleDirecte depuis l’emploi du temps.");
    if (!res.ok || data?.error || data?.resp?.error) throw new Error("Accès aux fichiers impossible.");
    const d = data?.resp || data || {};
    return {
      readonly: !!d.readonly,
      folders: (d.folders || []).map((n) => ({ kind: "folder", id: n.id, name: n.name || n.id, readonly: !!n.readonly })),
      files: (d.files || []).map((n) => ({ kind: "file", id: n.id, name: n.name || n.id, size: n.size || 0, readonly: !!n.readonly, link: n.link || null })),
    };
  };

  const edWorkspacesList = async () => {
    const res = await authedFetch("/api/ed/files/workspaces");
    const data = await res.json().catch(() => ({}));
    if (res.status === 409 || data?.resp?.qcm_required || data?.resp?.ed_session_cold) throw new Error("Reconnecte ÉcoleDirecte depuis l’emploi du temps.");
    if (!res.ok || data?.error || data?.resp?.error) throw new Error("Accès aux fichiers impossible.");
    return data?.resp?.workspaces || data?.workspaces || [];
  };

  const renderEdCrumbs = () => {
    if (tab === "storage" || edMode === "wslist") { crumbs.hidden = true; crumbs.innerHTML = ""; return; }
    crumbs.hidden = false;
    crumbs.innerHTML = edTrail.map((t, i) =>
      `<button type="button" class="att-crumb" data-i="${i}">${esc(t.label)}</button>`
    ).join("");
    crumbs.querySelectorAll("[data-i]").forEach((b) => b.addEventListener("click", () => {
      edTrail = edTrail.slice(0, Number(b.dataset.i) + 1);
      load();
    }));
  };

  const loadEd = async () => {
    const request = ++revision;
    renderEdCrumbs();
    results.innerHTML = `<p class="ct-note">Chargement…</p>`;
    try {
      if (edMode === "wslist") {
        const spaces = await edWorkspacesList();
        if (revision !== request) return;
        edWorkspaces = spaces;
        if (!edWorkspaces.length) { results.innerHTML = `<p class="ct-note">Aucun espace de travail.</p>`; return; }
        results.innerHTML = edWorkspaces.map((w) => rowHTML({
          kind: "ws", id: w.id, name: w.titre || "Espace de travail",
          meta: `${w.creePar ? `par ${w.creePar}` : ""}${w.nbMembres != null ? ` · ${w.nbMembres} membre(s)` : ""}${w.cloud ? "" : " · sans cloud"}${w.estMembre ? "" : " · accès requis"}`,
        })).join("");
        return;
      }
      const cur = currentEntry();
      const d = await edList(cur.scope, cur.idfolder);
      if (revision !== request) return;
      const items = [
        ...d.folders.map((f) => ({ ...f, meta: "dossier", source: "ed", remote: f.id })),
        ...d.files.map((f) => ({
          ...f, source: "ed", remote: f.id,
          meta: `${d.readonly || f.readonly ? "lecture seule · " : ""}${cur.label}`,
        })),
      ];
      if (!items.length) { results.innerHTML = `<p class="ct-note">Dossier vide${d.readonly ? " (lecture seule)" : ""}.</p>`; return; }
      results.innerHTML = items.map((m) => rowHTML(m)).join("");
    } catch (e) {
      if (revision !== request) return;
      results.innerHTML = `<p class="ct-note">Erreur : ${esc(e.message)}</p>`;
    }
  };

  const load = () => {
    if (tab === "storage") { renderEdCrumbs(); loadStorage(); }
    else loadEd();
  };

  tabs.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => {
    tab = b.dataset.tab;
    tabs.querySelectorAll("[data-tab]").forEach((x) => x.classList.toggle("active", x === b));
    searchWrap.style.display = tab === "storage" ? "" : "none";
    if (tab === "edcloud") { edMode = "cloud"; edTrail = [{ label: "Cloud", scope: "E", idfolder: "" }]; }
    if (tab === "edws") { edMode = "wslist"; }
    search.value = "";
    load();
  }));

  search.addEventListener("input", () => { clearTimeout(debounce); debounce = setTimeout(() => { if (tab === "storage") loadStorage(); }, 250); });

  load();
}

// Wire upload / remove / open on a container that holds [data-att-field] widgets.
export function bindAttachments(root) {
  root.querySelectorAll("[data-att-field]").forEach((wrap) => {
    if (wrap.dataset.attBound) return;
    wrap.dataset.attBound = "1";
    const kind = wrap.dataset.attKind || "items";
    const input = wrap.querySelector("[data-att-input]");
    const list = wrap.querySelector("[data-att-list]");

    wrap.querySelector("[data-att-add]")?.addEventListener("click", () => input?.click());
    wrap.querySelector("[data-att-link]")?.addEventListener("click", () => openFilePicker(wrap));
    input?.addEventListener("change", async () => {
      const files = [...(input.files || [])];
      input.value = "";
      for (const file of files) {
        const safe = file.name.replace(/[^\w.\-]+/g, "_").slice(-80);
        const rel = `attachments/${kind}/${Date.now()}-${safe}`;
        const fd = new FormData();
        fd.append("file", file);
        fd.append("relativePath", rel);
        const chip = document.createElement("span");
        chip.className = "ws-att-chip ws-att-uploading";
        chip.innerHTML = `<span class="ws-att-name">${esc(file.name)}…</span>`;
        list.appendChild(chip);
        try {
          const res = await authedFetch("/api/files/upload", { method: "POST", body: fd });
          const data = await res.json().catch(() => ({}));
          const nodeId = data?.resp?.nodeId || data?.nodeId;
          if (!res.ok || !nodeId) throw new Error(data?.error || data?.resp?.error || `HTTP ${res.status}`);
          fileCache.set(String(nodeId), { name: file.name, size: file.size, path: `files/${rel}`, source: "mega", remote: `files/${rel}` });
          chip.remove();
          const c = document.createElement("span");
          c.className = "ws-att-chip";
          c.dataset.attId = nodeId;
          c.dataset.attPath = `files/${rel}`;
          c.dataset.attSource = "mega";
          c.dataset.attRemote = `files/${rel}`;
          list.appendChild(c);
          attSync(wrap);
          renderAttChips(wrap);
        } catch (e) {
          chip.remove();
          lumarisAlert(`Échec de l'envoi de ${file.name} : ${e.message}`);
        }
      }
    });

    list?.addEventListener("click", (e) => {
      const del = e.target.closest("[data-att-del]");
      if (del) {
        del.closest("[data-att-id]")?.remove();
        attSync(wrap);
        renderAttChips(wrap);
        return;
      }
      const chip = e.target.closest("[data-att-id]");
      if (chip && !e.target.closest("button")) openAttFile(chip);
    });

    renderAttChips(wrap);
  });
}
