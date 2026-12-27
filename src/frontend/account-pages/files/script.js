import { revealPanel } from "/lib/panel-motion.js";
// ===================== FILES PAGE JAVASCRIPT =====================
// Two sources: MEGA (read/write, existing /api/files/*) and ÉcoleDirecte
// (Cloud élève = read/write, Espaces de travail = read-only) via /api/ed/files/*.

import { authedFetch } from "/lib/auth.js";
import { loadIcons } from "/lib/icons.js";
import { lumarisAlert } from "/lib/dialog.js";
import { icon as uiIcon } from "/lib/ui-icons.js";
import { logWarn, logError, errMsg } from "/lib/log.js";

// ---------- state ----------
let source = "mega";            // "mega" | "ed"
let edView = "cloud";           // "cloud" | "workspaces" | "ws"
let edWorkspaces = [];
let edWsId = null;              // workspace being browsed
let edWsTitle = "";

// MEGA browsing state
let currentPath = "";
let files = [];
let folders = [];
let deletingItem = null;
let selectedFile = null;

// ED browsing state — trail of {label, scope, idfolder}
let edTrail = [{ label: "Cloud", scope: "E", idfolder: "" }];
let edFolders = [];
let edFiles = [];
let edReadOnly = false;
let edSelected = null;

// Cache configuration (MEGA only — ED calls are live)
const CACHE_PREFIX = 'files_cache_';
const CACHE_DURATION = 5 * 60 * 1000;

// ===================== CACHE (MEGA) =====================

function getCacheKey(path) {
  return `${CACHE_PREFIX}${window.__ACCOUNT_BASE_PATH__}:${path}`;
}

function getCachedData(path) {
  try {
    const cached = sessionStorage.getItem(getCacheKey(path));
    if (!cached) return null;
    const data = JSON.parse(cached);
    if (Date.now() - data.timestamp > CACHE_DURATION) {
      sessionStorage.removeItem(getCacheKey(path));
      return null;
    }
    return data.content;
  } catch { return null; }
}

function setCachedData(path, data) {
  try {
    sessionStorage.setItem(getCacheKey(path), JSON.stringify({ content: data, timestamp: Date.now() }));
  } catch { /* quota */ }
}

// ===================== API — MEGA =====================

async function downloadFiles(path = "", useCache = true) {
  if (useCache) {
    const cached = getCachedData(path);
    if (cached) return cached;
  }
  const response = await authedFetch(`/api/files/list/${encodeURIComponent(path)}`, { method: 'GET' });
  const data = await response.json();
  if (!response.ok || !data.resp || data.resp.error) {
    throw new Error(data?.error || data?.resp?.error || "Dossier indisponible");
  }
  setCachedData(path, data.resp);
  return data.resp;
}

async function uploadFile(relativePath, file) {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('relativePath', relativePath);
  const response = await authedFetch('/api/files/upload', { method: 'POST', body: formData });
  if (!response.ok) {
    const errorData = await response.json();
    throw new Error(errorData.error || 'Failed to upload file');
  }
  return (await response.json()).resp;
}

async function createFolder(relativePath) {
  const response = await authedFetch('/api/files/folder', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ relativePath })
  });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Failed to create folder');
  return (await response.json()).resp;
}

async function deleteFile(relativePath) {
  const response = await authedFetch(`/api/files/delete/${encodeURIComponent(relativePath)}`, { method: 'DELETE' });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Failed to delete item');
  return (await response.json()).resp;
}

async function renameItem(oldPath, newName) {
  const response = await authedFetch('/api/files/rename', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ oldPath, newName })
  });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Failed to rename item');
  return (await response.json()).resp;
}

// ===================== API — ÉcoleDirecte =====================

const enc = encodeURIComponent;
let navigation = 0;
const escapeText = value => String(value ?? "").replaceAll("&","&amp;").replaceAll("<","&lt;")
  .replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");

