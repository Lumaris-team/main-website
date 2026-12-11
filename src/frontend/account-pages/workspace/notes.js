import { authedFetch } from "/lib/auth.js";
import { apiEd } from "./timetable.js";
import { icon as uiIcon } from "/lib/ui-icons.js";

// ================= Notes (ÉcoleDirecte + saisie manuelle) =================
// All grades live in two places: the live ED feed (/api/ed/grades, filtered
// periode → matiere → notes[]) and manual entries in school_data.ed_marks
// (/api/ed/marks, local D1 — never sent back to ÉcoleDirecte). Averages are
// computed here, client-side, from every available field.

const PERIOD_ORDER = ["trimestre1", "trimestre2", "trimestre3", "examen_blanc", "annee"];
const PERIOD_LABELS = {
  trimestre1: "Trimestre 1",
  trimestre2: "Trimestre 2",
  trimestre3: "Trimestre 3",
  examen_blanc: "Examen blanc",
  annee: "Année",
};
const PERIOD_OPTIONS = PERIOD_ORDER.map((p) => `<option value="${p}">${PERIOD_LABELS[p]}</option>`).join("");

let cache = null; // { grades, marks, ts }
let loading = false;
let knownSubjects = []; // subject names for the matiere datalist

const CACHE_TTL = 30_000;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- Data ----------
async function apiMarks(payload = {}) {
  const res = await authedFetch("/api/ed/marks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  const resp = data?.resp ?? data;
  if (resp?.error) throw new Error(resp.error);
  return resp;
}

async function listMarks() {
  const res = await authedFetch("/api/ed/marks");
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return (data?.resp ?? data)?.marks || [];
}

// Cold-session fallback: rebuild the {periode: {matiere: [notes]}} grades
// shape from the ed_marks mirror (source='ed') kept in school_data, so the
// notes view still renders the last synced grades instead of nothing.
function gradesFromSnapshot(cached) {
  const marks = Array.isArray(cached?.marks) ? cached.marks : [];
  if (!marks.length) return null;
  const out = {};
  for (const p of PERIOD_ORDER) out[p] = {};
  for (const m of marks) {
    const p = PERIOD_ORDER.includes(m.periode) ? m.periode : "annee";
    const matiere = String(m.matiere || "Sans matière").trim() || "Sans matière";
    (out[p][matiere] ||= []).push({
      titre: m.titre,
      note: m.note,
      noteSur: m.note_sur,
      coefficient: m.coefficient,
      moyenne: m.classe_moyenne,
      min: m.classe_min,
      max: m.classe_max,
      date: m.date,
      dateSaisie: m.date_saisie,
      commentaire: m.commentaire,
    });
  }
  return out;
}

async function fetchAll(force = false) {
  if (!force && cache && Date.now() - cache.ts < CACHE_TTL) return cache;
  const [grades, marks] = await Promise.all([
    apiEd("grades", { headers: { filter: "true" } })
      .then((r) => {
        if (!r?.ed_session_cold) return r;
        const g = gradesFromSnapshot(r.cached);
        return g
          ? { ...g, __stale: r.cached?.snapshot_at || true }
          : { __error: "Session ÉcoleDirecte expirée — aucune note synchronisée en base." };
      })
      .catch((e) => ({ __error: e.message })),
    listMarks().catch((e) => ({ __error: e.message })),
  ]);
  cache = { grades, marks, ts: Date.now() };
  return cache;
}

function truthy(v) {
  return v === true || v === 1 || ["1", "true", "oui"].includes(String(v ?? "").trim().toLowerCase());
}

// Signatures of ED grades flagged is_new by the cron sync (ed_marks
// source='ed') — same identity as the worker's makeNoteId, used to badge
// fresh grades in the live feed.
let edNewSigs = new Set();

function norm(v) {
  return String(v ?? "").trim();
}

function makeNoteId(periode, matiere, note) {
  return [
    norm(periode), norm(matiere), norm(note?.dateSaisie), norm(note?.date),
    norm(note?.titre), norm(note?.note), norm(note?.noteSur),
    norm(note?.coefficient), norm(note?.min), norm(note?.max),
    norm(note?.significatif), norm(note?.moyenne),
  ].join("||");
}

function num(v) {
  const n = parseFloat(String(v ?? "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

// Normalize an ED note or an ed_marks row into one shape.
function normalizeNote(raw, { manual = false } = {}) {
  const n = manual ? {
    note: raw.note,
    noteSur: raw.note_sur,
    coefficient: raw.coefficient,
    significatif: raw.non_significatif, // same slot as ED's nonSignificatif
    max: raw.classe_max,
    min: raw.classe_min,
    moyenne: raw.classe_moyenne,
    titre: raw.titre,
    date: raw.date,
    dateSaisie: raw.date_saisie,
    commentaire: raw.commentaire,
    mark_id: raw.mark_id,
  } : raw;
  return {
    ...n,
    manual,
    nonSig: truthy(n.significatif),
    valeur: num(n.note),
    sur: num(n.noteSur) ?? 20,
    coef: num(n.coefficient) ?? 1,
  };
}

// Merge ED grades + manual marks into { periode: { matiere: [notes] } }.
// ed_marks rows with source='ed' are the cron's mirror of the live feed —
// they only feed the "new grade" badges, never the note lists.
function buildIndex(data) {
  const out = {};
  for (const p of PERIOD_ORDER) out[p] = {};
  edNewSigs = new Set();
  const marks = Array.isArray(data?.marks) ? data.marks : [];
  const manualMarks = [];
  for (const m of marks) {
    if (m.source === "ed") {
      if (truthy(m.is_new) && m.signature) edNewSigs.add(String(m.signature));
    } else {
      manualMarks.push(m);
    }
  }
  const grades = data?.grades;
  if (grades && !grades.__error && typeof grades === "object") {
    for (const p of PERIOD_ORDER) {
      const matieres = grades[p];
      if (!matieres || typeof matieres !== "object") continue;
      for (const [matiere, notes] of Object.entries(matieres)) {
        if (!Array.isArray(notes)) continue;
        for (const raw of notes) {
          const n = normalizeNote(raw);
          n.isNew = edNewSigs.has(makeNoteId(p, matiere, raw));
          (out[p][matiere] ||= []).push(n);
        }
      }
    }
  }
  for (const m of manualMarks) {
    const p = PERIOD_ORDER.includes(m.periode) ? m.periode : "annee";
    const matiere = String(m.matiere || "Sans matière").trim() || "Sans matière";
    (out[p][matiere] ||= []).push(normalizeNote(m, { manual: true }));
  }
  return out;
}

// Local average: per subject Σ(note/20-scaled × coef) / Σcoef, then the
// general average is the mean of subject averages (each subject counts once).
// Non-significant notes are displayed but excluded from the math.
function computeAverages(index) {
  const result = {};
  for (const p of PERIOD_ORDER) {
    const matieres = index[p] || {};
    const perSubject = {};
    let generalSum = 0;
    let generalCount = 0;
    for (const [matiere, notes] of Object.entries(matieres)) {
      let sum = 0;
      let coefSum = 0;
      let counted = 0;
      for (const n of notes) {
        if (n.nonSig || n.valeur === null || n.sur <= 0) continue;
        sum += (n.valeur / n.sur) * 20 * n.coef;
        coefSum += n.coef;
        counted++;
      }
      const avg = coefSum > 0 ? sum / coefSum : null;
      perSubject[matiere] = { avg, counted, total: notes.length };
      if (avg !== null) { generalSum += avg; generalCount++; }
    }
    result[p] = {
      matieres: perSubject,
      moyenne: generalCount > 0 ? generalSum / generalCount : null,
      subjects: generalCount,
      notes: Object.values(matieres).reduce((a, ns) => a + ns.length, 0),
    };
  }
  return result;
}

function allSubjectNames(index) {
  const names = new Set(knownSubjects.map((s) => String(s).trim()).filter(Boolean));
  for (const p of PERIOD_ORDER) for (const m of Object.keys(index[p] || {})) names.add(m);
  return [...names].sort((a, b) => a.localeCompare(b, "fr"));
}

// ---------- Tooltip ----------
let tipEl = null;
function ensureTip() {
  if (tipEl) return tipEl;
  tipEl = document.createElement("div");
  tipEl.className = "ws-note-tip";
  tipEl.hidden = true;
  document.body.appendChild(tipEl);
  return tipEl;
}

function showTip(e, html) {
  const tip = ensureTip();
  tip.innerHTML = html;
  tip.hidden = false;
  moveTip(e);
}
function moveTip(e) {
  if (!tipEl || tipEl.hidden) return;
  const pad = 14;
  const r = tipEl.getBoundingClientRect();
  let x = e.clientX + pad;
  let y = e.clientY + pad;
  if (x + r.width > window.innerWidth - 8) x = e.clientX - r.width - pad;
  if (y + r.height > window.innerHeight - 8) y = e.clientY - r.height - pad;
  tipEl.style.left = `${Math.max(8, x)}px`;
  tipEl.style.top = `${Math.max(8, y)}px`;
}
function hideTip() {
  if (tipEl) tipEl.hidden = true;
}

function noteTipHTML(n, matiere) {
  const rows = [
    ["Matière", matiere],
    ["Devoir", n.titre || "—"],
    ["Note", `${n.note ?? "?"}${n.noteSur ? ` / ${n.noteSur}` : ""} (≈ ${n.valeur !== null && n.sur > 0 ? ((n.valeur / n.sur) * 20).toFixed(1).replace(".", ",") : "?"}/20)`],
    ["Coefficient", n.coefficient ?? "1"],
    ["Significativité", n.nonSig ? "Non significative" : "Significative"],
    ["Moyenne de la classe", n.moyenne ?? "—"],
    ["Min / Max classe", `${n.min ?? "—"} / ${n.max ?? "—"}`],
    ["Date", n.date ? fmtDate(n.date) : "—"],
    ["Saisie", n.dateSaisie ? fmtDate(n.dateSaisie) : "—"],
    ...(n.commentaire ? [["Commentaire", n.commentaire]] : []),
    ["Source", n.manual ? "Saisie manuelle" : "ÉcoleDirecte"],
  ];
  return `<div class="ws-note-tip-title">${esc(n.titre || "Note")}</div>` +
    rows.map(([k, v]) => `<div class="ws-note-tip-row"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join("");
}

function fmtDate(d) {
  const s = String(d ?? "");
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const t = Date.parse(s);
  if (!Number.isNaN(t)) return new Date(t).toLocaleDateString("fr-FR");
  return s || "—";
}

function fmtAvg(v) {
  return v === null || v === undefined ? "—" : v.toFixed(2).replace(".", ",");
}

// ---------- Rendering ----------
// Flat list of rendered notes — tooltip lookup by data-note-idx.
let noteRefs = [];

function noteRowHTML(n, matiere) {
  const idx = noteRefs.push({ note: n, matiere }) - 1;
  const sur = n.noteSur ? `/${esc(n.noteSur)}` : "";
  const note20 = n.valeur !== null && n.sur > 0 ? ((n.valeur / n.sur) * 20) : null;
  return `
    <div class="ws-note ${n.nonSig ? "is-nonsig" : ""} ${n.manual ? "is-manual" : ""}" data-tip data-note-idx="${idx}">
      <div class="ws-note-score">
        <b>${esc(n.note ?? "?")}</b><span>${sur}</span>
        ${note20 !== null ? `<em>≈${note20.toFixed(1).replace(".", ",")}/20</em>` : ""}
      </div>
      <div class="ws-note-main">
        <div class="ws-note-title">${esc(n.titre || "Sans titre")}${n.isNew ? ' <span class="ws-note-new-tag">nouveau</span>' : ""}${n.manual ? ' <span class="ws-note-manual-tag">manuelle</span>' : ""}${n.nonSig ? ' <span class="ws-note-nonsig-tag">non significative</span>' : ""}</div>
        <div class="ws-note-meta">
          ${n.date ? `<span>${esc(fmtDate(n.date))}</span>` : ""}
          <span>coef ${esc(n.coefficient ?? "1")}</span>
          ${n.moyenne != null && n.moyenne !== "" ? `<span>classe ${esc(n.moyenne)}</span>` : ""}
        </div>
      </div>
      ${n.manual ? `<div class="ws-note-actions">
        <button class="ws-icon-btn" type="button" data-note-edit="${n.mark_id}" title="Modifier">${uiIcon("edit", 13)}</button>
        <button class="ws-icon-btn" type="button" data-note-del="${n.mark_id}" title="Supprimer">${uiIcon("trash", 13)}</button>
      </div>` : ""}
    </div>`;
}

function matiereCardHTML(matiere, info, notes) {
  const sorted = [...notes].sort((a, b) => String(b.date || b.dateSaisie || "").localeCompare(String(a.date || a.dateSaisie || "")));
  return `
    <section class="ws-note-subject">
      <header class="ws-note-subject-head">
        <span class="ws-note-subject-name">${esc(matiere)}</span>
        <span class="ws-note-avg ${info.avg === null ? "is-none" : ""}">${fmtAvg(info.avg)}<small>/20</small></span>
        <span class="ws-note-count">${info.counted}/${info.total} notée${info.total > 1 ? "s" : ""}</span>
      </header>
      <div class="ws-note-list">${sorted.map((n) => noteRowHTML(n, matiere)).join("")}</div>
    </section>`;
}

// Warm the grades+marks cache at workspace boot — the Notes view then
// renders instantly. Best-effort: failures are swallowed.
export async function prefetchNotes() {
  try { await fetchAll(); } catch { /* best-effort */ }
}

export function notesStats() {
  if (!cache) return null;
  const averages = computeAverages(buildIndex(cache));
  const totalNotes = PERIOD_ORDER.reduce((s, p) => s + averages[p].notes, 0);
  const manual = (Array.isArray(cache.marks) ? cache.marks : []).length;
  const avecNotes = PERIOD_ORDER.map((p) => averages[p]).filter((a) => a.moyenne !== null);
  const general = avecNotes.length
    ? avecNotes.reduce((s, a) => s + a.moyenne, 0) / avecNotes.length
    : null;
  return [
    [totalNotes, "notes"],
    [fmtAvg(general), "moyenne générale"],
    [manual, "saisies main"],
  ];
}

export async function renderNotes(query = "") {
  const view = document.getElementById("notesView");
  if (!view) return;
  view.hidden = false;

  if (loading) return;
  loading = true;
  try {
    if (!cache) view.innerHTML = `<div class="ws-tt-loading">Chargement des notes…</div>`;
    const data = await fetchAll();
    noteRefs = [];
    const index = buildIndex(data);
    const averages = computeAverages(index);
    const q = String(query || "").trim().toLowerCase();

    // Period summary cards
    const cards = PERIOD_ORDER.map((p) => {
      const a = averages[p];
      if (!a.notes) return "";
      return `
        <button class="ws-note-period ${a.moyenne === null ? "is-none" : ""}" type="button" data-goto="${p}">
          <span class="ws-note-period-label">${PERIOD_LABELS[p]}</span>
          <b class="ws-note-period-avg">${fmtAvg(a.moyenne)}</b>
          <span class="ws-note-period-meta">${a.notes} note${a.notes > 1 ? "s" : ""} · ${a.subjects} matiè${a.subjects > 1 ? "s" : "re"}</span>
        </button>`;
    }).join("");

    // Subject sections per period
    const sections = PERIOD_ORDER.map((p) => {
      const matieres = Object.entries(index[p] || {})
        .filter(([name]) => !q || name.toLowerCase().includes(q) ||
          index[p][name].some((n) => String(n.titre || "").toLowerCase().includes(q)))
        .sort((a, b) => a[0].localeCompare(b[0], "fr"));
      if (!matieres.length) return "";
      return `
        <section class="ws-note-period-section" id="notes-${p}">
          <h3 class="ws-note-period-title">${PERIOD_LABELS[p]} <span>${averages[p].notes} notes</span></h3>
          <div class="ws-note-subjects">${matieres.map(([m, ns]) => matiereCardHTML(m, averages[p].matieres[m], ns)).join("")}</div>
        </section>`;
    }).join("");

    const edError = data?.grades?.__error;
    const marksError = Array.isArray(data?.marks) ? null : data?.marks?.__error;
    const staleAt = data?.grades?.__stale;
    const warnings = [
      edError ? `<div class="ws-note-warn">ÉcoleDirecte indisponible : ${esc(edError)}</div>` : "",
      staleAt ? `<div class="ws-note-warn">ÉcoleDirecte hors ligne — notes synchronisées du ${esc(staleAt === true ? "dernier import" : fmtDate(staleAt))}. <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-ed-reconnect>Reconnecter ÉcoleDirecte</button> <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-ed-refresh>Actualiser</button></div>` : "",
      marksError ? `<div class="ws-note-warn">Notes manuelles indisponibles : ${esc(marksError)}</div>` : "",
    ].join("");

    view.innerHTML = `
      <div class="ws-notes">
        <div class="ws-notes-head">
          <div class="ws-note-periods">${cards || `<span class="ws-note-empty-hint">Aucune note pour l'instant</span>`}</div>
          <div class="ws-notes-actions">
            <button class="ws-btn ws-btn-ghost" type="button" data-ed-refresh title="Actualiser les données ÉcoleDirecte (identifiant + mot de passe)">⟳ Actualiser</button>
            <button class="ws-btn ws-btn-primary" type="button" id="noteAdd">+ Ajouter une note</button>
          </div>
        </div>
        ${warnings}
        ${sections || `<div class="ws-empty"><div class="ws-empty-icon">${uiIcon("sparkles", 30)}</div><p class="ws-empty-title">Aucune note</p><p class="ws-empty-sub">Les notes ÉcoleDirecte apparaîtront ici, ou ajoutez-en une manuellement.</p></div>`}
      </div>`;

    bindNotesView(view, data);
    refreshStatsBar();
  } catch (e) {
    view.innerHTML = `<div class="ws-empty"><div class="ws-empty-icon">${uiIcon("sparkles", 30)}</div><p class="ws-empty-title">Notes indisponibles</p><p class="ws-empty-sub">${esc(e.message || "Erreur de chargissement")}</p><button class="ws-btn ws-btn-ghost" type="button" id="notesRetry">Réessayer</button></div>`;
    view.querySelector("#notesRetry")?.addEventListener("click", () => { cache = null; renderNotes(query); });
  } finally {
    loading = false;
  }
}

// renderStats() in script.js runs before the notes cache is populated, so the
// stats bar is refreshed here once data arrives.
function refreshStatsBar() {
  const bar = document.getElementById("statsBar");
  const stats = notesStats();
  if (bar && stats) {
    bar.innerHTML = stats.map(([n, l]) => `<span class="ws-stat"><b>${n}</b>${l}</span>`).join("");
  }
}

function bindNotesView(view, data) {
  // Tooltip follow
  view.querySelectorAll(".ws-note[data-tip]").forEach((el) => {
    el.addEventListener("mouseenter", (e) => {
      const ref = noteRefs[Number(el.dataset.noteIdx)];
      if (ref) showTip(e, noteTipHTML(ref.note, ref.matiere));
    });
    el.addEventListener("mousemove", moveTip);
    el.addEventListener("mouseleave", hideTip);
  });

  // Period card → scroll to section
  view.querySelectorAll("[data-goto]").forEach((b) => {
    b.addEventListener("click", () => {
      document.getElementById(`notes-${b.dataset.goto}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });

  view.querySelector("#noteAdd")?.addEventListener("click", () => openMarkModal(null, data));
  view.querySelector("[data-ed-reconnect]")?.addEventListener("click", async () => {
    const { openEdConnectModal } = await import("./ed-connect.js");
    openEdConnectModal({
      onDone: () => { cache = null; renderNotes().catch(() => {}); },
    });
  });
  view.querySelectorAll("[data-ed-refresh]").forEach((b) => {
    b.addEventListener("click", async () => {
      const { openEdRefreshModal } = await import("./ed-connect.js");
      openEdRefreshModal({
        onDone: () => { cache = null; renderNotes().catch(() => {}); },
      });
    });
  });
  view.querySelectorAll("[data-note-edit]").forEach((b) => {
    b.addEventListener("click", () => {
      const mark = (Array.isArray(data?.marks) ? data.marks : []).find((m) => String(m.mark_id) === b.dataset.noteEdit);
      if (mark) openMarkModal(mark, data);
    });
  });
  view.querySelectorAll("[data-note-del]").forEach((b) => {
    b.addEventListener("click", async () => {
      try {
        await apiMarks({ action: "delete", mark_id: Number(b.dataset.noteDel) });
        cache = null;
        await renderNotes();
      } catch (e) { /* surfaced via toast by caller pattern */ console.error(e); }
    });
  });
}

// ---------- Mark modal ----------
function markModalRoot() {
  let root = document.getElementById("notesModalRoot");
  if (!root) {
    root = document.createElement("div");
    root.id = "notesModalRoot";
    root.className = "ws-modal-root";
    document.body.appendChild(root);
  }
  return root;
}

function openMarkModal(mark, data) {
  const root = markModalRoot();
  const editing = !!mark;
  const index = buildIndex(data || cache || { grades: null, marks: [] });
  const matieres = allSubjectNames(index);
  const m = mark || {};

  root.hidden = false;
  root.innerHTML = `
    <div class="ws-modal-backdrop">
      <div class="ws-modal ws-modal-form" role="dialog" aria-modal="true">
        <div class="ws-modal-head">
          <h2>${editing ? "Modifier la note" : "Nouvelle note"}</h2>
          <button class="ws-icon-btn" type="button" data-close>${uiIcon("x", 13)}</button>
        </div>
        <div class="ws-modal-body">
          <div class="ws-dgrid">
            <label class="ws-field"><span class="ws-field-label">Période</span>
              <select id="nm_periode">${PERIOD_OPTIONS}</select></label>
            <label class="ws-field"><span class="ws-field-label">Matière</span>
              <input type="text" id="nm_matiere" list="nm_matiere_list" value="${esc(m.matiere || "")}" placeholder="Ex : Mathématiques" required>
              <datalist id="nm_matiere_list">${matieres.map((s) => `<option value="${esc(s)}">`).join("")}</datalist></label>
            <label class="ws-field"><span class="ws-field-label">Devoir / évaluation</span>
              <input type="text" id="nm_titre" value="${esc(m.titre || "")}" placeholder="Ex : Contrôle chapitre 3"></label>
            <label class="ws-field"><span class="ws-field-label">Date</span>
              <input type="date" id="nm_date" value="${esc(m.date || "")}"></label>
            <label class="ws-field"><span class="ws-field-label">Note</span>
              <input type="text" id="nm_note" value="${esc(m.note ?? "")}" placeholder="Ex : 14" required></label>
            <label class="ws-field"><span class="ws-field-label">Sur combien</span>
              <input type="text" id="nm_note_sur" value="${esc(m.note_sur ?? "20")}" placeholder="20"></label>
            <label class="ws-field"><span class="ws-field-label">Coefficient</span>
              <input type="text" id="nm_coef" value="${esc(m.coefficient ?? "1")}" placeholder="1"></label>
            <label class="ws-field"><span class="ws-field-label">Moyenne de la classe</span>
              <input type="text" id="nm_classe_moyenne" value="${esc(m.classe_moyenne || "")}" placeholder="Optionnel"></label>
            <label class="ws-field"><span class="ws-field-label">Min classe</span>
              <input type="text" id="nm_classe_min" value="${esc(m.classe_min || "")}" placeholder="Optionnel"></label>
            <label class="ws-field"><span class="ws-field-label">Max classe</span>
              <input type="text" id="nm_classe_max" value="${esc(m.classe_max || "")}" placeholder="Optionnel"></label>
            <label class="ws-field ws-field-wide"><span class="ws-field-label">Commentaire</span>
              <input type="text" id="nm_commentaire" value="${esc(m.commentaire || "")}" placeholder="Optionnel"></label>
            <label class="ws-field ws-field-check"><input type="checkbox" id="nm_nonsig" ${truthy(m.non_significatif) ? "checked" : ""}> <span>Note non significative (exclue des moyennes)</span></label>
          </div>
        </div>
        <div class="ws-modal-foot">
          <span class="ws-modal-foot-spacer"></span>
          <button class="ws-btn ws-btn-ghost" type="button" data-close>Annuler</button>
          <button class="ws-btn ws-btn-primary" type="button" data-submit>${editing ? "Enregistrer" : "Ajouter la note"}</button>
        </div>
      </div>
    </div>`;

  if (editing) root.querySelector("#nm_periode").value = m.periode || "trimestre1";

  const close = () => { root.hidden = true; root.innerHTML = ""; };
  root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
  root.querySelector(".ws-modal-backdrop").addEventListener("click", (e) => { if (e.target.classList.contains("ws-modal-backdrop")) close(); });

  root.querySelector("[data-submit]").addEventListener("click", async () => {
    const val = (id) => root.querySelector(id)?.value?.trim() ?? "";
    const payload = {
      action: editing ? "update" : "create",
      periode: val("#nm_periode"),
      matiere: val("#nm_matiere"),
      titre: val("#nm_titre"),
      note: val("#nm_note"),
      note_sur: val("#nm_note_sur") || "20",
      coefficient: val("#nm_coef") || "1",
      non_significatif: root.querySelector("#nm_nonsig")?.checked ? 1 : 0,
      date: val("#nm_date"),
      classe_moyenne: val("#nm_classe_moyenne"),
      classe_min: val("#nm_classe_min"),
      classe_max: val("#nm_classe_max"),
      commentaire: val("#nm_commentaire"),
    };
    if (editing) payload.mark_id = m.mark_id;
    if (!payload.matiere || !payload.note) return;
    try {
      await apiMarks(payload);
      cache = null;
      close();
      await renderNotes();
    } catch (e) {
      console.error(e);
    }
  });
}

// Remember subject names for the datalist (called by script.js on load).
export function setKnownSubjects(list) {
  knownSubjects = Array.isArray(list) ? list : [];
}