async function checkedEd(res) {
  const data = await res.json().catch(() => null);
  const payload = data?.resp ?? data;
  if (res.status === 409 || payload?.ed_session_cold || payload?.qcm_required)
    throw new Error("Reconnecte ÉcoleDirecte depuis l’emploi du temps pour accéder aux fichiers.");
  if (!res.ok || !payload || payload.error || payload.ok === false)
    throw new Error("ÉcoleDirecte n’a pas pu terminer cette opération. Réessaie dans un instant.");
  return payload;
}

async function edWorkspacesList() {
  const res = await authedFetch('/api/ed/files/workspaces', { method: 'GET' });
  const data = await checkedEd(res);
  if (!Array.isArray(data.workspaces)) throw new Error("Espaces indisponibles.");
  return data.workspaces;
}

// scope: "E" | "W:{id}" ; idfolder: UNC path ("" = root)
async function edList(scope, idfolder = "") {
  const seg = idfolder ? `/${enc(idfolder)}` : "";
  const res = await authedFetch(`/api/ed/files/list/${scope}${seg}`, { method: 'GET' });
  const data = await checkedEd(res);
  const d = data;
  if (!Array.isArray(d.files) || !Array.isArray(d.folders)) throw new Error("Dossier inaccessible.");
  return {
    folders: (d.folders || []).map(normalizeEdNode),
    files: (d.files || []).map(normalizeEdNode),
    readonly: !!d.readonly,
  };
}

function normalizeEdNode(n) {
  const name = n.name || "";
  const ext = n.folder ? "" : (name.includes(".") ? name.split(".").pop().toLowerCase() : "");
  return {
    id: n.id,                    // UNC path — deep reference
    name,
    path: n.id,                  // used as breadcrumb/dedup key
    folder: !!n.folder,
    size: n.size || 0,
    modified: n.date || "",
    extension: ext,
    readonly: !!n.readonly,
    link: /^https:\/\//i.test(n.link) ? n.link : null,
    node: n,                     // raw node for rename/delete payloads
  };
}

async function edMkdir(parent, name) {
  const res = await authedFetch('/api/ed/files/mkdir', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ parent, name })
  });
  await checkedEd(res);
}

async function edRename(node, newLibelle) {
  const res = await authedFetch('/api/ed/files/rename', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ node: node.node || { id: node.id, libelle: node.name, type: node.folder ? "folder" : "file" }, newLibelle })
  });
  await checkedEd(res);
}

async function edDelete(nodes) {
  const res = await authedFetch('/api/ed/files/delete', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nodes: nodes.map((n) => n.node || { id: n.id, libelle: n.name, type: n.folder ? "folder" : "file" }) })
  });
  await checkedEd(res);
}

async function edUpload(file, parent) {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('parent', parent || "");
  const res = await authedFetch('/api/ed/files/upload', { method: 'POST', body: formData });
  await checkedEd(res);
}

// Download → blob → object URL (the endpoint needs the Bearer token).
async function downloadDocument(item, mega = false) {
  const path = mega ? "/api/files/content/"+enc(item.path) : "/api/ed/files/download/"+enc(item.id);
  const res = await authedFetch(path, { method: 'GET' });
  if (res.status === 409) throw new Error("Reconnecte ÉcoleDirecte depuis l’emploi du temps.");
  if (!res.ok || !/^attachment/i.test(res.headers.get("content-disposition") || "")) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.error || `Téléchargement impossible (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = item.name || 'fichier';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// ===================== UTILITY =====================

function formatFileSize(bytes) {
  if (!bytes) return '0 o';
  const k = 1024, sizes = ['o', 'Ko', 'Mo', 'Go', 'To'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return `${(bytes / Math.pow(k, i)).toFixed(i ? 1 : 0)} ${sizes[i]}`;
}

function getFolderIcon() {
  return `<span data-icon="https://shared-assets.lumaris.fr.eu.org/icons/folder.svg"></span>`;
}
function getFileIcon() {
  return `<span data-icon="https://shared-assets.lumaris.fr.eu.org/icons/file.svg"></span>`;
}
async function loadIconsLocal(container) { await loadIcons(container); }

// ===================== TABS / NAVIGATION =====================

function renderSourceTabs() {
  let bar = document.getElementById('files-source-tabs');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'files-source-tabs';
    bar.className = 'files-source-tabs';
    const header = document.querySelector('.files-header');
    header?.appendChild(bar);
  }
  bar.innerHTML = `
    <button type="button" class="files-tab ${source === 'mega' ? 'active' : ''}" data-src="mega">MEGA</button>
    <button type="button" class="files-tab ${source === 'ed' ? 'active' : ''}" data-src="ed">ÉcoleDirecte</button>`;
  bar.querySelectorAll('[data-src]').forEach((b) => b.addEventListener('click', () => {
    if (source === b.dataset.src) return;
    source = b.dataset.src;
    selectedFile = null; edSelected = null;
    updateActionButtons();
    renderSourceTabs();
    if (source === 'ed') {
      if (edView === 'workspaces') renderWorkspaces();
      else navigateEd(edTrail.length - 1);
    } else {
      navigateTo(currentPath);
    }
  }));

  // ED sub-tabs
  if (source === 'ed') {
    let sub = document.getElementById('files-ed-tabs');
    if (!sub) {
      sub = document.createElement('div');
      sub.id = 'files-ed-tabs';
      sub.className = 'files-source-tabs files-ed-tabs';
      document.querySelector('.files-header')?.appendChild(sub);
    }
    sub.innerHTML = `
      <button type="button" class="files-tab ${edView === 'cloud' ? 'active' : ''}" data-edv="cloud">${uiIcon("cloud", 13)} Cloud</button>
      <button type="button" class="files-tab ${edView === 'workspaces' ? 'active' : ''}" data-edv="workspaces">${uiIcon("users", 13)} Espaces de travail</button>`;
    sub.querySelectorAll('[data-edv]').forEach((b) => b.addEventListener('click', () => {
      edView = b.dataset.edv;
      selectedFile = null; edSelected = null;
      updateActionButtons();
      renderSourceTabs();
      if (edView === 'workspaces') { renderWorkspaces(); return; }
      if (edView === 'cloud') edTrail = [{ label: "Cloud", scope: "E", idfolder: "" }];
      navigateEd(edTrail.length - 1);
    }));
  } else {
    document.getElementById('files-ed-tabs')?.remove();
  }
}

function currentEdEntry() {
  return edTrail[edTrail.length - 1] || { label: "Cloud", scope: "E", idfolder: "" };
}

// ===================== RENDER — shared =====================

function renderBreadcrumb() {
  const breadcrumb = document.getElementById('files-path');
  if (!breadcrumb) return;

  if (source === 'mega') {
    if (!currentPath) {
      breadcrumb.innerHTML = `<span class="path-segment">Racine</span>`;
      return;
    }
    const segments = currentPath.split('/');
    let html = '<span class="path-segment" data-path="">Racine</span>';
    segments.forEach((segment, index) => {
      const path = segments.slice(0, index + 1).join('/');
      html += `<span class="path-separator">›</span>`;
      html += `<span class="path-segment" data-path="${escapeText(path)}">${escapeText(segment)}</span>`;
    });
    breadcrumb.innerHTML = html;
    breadcrumb.querySelectorAll('.path-segment').forEach((segment) => {
      segment.addEventListener('click', () => navigateTo(segment.dataset.path));
    });
    return;
  }

  // ED breadcrumb from the trail. In workspace view the trail root is the
  // workspace itself, so a "Espaces de travail" prefix crumb leads back to
  // the workspace list; in cloud view trail[0] already is the "Cloud" root.
  const isWs = edView === 'ws' || edView === 'workspaces';
  const crumbs = isWs
    ? [{ label: "Espaces de travail", i: -1 }, ...(edView === "ws" ? edTrail : []).map((e, i) => ({ ...e, i }))]
    : edTrail.map((e, i) => ({ ...e, i }));
  let html = "";
  crumbs.forEach((c, pos) => {
    if (pos > 0) html += `<span class="path-separator">›</span>`;
    html += `<span class="path-segment" data-ed-i="${c.i}">${escapeText(c.label)}</span>`;
  });
  breadcrumb.innerHTML = html;
  breadcrumb.querySelectorAll('[data-ed-i]').forEach((seg) => {
    seg.addEventListener('click', () => {
      const i = Number(seg.dataset.edI);
      if (i === -1) { edView = 'workspaces'; renderWorkspaces(); return; }
      navigateEd(i);
    });
  });
}

function renderFiles() {
  const filesList = document.getElementById('files-list');
  if (!filesList) return;

  const isEd = source === 'ed';
  const folder = isEd ? currentEdEntry() : null;
  revealPanel(filesList, isEd ? `ed:${folder.scope}:${folder.idfolder}` : `mega:${currentPath}`);
  const fArr = isEd ? edFiles : files;
  const dArr = isEd ? edFolders : folders;

  if (dArr.length === 0 && fArr.length === 0) {
    filesList.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon" data-icon="https://shared-assets.lumaris.fr.eu.org/icons/folder.svg"></div>
        <p class="empty-state-text">${isEd ? 'Ce dossier est vide' : 'Ce dossier est vide'}</p>
        <p class="empty-state-subtext">${isEd && edReadOnly ? 'Lecture seule — espace de travail ÉcoleDirecte' : 'Importez des fichiers ou créez un dossier pour commencer'}</p>
      </div>`;
    loadIconsLocal(filesList);
    return;
  }

  filesList.innerHTML = '';
  dArr.forEach((folder) => filesList.appendChild(createFolderBlock(folder)));
  fArr.forEach((file) => filesList.appendChild(createFileBlock(file)));
  loadIconsLocal(filesList);
}

function createFolderBlock(folder) {
  const isEd = source === 'ed';
  const block = document.createElement('div');
  block.className = 'file-block folder';
  block.dataset.path = folder.path;

  const icon = document.createElement('div');
  icon.className = 'file-icon folder-icon';
  icon.innerHTML = getFolderIcon();

  const info = document.createElement('div');
  info.className = 'file-info';
  const name = document.createElement('h3');
  name.className = 'file-name';
  name.textContent = folder.name;
  const meta = document.createElement('div');
  meta.className = 'file-meta';
  meta.innerHTML = `<span class="file-date">${escapeText(folder.modified || 'Sans date')}</span>${folder.readonly ? '<span class="file-ext-badge">lecture seule</span>' : ''}`;
  info.appendChild(name); info.appendChild(meta);

  const actions = document.createElement('div');
  actions.className = 'file-actions';
  const canEdit = !(isEd && edReadOnly) && !(isEd && folder.readonly);
  if (canEdit) {
    const editBtn = document.createElement('button');
    editBtn.className = 'file-action-btn edit'; editBtn.type = 'button';
    editBtn.ariaLabel = 'Renommer le dossier';
    editBtn.innerHTML = `<span data-icon="https://shared-assets.lumaris.fr.eu.org/icons/edit.svg"></span>`;
    editBtn.addEventListener('click', (e) => { e.stopPropagation(); openEditModal(folder, true); });
    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'file-action-btn delete'; deleteBtn.type = 'button';
    deleteBtn.ariaLabel = 'Supprimer le dossier';
    deleteBtn.innerHTML = `<span data-icon="https://shared-assets.lumaris.fr.eu.org/icons/delete.svg"></span>`;
    deleteBtn.addEventListener('click', (e) => { e.stopPropagation(); openDeleteModal(folder, true); });
    actions.appendChild(editBtn); actions.appendChild(deleteBtn);
  }

  block.appendChild(icon); block.appendChild(info); block.appendChild(actions);
  block.addEventListener('click', () => {
    if (isEd) navigateEdInto(folder); else navigateTo(folder.path);
  });
  return block;
}

function createFileBlock(file) {
  const isEd = source === 'ed';
  const block = document.createElement('div');
  block.className = 'file-block';
  block.dataset.path = file.path;

  const icon = document.createElement('div');
  icon.className = 'file-icon file-icon';
  icon.innerHTML = getFileIcon(file.extension);

  const info = document.createElement('div');
  info.className = 'file-info';
  const name = document.createElement('h3');
  name.className = 'file-name';
  name.textContent = file.name;
  const meta = document.createElement('div');
  meta.className = 'file-meta';
  meta.innerHTML = `
    <span class="file-extension">${escapeText(file.extension ? file.extension.toUpperCase() : 'FILE')}</span>
    <span class="file-size">${formatFileSize(file.size)}</span>
    <span class="file-date">${escapeText(file.modified || 'Sans date')}</span>
    ${isEd ? '<span class="file-source-badge">ED</span>' : ''}
    ${file.readonly ? '<span class="file-ext-badge">lecture seule</span>' : ''}`;
  info.appendChild(name); info.appendChild(meta);

  const actions = document.createElement('div');
  actions.className = 'file-actions';
  const canEdit = !(isEd && edReadOnly) && !(isEd && file.readonly);
  if (canEdit) {
    const editBtn = document.createElement('button');
    editBtn.className = 'file-action-btn edit'; editBtn.type = 'button';
    editBtn.ariaLabel = 'Renommer le fichier';
    editBtn.innerHTML = `<span data-icon="https://shared-assets.lumaris.fr.eu.org/icons/edit.svg"></span>`;
    editBtn.addEventListener('click', (e) => { e.stopPropagation(); openEditModal(file, false); });
    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'file-action-btn delete'; deleteBtn.type = 'button';
    deleteBtn.ariaLabel = 'Supprimer le fichier';
    deleteBtn.innerHTML = `<span data-icon="https://shared-assets.lumaris.fr.eu.org/icons/delete.svg"></span>`;
    deleteBtn.addEventListener('click', (e) => { e.stopPropagation(); openDeleteModal(file, false); });
    actions.appendChild(editBtn); actions.appendChild(deleteBtn);
  }

  block.appendChild(icon); block.appendChild(info); block.appendChild(actions);
  block.addEventListener('click', () => selectItem(file, block));
  return block;
}

// ===================== NAVIGATION =====================

async function navigateTo(path) {
  const visit = ++navigation;
  currentPath = path;
  selectedFile = null;
  updateActionButtons();
  const cached = getCachedData(path);
  if (cached) {
    folders = cached.folders || [];
    files = cached.files || [];
    renderBreadcrumb(); renderFiles();
  }
  try {
    const data = await downloadFiles(path, false);
    if (visit !== navigation || path !== currentPath || source === "ed") return;
    folders = data.folders || [];
    files = data.files || [];
    renderBreadcrumb(); renderFiles();
    setCachedData(path, data);
  } catch (error) {
    if (visit !== navigation) return;
    logWarn("files.navigate.failed", { error: errMsg(error) });
    lumarisAlert(`Échec du chargement du dossier : ${error.message}`);
  }
}

function selectItem(item, block) {
  const isEd = source === 'ed';
  const prev = isEd ? edSelected : selectedFile;
  if (prev && prev.path === item.path) {
    if (isEd) edSelected = null; else selectedFile = null;
    block.classList.remove('selected'); block.style.borderColor = '';
    updateActionButtons();
    return;
  }
  document.querySelectorAll('.file-block.selected').forEach((b) => {
    b.classList.remove('selected'); b.style.borderColor = '';
  });
  if (isEd) edSelected = item; else selectedFile = item;
  block.classList.add('selected');
  block.style.borderColor = 'var(--accent)';
  updateActionButtons();
}

function updateActionButtons() {
  const uploadBtn = document.getElementById('upload-btn');
  const downloadBtn = document.getElementById('download-btn');
  const folderBtn = document.getElementById('folder-btn');
  const hasSelection = source === 'ed' ? !!edSelected : !!selectedFile;
  const edWritable = source === 'ed' && edView === 'cloud' && !edReadOnly;
  if (uploadBtn) uploadBtn.style.display = hasSelection || (source === 'ed' && !edWritable) ? 'none' : 'grid';
  if (downloadBtn) downloadBtn.style.display = hasSelection ? 'grid' : 'none';
  if (folderBtn) folderBtn.style.display = hasSelection || (source === 'ed' && !edWritable) ? 'none' : 'grid';
}

async function openSelected() {
  if (source === 'ed') {
    const item = edSelected;
    if (!item) return;
    try {
      if (item.link) { window.open(item.link, '_blank', 'noopener'); return; }
      await downloadDocument(item);
    } catch (e) {
      lumarisAlert(e.message || 'Échec du téléchargement');
    }
    return;
  }
  const file = selectedFile;
  if (!file) return;
  try {
    await downloadDocument(file, true);
  } catch (e) {
    lumarisAlert(e.message || 'Échec de l\'ouverture du fichier');
  }
}

// ---------- ED navigation ----------

async function renderWorkspaces() {
  const visit = ++navigation;
  edSelected = null; edReadOnly = true; edFolders = []; edFiles = [];
  updateActionButtons();
  const filesList = document.getElementById('files-list');
  revealPanel(filesList, 'ed:workspaces');
  renderBreadcrumb();
  filesList.innerHTML = `<p class="ct-note" style="padding:20px">Chargement des espaces de travail…</p>`;
  try {
    const spaces = await edWorkspacesList();
    if (visit !== navigation) return;
    edWorkspaces = spaces;
  } catch (e) {
    if (visit !== navigation) return;
    filesList.textContent = e.message || "Chargement impossible.";
    return;
  }
  if (!edWorkspaces.length) {
    filesList.innerHTML = `<div class="empty-state"><p class="empty-state-text">Aucun espace de travail</p><p class="empty-state-subtext">Ton emploi du temps et tes classes apparaîtront ici.</p></div>`;
    return;
  }
  filesList.innerHTML = '';
  edWorkspaces.forEach((w) => {
    const block = document.createElement('div');
    block.className = 'file-block folder';
    block.innerHTML = `
      <div class="file-icon folder-icon">${getFolderIcon()}</div>
      <div class="file-info">
        <h3 class="file-name">${escapeText(w.titre || 'Espace de travail')}</h3>
        <div class="file-meta">
          <span class="file-date">${w.creePar ? `par ${escapeText(w.creePar)}` : ''}${w.nbMembres != null ? ` · ${escapeText(w.nbMembres)} membre(s)` : ''}</span>
          ${w.cloud ? '' : '<span class="file-ext-badge">sans cloud</span>'}
          ${w.estMembre ? '' : '<span class="file-ext-badge">accès requis</span>'}
        </div>
      </div>`;
    block.addEventListener('click', () => {
      if (!w.cloud) { lumarisAlert('Cet espace de travail n\'a pas de cloud de fichiers.'); return; }
      edWsId = w.id; edWsTitle = w.titre || 'Espace de travail';
      edView = 'ws';
      edTrail = [{ label: edWsTitle, scope: `W:${w.id}`, idfolder: '' }];
      renderSourceTabs();
      navigateEd(0);
    });
    filesList.appendChild(block);
  });
  loadIconsLocal(filesList);
}

async function navigateEd(index) {
  const entry = edTrail[Math.max(0, Math.min(index, edTrail.length - 1))];
  edTrail = edTrail.slice(0, Math.max(0, Math.min(index, edTrail.length - 1)) + 1);
  await loadEdDir(entry);
}

function navigateEdInto(folder) {
  const cur = currentEdEntry();
  edTrail.push({ label: folder.name, scope: cur.scope, idfolder: folder.id });
  navigateEd(edTrail.length - 1);
}

async function loadEdDir(entry) {
  const visit = ++navigation;
  edSelected = null; edReadOnly = true; edFolders = []; edFiles = [];
  updateActionButtons();
  const filesList = document.getElementById('files-list');
  renderBreadcrumb();
  filesList.innerHTML = `<p class="ct-note" style="padding:20px">Chargement…</p>`;
  try {
    const data = await edList(entry.scope, entry.idfolder);
    if (visit !== navigation) return;
    edFolders = data.folders;
    edFiles = data.files;
    edReadOnly = entry.scope !== "E" || data.readonly;
    renderFiles();
    updateActionButtons();
  } catch (e) {
    if (visit !== navigation) return;
    filesList.textContent = e.message || "Chargement impossible.";
    edFolders = []; edFiles = [];
  }
}

// ===================== MODALS =====================

const uploadModal = document.getElementById('upload-modal');
const folderModal = document.getElementById('folder-modal');
const deleteModal = document.getElementById('delete-modal');
const editModal = document.getElementById('edit-modal');
const uploadForm = document.getElementById('upload-form');
const folderForm = document.getElementById('folder-form');
const editForm = document.getElementById('edit-form');
const fileInput = document.getElementById('file-input');
const folderNameInput = document.getElementById('folder-name');
const editNameInput = document.getElementById('edit-name');

const uploadNotice = document.getElementById('upload-notice');
const UPLOAD_NOTICES = {
  mega: "Ces fichiers sont envoyés sur MEGA, un service cloud tiers — pas sur les serveurs de Lumaris. N'y déposez pas de données sensibles : pièces d'identité, mots de passe, documents médicaux ou tout contenu privé.",
  ed: "Ces fichiers sont envoyés sur le Cloud Élève d'ÉcoleDirecte, hébergé par l'Éducation nationale — pas par Lumaris. N'y déposez pas de données sensibles : pièces d'identité, mots de passe, documents médicaux ou tout contenu privé.",
};

function openUploadModal() {
  fileInput.value = '';
  if (uploadNotice) {
    uploadNotice.textContent = UPLOAD_NOTICES[source] || UPLOAD_NOTICES.mega;
    uploadNotice.hidden = false;
  }
  uploadModal.setAttribute('aria-hidden', 'false');
  fileInput.focus();
}
function closeUploadModal() { uploadModal.setAttribute('aria-hidden', 'true'); uploadForm.reset(); }
function openFolderModal() { folderNameInput.value = ''; folderModal.setAttribute('aria-hidden', 'false'); folderNameInput.focus(); }
function closeFolderModal() { folderModal.setAttribute('aria-hidden', 'true'); folderForm.reset(); }

let editingItem = null;
function openEditModal(item, isFolder) {
  editingItem = { ...item, isFolder };
  editNameInput.value = item.name;
  editModal.setAttribute('aria-hidden', 'false');
  editNameInput.focus();
}
function closeEditModal() { editModal.setAttribute('aria-hidden', 'true'); editForm.reset(); editingItem = null; }

function openDeleteModal(item, isFolder) {
  deletingItem = { ...item, isFolder };
  deleteModal.setAttribute('aria-hidden', 'false');
}
function closeDeleteModal() { deleteModal.setAttribute('aria-hidden', 'true'); deletingItem = null; }

// ===================== EVENTS =====================

document.getElementById('upload-btn').addEventListener('click', openUploadModal);
document.getElementById('folder-btn').addEventListener('click', openFolderModal);
document.getElementById('download-btn').addEventListener('click', openSelected);
document.getElementById('cancel-upload-btn').addEventListener('click', closeUploadModal);
document.getElementById('cancel-delete-btn').addEventListener('click', closeDeleteModal);
document.getElementById('cancel-edit-btn').addEventListener('click', closeEditModal);
document.getElementById('cancel-folder-btn').addEventListener('click', closeFolderModal);

editForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!editingItem) return;
  const newName = editNameInput.value.trim();
  if (!newName) { lumarisAlert('Veuillez saisir un nouveau nom'); return; }
  const submitBtn = editForm.querySelector('button[type="submit"]');
  submitBtn.disabled = true;
  try {
    if (source === 'ed') await edRename(editingItem, newName);
    else await renameItem(editingItem.path, newName);
    closeEditModal();
    if (source === 'ed') await loadEdDir(currentEdEntry()); else await navigateTo(currentPath);
  } catch (error) {
    lumarisAlert(`Échec du renommage : ${error.message}`);
  } finally {
    submitBtn.disabled = false;
  }
});

folderForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = folderNameInput.value.trim();
  if (!name) { lumarisAlert('Veuillez saisir un nom de dossier'); return; }
  const submitBtn = folderForm.querySelector('button[type="submit"]');
  submitBtn.disabled = true;
  try {
    if (source === 'ed') {
      const cur = currentEdEntry();
      await edMkdir(cur.idfolder || "", name);
      closeFolderModal();
      await loadEdDir(cur);
    } else {
      const relativePath = currentPath ? `${currentPath}/${name}` : name;
      await createFolder(relativePath);
      closeFolderModal();
      await navigateTo(currentPath);
    }
  } catch (error) {
    lumarisAlert(`Échec de la création du dossier : ${error.message}`);
  } finally {
    submitBtn.disabled = false;
  }
});

document.getElementById('confirm-delete-btn').addEventListener('click', async () => {
  if (!deletingItem) return;
  const btn = document.getElementById('confirm-delete-btn');
  btn.disabled = true;
  try {
    if (source === 'ed') await edDelete([deletingItem]);
    else await deleteFile(deletingItem.path);
    await (source === 'ed' ? loadEdDir(currentEdEntry()) : navigateTo(currentPath));
    closeDeleteModal();
  } catch (error) {
    lumarisAlert(`Échec de la suppression : ${error.message}`);
  } finally {
    btn.disabled = false;
  }
});

uploadForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const file = fileInput.files[0];
  if (!file) { lumarisAlert('Veuillez sélectionner un fichier'); return; }
  const submitBtn = uploadForm.querySelector('button[type="submit"]');
  submitBtn.disabled = true;
  try {
    if (source === 'ed') {
      const cur = currentEdEntry();
      await edUpload(file, cur.idfolder || "");
      closeUploadModal();
      await loadEdDir(cur);
    } else {
      const relativePath = currentPath ? `${currentPath}/${file.name}` : file.name;
      const optimisticFile = {
        name: file.name, path: relativePath, size: file.size,
        modified: new Date().toISOString(), extension: file.name.split('.').pop().toLowerCase(), uploading: true
      };
      files.push(optimisticFile);
      renderFiles();
      closeUploadModal();
      await uploadFile(relativePath, file);
      await navigateTo(currentPath);
    }
  } catch (error) {
    logError("files.upload.failed", { error: errMsg(error) });
    lumarisAlert(`Échec de l'envoi : ${error.message}`);
    if (source !== 'ed') { files = files.filter((f) => !f.uploading); renderFiles(); openUploadModal(); }
  } finally {
    submitBtn.disabled = false;
    fileInput.value = '';
  }
});

uploadModal.querySelector('.modal-backdrop').addEventListener('click', closeUploadModal);
deleteModal.querySelector('.modal-backdrop').addEventListener('click', closeDeleteModal);
editModal?.querySelector('.modal-backdrop')?.addEventListener('click', closeEditModal);
folderModal.querySelector('.modal-backdrop').addEventListener('click', closeFolderModal);

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeUploadModal(); closeDeleteModal(); closeEditModal(); closeFolderModal();
  }
});

// ===================== INIT =====================

async function init() {
  const visit = ++navigation;
  try {
    renderSourceTabs();
    const data = await downloadFiles("", true);
    if (visit !== navigation || currentPath || source === "ed") return;
    folders = data.folders || [];
    files = data.files || [];
    renderBreadcrumb();
    renderFiles();
    updateActionButtons();

  } catch (error) {
    if (visit !== navigation) return;
    logError("files.init.failed", { error: errMsg(error) });
    const filesList = document.getElementById('files-list');
    if (filesList) {
      filesList.textContent = "Chargement impossible. " + error.message;
    }
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
