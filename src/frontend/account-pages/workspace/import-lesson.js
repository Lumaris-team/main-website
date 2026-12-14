// Lesson import — PDF (pdf.js), local voice (Web Speech API),
// local files, camera capture with 4-corner perspective correction + local OCR (Tesseract.js).
// Everything runs in the browser — nothing is uploaded raw.

import { lumarisDateField } from "./date-picker.js";
import { lumarisAlert } from "/lib/dialog.js";
import { subjectLanguageCode } from "./chapter-translations.js";
import { icon as uiIcon } from "/lib/ui-icons.js";

const PDFJS_URL = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
const TESSERACT_URL = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";

let pdfjsLib = null;
let Tesseract = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`Échec du chargement de ${src}`));
    document.head.appendChild(s);
  });
}

async function ensurePDF() {
  if (!pdfjsLib) {
    await loadScript(PDFJS_URL);
    pdfjsLib = window.pdfjsLib;
    pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  }
  return pdfjsLib;
}

async function ensureTesseract() {
  if (!Tesseract) {
    await loadScript(TESSERACT_URL);
    Tesseract = window.Tesseract;
  }
  return Tesseract;
}

// ---------- OCR preprocessing ----------
// Tesseract works best on ~300 DPI grayscale with stretched contrast.
// Phone photos are usually 12 MP but low-contrast; upscaling small images
// and autocontrasting noticeably reduces letter confusion (o/0, l/1, rn/m…).

function imageToCanvas(source, targetMax = 2600) {
  return new Promise((resolve, reject) => {
    const done = (img) => {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h) return reject(new Error("Image vide"));
      const scale = Math.min(2, targetMax / Math.max(w, h));
      const c = document.createElement("canvas");
      c.width = Math.round(w * scale);
      c.height = Math.round(h * scale);
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, c.width, c.height);

      // Grayscale + autocontrast (histogram stretch)
      const imgData = ctx.getImageData(0, 0, c.width, c.height);
      const d = imgData.data;
      const hist = new Uint32Array(256);
      for (let i = 0; i < d.length; i += 4) {
        const g = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
        d[i] = d[i + 1] = d[i + 2] = g;
        hist[g]++;
      }
      // 0.5% / 99.5% percentiles → stretch
      const total = d.length / 4;
      let lo = 0, hi = 255, acc = 0;
      for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= total * 0.005) { lo = i; break; } }
      acc = 0;
      for (let i = 255; i >= 0; i--) { acc += hist[i]; if (acc >= total * 0.005) { hi = i; break; } }
      if (hi - lo < 40) { lo = 0; hi = 255; } // near-flat image → keep full range
      const range = Math.max(1, hi - lo);
      for (let i = 0; i < d.length; i += 4) {
        const v = Math.max(0, Math.min(255, Math.round(((d[i] - lo) * 255) / range)));
        d[i] = d[i + 1] = d[i + 2] = v;
      }
      ctx.putImageData(imgData, 0, 0);
      resolve(c);
    };
    if (source instanceof HTMLCanvasElement) {
      const img = new Image();
      img.onload = () => done(img);
      img.onerror = reject;
      img.src = source.toDataURL("image/png");
    } else if (source instanceof HTMLImageElement) {
      if (source.complete && source.naturalWidth) done(source);
      else { source.onload = () => done(source); source.onerror = reject; }
    } else {
      // Blob / File
      const url = URL.createObjectURL(source);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); done(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Image illisible")); };
      img.src = url;
    }
  });
}

async function ocrRecognize(source, langs = "fra+eng") {
  const T = await ensureTesseract();
  const canvas = await imageToCanvas(source);
  const { data } = await T.recognize(canvas, langs, {
    preserve_interword_spaces: "1",
    tessedit_pageseg_mode: T.PSM?.AUTO ?? 3,
  });
  canvas.width = 0;
  canvas.height = 0;
  return data;
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- Exposant / indice ----------
// Syntaxe : ^texte^ = exposant, ~texte~ = indice (rendu <sup>/<sub> par
// ai-markup.js). Boutons « maintenir » pour la dictée, « clic » pour
// envelopper la sélection du textarea.
const FMT_MARKERS = { sup: ["^", "^"], sub: ["~", "~"] };

function fmtBarHTML() {
  return `
    <div class="il-fmt">
      <button type="button" class="ws-btn ws-btn-ghost il-fmt-btn" data-fmt="sup"
        title="Exposant — sélectionne du texte puis clique, ou maintiens le bouton pendant la dictée">x²</button>
      <button type="button" class="ws-btn ws-btn-ghost il-fmt-btn" data-fmt="sub"
        title="Indice — sélectionne du texte puis clique, ou maintiens le bouton pendant la dictée">x₂</button>
      <span class="il-hint">Exposant <code>^…^</code> · indice <code>~…~</code></span>
    </div>`;
}

function wrapSelectionIn(el, open, close) {
  if (!el) return;
  const s = el.selectionStart ?? el.value.length;
  const e = el.selectionEnd ?? el.value.length;
  if (e > s) {
    el.setRangeText(`${open}${el.value.slice(s, e)}${close}`, s, e, "select");
  } else {
    el.setRangeText(`${open}${close}`, s, s, "end");
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

// onHold("sup"|"sub"|null) : appelé au pointerdown/up — la dictée enveloppe
// le texte prononcé pendant que le bouton est maintenu.
function attachFmtBar(root, preview, { onHold } = {}) {
  root.querySelectorAll(".il-fmt-btn").forEach((b) => {
    const [open, close] = FMT_MARKERS[b.dataset.fmt] || ["", ""];
    let holding = false, downAt = 0;
    const endHold = () => {
      if (!holding) return;
      holding = false;
      b.classList.remove("is-held");
      onHold?.(null);
    };
    b.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      holding = true; downAt = Date.now();
      b.classList.add("is-held");
      try { b.setPointerCapture(e.pointerId); } catch {}
      onHold?.(b.dataset.fmt);
    });
    ["pointerup", "pointercancel", "lostpointercapture"].forEach((ev) => b.addEventListener(ev, endHold));
    b.addEventListener("click", () => {
      // Appui long = dictée ; tap court = envelopper la sélection.
      if (Date.now() - downAt > 400) return;
      wrapSelectionIn(preview, open, close);
    });
  });
}

// ================= Perspective warp (mesh approximation) =================

// Bilinear interpolation inside the source quad defined by 4 corners [TL,TR,BR,BL]
function bilinear(pts, u, v) {
  const top = { x: pts[0].x + (pts[1].x - pts[0].x) * u, y: pts[0].y + (pts[1].y - pts[0].y) * u };
  const bot = { x: pts[3].x + (pts[2].x - pts[3].x) * u, y: pts[3].y + (pts[2].y - pts[3].y) * u };
  return { x: top.x + (bot.x - top.x) * v, y: top.y + (bot.y - top.y) * v };
}

// Affine transform mapping p1,p2,p3 -> q1,q2,q3 (canvas convention)
function affineFrom3(p1, p2, p3, q1, q2, q3) {
  const d = (p2.x - p1.x) * (p3.y - p1.y) - (p3.x - p1.x) * (p2.y - p1.y);
  if (Math.abs(d) < 1e-9) return null;
  const a = ((q2.x - q1.x) * (p3.y - p1.y) - (q3.x - q1.x) * (p2.y - p1.y)) / d;
  const c = ((q3.x - q1.x) * (p2.x - p1.x) - (q2.x - q1.x) * (p3.x - p1.x)) / d;
  const b = ((q2.y - q1.y) * (p3.y - p1.y) - (q3.y - q1.y) * (p2.y - p1.y)) / d;
  const dd = ((q3.y - q1.y) * (p2.x - p1.x) - (q2.y - q1.y) * (p3.x - p1.x)) / d;
  const e = q1.x - a * p1.x - c * p1.y;
  const f = q1.y - b * p1.x - dd * p1.y;
  return [a, b, c, dd, e, f];
}

// srcQuad/dstQuad: arrays of 4 points {x,y} in pixel coords, order TL,TR,BR,BL
function warpQuad(img, srcQuad, dstQuad, outW, outH, grid = 28) {
  const canvas = document.createElement("canvas");
  canvas.width = outW; canvas.height = outH;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, outW, outH);

  const cw = outW / grid, ch = outH / grid;
  for (let j = 0; j < grid; j++) {
    for (let i = 0; i < grid; i++) {
      const u0 = i / grid, u1 = (i + 1) / grid, v0 = j / grid, v1 = (j + 1) / grid;
      const cell = [
        bilinear(dstQuad, u0, v0), bilinear(dstQuad, u1, v0),
        bilinear(dstQuad, u1, v1), bilinear(dstQuad, u0, v1),
      ];
      const srcCell = [
        bilinear(srcQuad, u0, v0), bilinear(srcQuad, u1, v0),
        bilinear(srcQuad, u1, v1), bilinear(srcQuad, u0, v1),
      ];
      const m = affineFrom3(srcCell[0], srcCell[1], srcCell[3], cell[0], cell[1], cell[3]);
      if (!m) continue;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cell[0].x, cell[0].y);
      ctx.lineTo(cell[1].x, cell[1].y);
      ctx.lineTo(cell[2].x, cell[2].y);
      ctx.lineTo(cell[3].x, cell[3].y);
      ctx.closePath();
      ctx.clip();
      ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0);
      ctx.restore();
    }
  }
  return canvas;
}

// dstQuad from normalized corner positions {x,y} in [0,1]
function quadFromNorm(corners, w, h) {
  return corners.map((c) => ({ x: c.x * w, y: c.y * h }));
}

// ================= Modal shell =================

export function openImportModal({ onImport, initialTab = "text", initialSessionDate = "", subject = null, aiContext = null, draftKey = "" } = {}) {
  // Brouillon persisté par chapitre/cours : fermer la fenêtre conserve tout
  // (onglet actif, textes extraits, consignes, options) — rouvrir restaure
  // exactement là où on en était. Effacé uniquement après un import réussi.
  let draft = null;
  if (draftKey) { try { draft = JSON.parse(sessionStorage.getItem(draftKey) || "null"); } catch {} }
  const VALID_TABS = ["text", "pdf", "voice", "link", "files", "camera"];
  const root = document.createElement("div");
  root.className = "ws-modal-root il-root";
  root.innerHTML = `
    <div class="ws-modal-backdrop"></div>
    <div class="ws-modal il-modal" role="dialog" aria-modal="true">
      <div class="ws-modal-head">
        <h2>Importer le contenu d'une leçon</h2>
        <button class="ws-icon-btn" type="button" data-close>${uiIcon("x", 13)}</button>
      </div>
      <div class="il-tabs">
        <button class="ws-seg" type="button" data-tab="text" data-active="true">Texte</button>
        <button class="ws-seg" type="button" data-tab="pdf">PDF</button>
        <button class="ws-seg" type="button" data-tab="voice">Vocal</button>
        <button class="ws-seg" type="button" data-tab="link">Lien</button>
        <button class="ws-seg" type="button" data-tab="files" title="Fichiers texte, PDF, images — OCR local">Fichiers / images</button>
        <button class="ws-seg" type="button" data-tab="camera">Photo / caméra</button>
      </div>
      <div class="ws-modal-body il-body" id="ilBody"></div>
      <div class="il-instructions">
        <div class="il-instr-row">
          <div class="il-instr-field">
            <label class="il-instr-label" for="ilInstructions">Consignes pour l'IA <span class="il-instr-opt">(optionnel)</span></label>
            <textarea id="ilInstructions" rows="2" title="L'IA corrige automatiquement les erreurs de reconnaissance (OCR, voix, frappe) et arrange le texte en phrases — tout en conservant exactement le savoir (poèmes, verbes irréguliers, termes techniques…)." placeholder="Ex. « mets en forme de fiche », « corrige l'anglais », « garde les titres et la mise en page », « traduis en français »…"></textarea>
          </div>
          <div class="il-instr-field il-instr-search">
            <label class="il-instr-label" for="ilWebSearch">Recherche web <span class="il-instr-opt">(optionnel)</span></label>
            <select id="ilWebSearch" class="il-websearch" title="Le worker IA choisit la recherche selon le fournisseur (Gemini recherche en ligne, sinon les résultats web sont injectés). Les modes « vérifier » corrigent, « enrichir » complète.">
              <option value="">Désactivée</option>
              <option value="spelling">Vérifier l'orthographe</option>
              <option value="quick">Vérifier (superficiel)</option>
              <option value="deep">Vérifier en profondeur</option>
              <option value="enrich">Ajouter les informations manquantes</option>
            </select>
          </div>
        </div>
      </div>
      <div class="ws-modal-foot">
        <div class="il-target">
          <span>Enregistrer dans :</span>
          <select id="ilTarget">
            <option value="body">Cours — jour de la date</option>
            <option value="raw_lessons">Leçons brutes</option>
            <option value="raw_recorded_lessons">Leçons enregistrées</option>
          </select>
          <label class="il-session">Date de séance ${lumarisDateField({ id: "ilSession", value: initialSessionDate, mode: "date" })}</label>
          <label class="il-flashgen" title="L'IA crée automatiquement des flashcards à partir du texte importé"><input type="checkbox" id="ilFlashgen" checked> Flashcards</label>
          <span class="il-hint il-combine-hint">Chaque méthode ajoute son texte — tout est combiné à l'import.</span>
        </div>
        <button class="ws-btn ws-btn-ghost" type="button" data-close>Annuler</button>
        <button class="ws-btn ws-btn-primary" type="button" id="ilImport" disabled>Importer le texte</button>
      </div>
    </div>`;
  document.body.appendChild(root);

  const body = root.querySelector("#ilBody");
  const importBtn = root.querySelector("#ilImport");
  const instrEl = root.querySelector("#ilInstructions");
  let cleanup = null;
  let imported = false;
  // Restauration des champs du pied de modal depuis le brouillon.
  if (draft) {
    if (draft.instructions) instrEl.value = draft.instructions;
    const ws = root.querySelector("#ilWebSearch"); if (ws && draft.web_search) ws.value = draft.web_search;
    const tgt = root.querySelector("#ilTarget"); if (tgt && draft.target) tgt.value = draft.target;
    const sess = root.querySelector("#ilSession"); if (sess && draft.session_date) sess.value = draft.session_date;
    const fg = root.querySelector("#ilFlashgen"); if (fg && draft.flashgen === false) fg.checked = false;
  }
  const persistDraft = () => {
    if (!draftKey || imported) return;
    try {
      sessionStorage.setItem(draftKey, JSON.stringify({
        tab: activeTab,
        contributions,
        instructions: instrEl?.value || "",
        web_search: root.querySelector("#ilWebSearch")?.value || "",
        target: root.querySelector("#ilTarget")?.value || "",
        session_date: root.querySelector("#ilSession")?.value || "",
        flashgen: !!root.querySelector("#ilFlashgen")?.checked,
      }));
    } catch {}
  };
  let activeTab = VALID_TABS.includes(draft?.tab) ? draft.tab : initialTab;

  // Each tab contributes its own extracted text — imports combine ALL of them.
  const TAB_ORDER = ["text", "pdf", "voice", "link", "files", "camera"];
  const contributions = {};
  if (draft?.contributions && typeof draft.contributions === "object") {
    for (const t of TAB_ORDER) if (typeof draft.contributions[t] === "string") contributions[t] = draft.contributions[t];
  }
  const combinedText = () => TAB_ORDER
    .map((t) => String(contributions[t] || "").trim())
    .filter(Boolean)
    .join("\n\n");
  const makeSetText = (tab) => (t) => {
    contributions[tab] = t;
    importBtn.disabled = !combinedText();
  };
  const refreshImportBtn = () => { importBtn.disabled = !combinedText(); };

  const runCleanup = () => {
    const fn = cleanup;
    cleanup = null;
    if (typeof fn === "function") { try { fn(); } catch {} }
  };
  const close = () => { persistDraft(); runCleanup(); document.removeEventListener("keydown", escH); root.remove(); };
  root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
  root.querySelector(".ws-modal-backdrop").addEventListener("click", close);
  function escH(e) { if (e.key === "Escape") close(); }
  document.addEventListener("keydown", escH);

  importBtn.addEventListener("click", async () => {
    const text = combinedText();
    if (!text) return;
    importBtn.disabled = true;
    importBtn.textContent = "Importation…";
    try {
      await onImport(root.querySelector("#ilTarget").value, text, {
        session_date: root.querySelector("#ilSession")?.value || "",
        gen_flashcards: !!root.querySelector("#ilFlashgen")?.checked,
        instructions: instrEl?.value.trim() || "",
        web_search: root.querySelector("#ilWebSearch")?.value || "",
        source: activeTab,
      });
      imported = true;
      try { if (draftKey) sessionStorage.removeItem(draftKey); } catch {}
      close();
    } catch (e) {
      importBtn.disabled = false;
      importBtn.textContent = "Importer le texte";
      lumarisAlert(e.message || "Échec de l'import");
    }
  });

  const tabs = {
    pdf: renderPDF, voice: renderVoice, text: renderText, link: renderLink,
    files: renderFiles, camera: renderCamera,
  };
  function showTab(name) {
    // Save whatever the current tab's preview holds before wiping it —
    // each tab keeps its own contribution so methods can be combined.
    const prevPreview = body.querySelector("[data-preview]");
    if (prevPreview && activeTab) contributions[activeTab] = prevPreview.value;
    const saved = contributions[name] || "";
    runCleanup();
    activeTab = name;
    body.innerHTML = "";
    root.querySelectorAll(".il-tabs .ws-seg").forEach((b) => b.dataset.active = b.dataset.tab === name ? "true" : "false");
    const res = tabs[name](body, makeSetText(name), {
      subject, aiContext,
      getWebSearch: () => root.querySelector("#ilWebSearch")?.value || "",
    });
    // Restore this tab's previous text into its fresh preview.
    const pv = body.querySelector("[data-preview]");
    if (pv && saved.trim()) {
      pv.value = saved;
      contributions[name] = saved;
    }
    refreshImportBtn();
    if (typeof res === "function") cleanup = res;
    else if (res && typeof res.then === "function") {
      res.then((fn) => { if (typeof fn === "function" && activeTab === name) cleanup = fn; }).catch(() => {});
    }
  }
  root.querySelectorAll(".il-tabs .ws-seg").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
  showTab(initialTab);
}

function previewArea(body) {
  body.innerHTML = `
    <div class="il-preview-wrap">
      <div class="il-status" data-status>Prêt.</div>
      ${fmtBarHTML()}
      <textarea class="il-preview" data-preview rows="12" placeholder="Le texte extrait apparaîtra ici — vous pouvez le modifier avant l'import."></textarea>
    </div>`;
  const preview = body.querySelector("[data-preview]");
  attachFmtBar(body, preview);
  return { status: body.querySelector("[data-status]"), preview };
}

// ---------- PDF ----------
// Reconstruit les lignes à partir des items texte de pdf.js : le join()
// naïf collait toute la page sur une ligne et « coupait » aux changements
// de page. On regroupe par coordonnée Y (transform[5]) + hasEOL.
function pdfPageText(tc) {
  const items = (tc?.items || []).filter((it) => it.str && it.str.trim());
  if (!items.length) return "";
  const lines = [];
  let cur = [], curY = null;
  const flush = () => {
    const s = cur.join(" ").replace(/\s+/g, " ").trim();
    if (s) lines.push(s);
    cur = []; curY = null;
  };
  for (const it of items) {
    const y = Array.isArray(it.transform) ? it.transform[5] : null;
    if (curY !== null && y !== null && Math.abs(y - curY) > 2) flush();
    cur.push(it.str);
    if (y !== null) curY = y;
    if (it.hasEOL) flush();
  }
  flush();
  return lines.join("\n");
}

async function extractPdfPages(pdf, onPage) {
  // onPage(page, line) — line = texte avec sauts de ligne reconstruits.
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    let line = pdfPageText(tc);
    if (!line) {
      const viewport = page.getViewport({ scale: 1.75 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
      line = ((await ocrRecognize(canvas)).text || "").trim();
      canvas.width = 0;
      canvas.height = 0;
    }
    onPage(p, line);
  }
}

async function renderPDF(body, setText) {
  const { status, preview } = previewArea(body);
  body.insertAdjacentHTML("afterbegin", `
    <div class="il-source">
      <input type="file" id="ilPdfFile" accept="application/pdf" hidden>
      <button class="ws-btn ws-btn-primary" type="button" id="ilPickPdf">Choisir un PDF…</button>
      <span class="il-hint">Le texte est extrait localement dans votre navigateur — le fichier ne quitte jamais votre appareil.</span>
    </div>`);
  const pick = body.querySelector("#ilPickPdf");
  const fileInput = body.querySelector("#ilPdfFile");
  pick.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      status.textContent = "Chargement du PDF…";
      const pdfjs = await ensurePDF();
      const buf = await file.arrayBuffer();
      const pdf = await pdfjs.getDocument({ data: buf }).promise;
      let out = "";
      await extractPdfPages(pdf, (p, line) => {
        status.textContent = `Extraction de la page ${p}/${pdf.numPages}…`;
        out += `\n\n--- Page ${p} ---\n${line}`;
      });
      preview.value = out.trim();
      setText(out);
      preview.addEventListener("input", () => setText(preview.value));
      status.textContent = `Terminé — ${pdf.numPages} page(s). Modifiez le texte si besoin, puis importez.`;
    } catch (e) {
      status.textContent = `Erreur : ${e.message}`;
    }
  });
}

// Injected by script.js — posts {audio: base64, mime} to /api/learning/transcribe
let transcribeAudio = null;
export function setImportTranscriber(fn) { transcribeAudio = fn; }

// Injected by script.js — nettoie une dictée vocale via /api/learning/clean-lesson
// (correction de la reconnaissance + remise en forme). Signature : (text, ctx).
let importCleaner = null;
export function setImportCleaner(fn) { importCleaner = fn; }
// Vision import — sends the image itself to a multimodal model (the AI
// worker picks each provider's native image format). Returns lesson text.
let importVision = null;
export function setImportVision(fn) { importVision = fn; }

async function cleanVoiceText(text, ctx) {
  const raw = String(text || "");
  if (!importCleaner || !raw.trim()) return raw;
  try {
    const cleaned = await importCleaner(raw, ctx || {});
    return String(cleaned || "").trim() ? cleaned : raw;
  } catch { return raw; }
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

// ---------- Voice ----------
// BCP-47 locales for the Web Speech API, keyed by ISO-639-1 code.
const SPEECH_LOCALES = {
  en: "en-US", es: "es-ES", de: "de-DE", it: "it-IT", pt: "pt-PT",
  nl: "nl-NL", ru: "ru-RU", ar: "ar-SA", zh: "zh-CN", ja: "ja-JP",
  ko: "ko-KR", sv: "sv-SE", no: "nb-NO", da: "da-DK", fi: "fi-FI",
  pl: "pl-PL", tr: "tr-TR", el: "el-GR", he: "he-IL", hi: "hi-IN",
  ur: "ur-PK", la: "la", eo: "eo",
};

function renderVoice(body, setText, { subject = null, aiContext = null, getWebSearch = null } = {}) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const canRecord = typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
  if (!SR && !(canRecord && transcribeAudio)) {
    body.innerHTML = `<div class="il-status">La reconnaissance vocale n'est pas prise en charge par ce navigateur.</div>`;
    return;
  }
  // ctx passed to the AI relecture — carries the modal-level web-search mode.
  const voiceCtx = () => ({ ...(aiContext || {}), web_search: getWebSearch?.() || "" });
  const useServerSTT = !SR && canRecord && !!transcribeAudio;
  // Foreign-language subject → the user picks the dictation language so
  // speech recognition (browser or Whisper) works on the right language.
  const subjIsFL = subject?.is_foreign_language === true || Number(subject?.is_foreign_language) === 1;
  const subjLangCode = subjIsFL ? subjectLanguageCode(subject) : "";
  const subjLangLabel = String(subject?.foreign_language || subjLangCode || "").trim();
  const langPicker = subjLangCode ? `
    <div class="il-langpick">
      <span class="il-langpick-label">Dictée en :</span>
      <button class="ws-seg" type="button" data-dlang="fr" data-active="true">Français</button>
      <button class="ws-seg" type="button" data-dlang="${esc(subjLangCode)}">${esc(subjLangLabel)}</button>
    </div>` : "";
  body.innerHTML = `
    <div class="il-source">
      ${langPicker}
      <button class="ws-btn ws-btn-primary" type="button" id="ilRec">● Commencer l'enregistrement</button>
      <span class="il-hint">La transcription vocale dépend de la prise en charge du navigateur et de l'autorisation du micro.${subjLangCode ? " Choisis la langue dans laquelle tu dictes pour une reconnaissance optimale." : ""}</span>
    </div>
    <div class="il-preview-wrap">
      <div class="il-status" data-status>En attente.</div>
      ${fmtBarHTML()}
      <textarea class="il-preview" data-preview rows="12" placeholder="Votre transcription apparaîtra ici…"></textarea>
    </div>`;
  const btn = body.querySelector("#ilRec");
  const status = body.querySelector("[data-status]");
  const preview = body.querySelector("[data-preview]");
  let rec = null, listening = false;
  // committed = texte déjà validé dans l'aperçu ; pendingRaw = dictée brute
  // pas encore passée à la relecture IA (à chaque arrêt d'enregistrement).
  let committed = "", pendingRaw = "", interim = "";
  // Bouton exposant/indice maintenu pendant la dictée : "^" ou "~" —
  // chaque segment final reconnu est enveloppé dans les marqueurs.
  let holdFmt = null;
  // Mode serveur (MediaRecorder→Whisper) : le texte arrive en un bloc à
  // l'arrêt — on mémorise si le bouton était maintenu pendant l'enregistrement.
  let recHoldFmt = null;
  attachFmtBar(body, preview, {
    onHold: (f) => {
      holdFmt = f;
      if (!f) return;
      if (listening) recHoldFmt = FMT_MARKERS[f][0];
      status.textContent = `Mode ${f === "sup" ? "exposant" : "indice"} — ${f === "sup" ? "^…^" : "~…~"} sur le texte dicté.`;
    },
  });
  // Dictation language: "fr" or the subject's ISO-639-1 code.
  let dictationLang = "fr";
  body.querySelectorAll("[data-dlang]").forEach((b) => b.addEventListener("click", () => {
    dictationLang = b.dataset.dlang || "fr";
    body.querySelectorAll("[data-dlang]").forEach((x) => { x.dataset.active = x === b ? "true" : "false"; });
  }));
  // Saisie manuelle = l'utilisateur prend la main : on fige le contenu.
  preview.addEventListener("input", () => {
    committed = preview.value;
    pendingRaw = "";
    setText(preview.value);
  });

  // Fallback for browsers without Web Speech API (Firefox, Safari, Opera…):
  // MediaRecorder captures the audio, then the backend transcribes it
  // (Groq Whisper). The recording is uploaded only on stop.
  if (useServerSTT) {
    let mr = null, chunks = [], stream = null, seconds = 0, timer = null;
    const pickMime = () => {
      for (const m of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"]) {
        if (MediaRecorder.isTypeSupported(m)) return m;
      }
      return "";
    };
    const tick = () => {
      seconds++;
      const m = Math.floor(seconds / 60), s = seconds % 60;
      status.textContent = `Enregistrement… ${m}:${String(s).padStart(2, "0")} — parlez, puis arrêtez.`;
    };
    btn.addEventListener("click", async () => {
      if (listening) { try { mr?.stop(); } catch {} return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        chunks = [];
        mr = new MediaRecorder(stream, pickMime() ? { mimeType: pickMime() } : undefined);
        mr.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
        mr.onstop = async () => {
          clearInterval(timer); timer = null;
          stream?.getTracks().forEach((t) => t.stop());
          stream = null;
          listening = false;
          btn.innerHTML = "● Commencer l'enregistrement";
          const wrapAtStop = recHoldFmt;
          recHoldFmt = null;
          const blob = new Blob(chunks, { type: mr.mimeType || "audio/webm" });
          mr = null;
          if (!blob.size) { status.textContent = "Aucun audio capturé."; return; }
          status.textContent = "Transcription en cours…";
          btn.disabled = true;
          try {
            const b64 = await blobToBase64(blob);
            let text = (await transcribeAudio(b64, blob.type || "audio/webm", dictationLang)) || "";
            if (text.trim()) {
              status.textContent = "Relecture IA du texte dicté…";
              text = await cleanVoiceText(text, voiceCtx());
            }
            if (text.trim() && wrapAtStop) text = `${wrapAtStop}${text.trim()}${wrapAtStop}`;
            if (text?.trim()) {
              preview.value = preview.value.trim() ? `${preview.value.replace(/\s+$/, "")}\n\n${text.trim()}` : text.trim();
              setText(preview.value);
              status.textContent = "Transcription terminée — modifiez puis importez.";
            } else {
              status.textContent = "Aucune parole détectée — réessayez.";
            }
          } catch (e) {
            status.textContent = `Erreur de transcription : ${e.message || e}`;
          } finally {
            btn.disabled = false;
          }
        };
        mr.start(250);
        listening = true;
        recHoldFmt = holdFmt ? FMT_MARKERS[holdFmt][0] : null;
        seconds = 0;
        tick();
        timer = setInterval(tick, 1000);
        btn.innerHTML = "■ Arrêter et transcrire";
      } catch (e) {
        status.textContent = `Erreur micro : ${e.message || e}`;
      }
    });
    body.querySelector(".il-hint")?.remove();
    return () => {
      listening = false;
      clearInterval(timer);
      try { mr?.stop(); } catch {}
      stream?.getTracks().forEach((t) => t.stop());
    };
  }

  btn.addEventListener("click", () => {
    if (listening) { rec?.stop(); return; }
    rec = new SR();
    rec.lang = dictationLang === "fr" ? "fr-FR" : (SPEECH_LOCALES[dictationLang] || dictationLang);
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) => {
      interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) {
          const seg = t.trim();
          const m = holdFmt ? FMT_MARKERS[holdFmt] : null;
          pendingRaw += (m && seg ? `${m[0]}${seg}${m[1]}` : t) + " ";
        } else interim += t;
      }
      const base = committed.trim() ? `${committed.replace(/\s+$/, "")}\n\n` : "";
      preview.value = (base + pendingRaw + interim).trim();
      setText(preview.value);
    };
    rec.onend = () => {
      listening = false;
      btn.innerHTML = "● Commencer l'enregistrement";
      // Relecture IA de la dictée qui vient de s'arrêter — corrige les
      // erreurs de reconnaissance et remet le texte en forme.
      const raw = pendingRaw;
      pendingRaw = ""; interim = "";
      if (!raw.trim()) { status.textContent = "Arrêté."; return; }
      status.textContent = "Relecture IA du texte dicté…";
      cleanVoiceText(raw, voiceCtx()).then((cleaned) => {
        const add = String(cleaned || "").trim();
        committed = add
          ? `${committed.trim() ? `${committed.replace(/\s+$/, "")}\n\n` : ""}${add}`
          : committed;
        preview.value = committed;
        setText(preview.value);
        status.textContent = add ? "Dictée corrigée — modifiez puis importez." : "Aucune parole détectée — réessayez.";
      });
    };
    rec.onerror = (e) => { status.textContent = `Erreur : ${e.error}`; };
    rec.start();
    listening = true;
    // Le preview peut contenir du texte restauré d'un onglet précédent —
    // on le fige comme « déjà validé » avant d'écouter.
    committed = preview.value;
    pendingRaw = ""; interim = "";
    btn.innerHTML = "■ Arrêter";
    status.textContent = "Écoute… parlez maintenant.";
  });

  return () => { listening = false; try { rec?.stop(); } catch {} };
}

// ---------- Plain text ----------
function renderText(body, setText) {
  const { status, preview } = previewArea(body);
  body.insertAdjacentHTML("afterbegin", `
    <div class="il-source">
      <button class="ws-btn ws-btn-ghost" type="button" id="ilPaste">${uiIcon("clipboard", 14)} Coller depuis le presse-papiers</button>
      <span class="il-hint">Tapez ou collez directement le contenu de la leçon — il reste sur votre appareil jusqu'à l'import.</span>
    </div>`);
  preview.placeholder = "Écrivez ou collez le texte de la leçon ici…";
  preview.addEventListener("input", () => setText(preview.value));
  body.querySelector("#ilPaste").addEventListener("click", async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (!t.trim()) { status.textContent = "Presse-papiers vide."; return; }
      preview.value = preview.value.trim() ? `${preview.value.replace(/\s+$/, "")}\n\n${t}` : t;
      preview.dispatchEvent(new Event("input"));
      status.textContent = "Texte collé — modifiez puis importez.";
    } catch {
      status.textContent = "Accès au presse-papiers refusé — collez directement dans la zone (Ctrl+V / Cmd+V).";
    }
  });
  status.textContent = "Prêt.";
}

// ---------- Link + explanation ----------
function renderLink(body, setText) {
  body.innerHTML = `
    <div class="il-source il-link">
      <input type="url" id="ilUrl" class="il-link-url" placeholder="https://…" autocomplete="off">
      <textarea id="ilExplain" class="il-link-explain" rows="5" placeholder="Expliquez le sujet du lien / ce qu'il faut en extraire…"></textarea>
      <button class="ws-btn ws-btn-primary" type="button" id="ilLinkGo">Utiliser le lien + l'explication</button>
      <span class="il-hint">L'URL est conservée comme référence — seule votre explication est importée comme texte de leçon.</span>
    </div>
    <div class="il-preview-wrap">
      <div class="il-status" data-status>Prêt.</div>
      ${fmtBarHTML()}
      <textarea class="il-preview" data-preview rows="8" placeholder="Aperçu du texte combiné…"></textarea>
    </div>`;
  const url = body.querySelector("#ilUrl");
  const explain = body.querySelector("#ilExplain");
  const status = body.querySelector("[data-status]");
  const preview = body.querySelector("[data-preview]");
  const go = body.querySelector("#ilLinkGo");
  attachFmtBar(body, preview);

  const combine = () => {
    const u = url.value.trim();
    const e = explain.value.trim();
    const text = [u && `Source : ${u}`, e].filter(Boolean).join("\n\n");
    preview.value = text;
    setText(text);
    go.disabled = !text;
    status.textContent = text ? "Prêt à importer." : "Saisissez une URL et/ou une explication.";
  };
  url.addEventListener("input", combine);
  explain.addEventListener("input", combine);
  preview.addEventListener("input", () => setText(preview.value));
  combine();
}

// ---------- Files ----------
// Shared ctx for the vision call — carries the modal's web-search mode and
// the chapter/subject link when the import happens inside one.
function visionCtx(aiContext, getWebSearch) {
  return {
    lesson_id: aiContext?.lesson_id || undefined,
    subject_id: aiContext?.subject_id || undefined,
    web_search: getWebSearch?.() || "",
  };
}

function renderFiles(body, setText, { aiContext = null, getWebSearch = null } = {}) {
  const { status, preview } = previewArea(body);
  // Image handling mode: local Tesseract OCR (free, offline) vs direct
  // multimodal analysis by the AI (more accurate on photos/handwriting).
  let imgMode = "ocr";
  body.insertAdjacentHTML("afterbegin", `
    <div class="il-source">
      <input type="file" id="ilTextFile" accept=".txt,.md,.text,.csv,.json,.pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp" multiple hidden>
      <button class="ws-btn ws-btn-primary" type="button" id="ilPickFile">Choisir des fichiers ou images…</button>
      <span class="il-imgmode" title="Comment traiter les images">
        <button class="ws-seg" type="button" data-im="ocr" data-active="true">OCR local</button>
        <button class="ws-seg" type="button" data-im="ai">Analyse IA</button>
      </span>
      <span class="il-hint">Plusieurs fichiers acceptés — les textes sont lus directement, les PDF passent par l'OCR local, les images par le mode choisi ci-dessus.</span>
    </div>`);
  const pick = body.querySelector("#ilPickFile");
  const fileInput = body.querySelector("#ilTextFile");
  body.querySelectorAll("[data-im]").forEach((b) => b.addEventListener("click", () => {
    imgMode = b.dataset.im;
    body.querySelectorAll("[data-im]").forEach((x) => x.dataset.active = x === b ? "true" : "false");
  }));
  pick.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const files = [...(fileInput.files || [])];
    if (!files.length) return;
    pick.disabled = true;
    const parts = [];
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        status.textContent = files.length > 1 ? `Fichier ${i + 1}/${files.length} — ${file.name}…` : `Lecture de ${file.name}…`;
        if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") {
          const pdfjs = await ensurePDF();
          const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
          let out = "";
          await extractPdfPages(pdf, (p, line) => {
            status.textContent = `PDF ${file.name} — page ${p}/${pdf.numPages}…`;
            out += `\n\n--- Page ${p} ---\n${line}`;
          });
          parts.push(`--- ${file.name} ---\n${out.trim()}`);
          continue;
        }
        if (file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name)) {
          if (imgMode === "ai" && importVision) {
            status.textContent = files.length > 1
              ? `Fichier ${i + 1}/${files.length} — analyse IA de ${file.name}…`
              : `Analyse IA de ${file.name}…`;
            const b64 = await blobToBase64(file);
            const text = String(await importVision(b64, file.type || "image/jpeg", visionCtx(aiContext, getWebSearch)) || "").trim();
            parts.push(`--- ${file.name} ---\n${text}`);
            continue;
          }
          status.textContent = files.length > 1
            ? `Fichier ${i + 1}/${files.length} — OCR de ${file.name}… (~30 s)`
            : `Reconnaissance de ${file.name}… cela peut prendre ~30 s…`;
          const data = await ocrRecognize(file);
          const text = (data.text || "").trim();
          parts.push(`--- ${file.name} ---\n${text}`);
          continue;
        }
        const text = (await file.text()).trim();
        parts.push(`--- ${file.name} ---\n${text}`);
      }
      const combined = parts.filter(Boolean).join("\n\n");
      preview.value = combined;
      setText(combined);
      preview.addEventListener("input", () => setText(preview.value));
      status.textContent = files.length > 1
        ? `${files.length} fichiers traités — contenu combiné. Modifiez puis importez.`
        : `${files[0].name} chargé. Modifiez puis importez.`;
    } catch (e) {
      status.textContent = `Erreur : ${e.message}`;
    } finally {
      pick.disabled = false;
      fileInput.value = "";
    }
  });
}

// ---------- Camera + corner adjust + OCR ----------
function renderCamera(body, setText, { aiContext = null, getWebSearch = null } = {}) {
  // Image handling mode: local Tesseract OCR vs direct multimodal AI analysis.
  let imgMode = "ocr";
  body.innerHTML = `
    <div class="il-source">
      <button class="ws-btn ws-btn-primary" type="button" id="ilCam">Ouvrir la caméra</button>
      <span class="il-imgmode" title="Comment traiter la photo">
        <button class="ws-seg" type="button" data-im="ocr" data-active="true">OCR local</button>
        <button class="ws-seg" type="button" data-im="ai">Analyse IA</button>
      </span>
      <span class="il-hint">Capture → faites glisser les 4 coins pour redresser → OCR local (Tesseract) ou analyse IA directe.</span>
    </div>
    <div class="il-cam-stage" data-stage hidden>
      <video data-video autoplay playsinline muted></video>
      <div class="il-cam-overlay" data-overlay hidden>
        <img data-shot alt="capture">
        <div class="il-corner" data-c="0" style="left:2%;top:2%"></div>
        <div class="il-corner" data-c="1" style="right:2%;top:2%"></div>
        <div class="il-corner" data-c="2" style="right:2%;bottom:2%"></div>
        <div class="il-corner" data-c="3" style="left:2%;bottom:2%"></div>
        <svg class="il-corner-lines" data-lines><polygon data-poly fill="rgba(140,236,255,.08)" stroke="#8cecff" stroke-width="1.5"/></svg>
      </div>
      <div class="il-cam-controls">
        <button class="ws-btn ws-btn-primary" type="button" data-act="capture" hidden>Capturer</button>
        <button class="ws-btn ws-btn-ghost" type="button" data-act="apply" hidden>Appliquer le recadrage</button>
        <button class="ws-btn ws-btn-ghost" type="button" data-act="retake" hidden>↺ Reprendre</button>
        <button class="ws-btn ws-btn-primary" type="button" data-act="ocr" hidden>OCR</button>
        <button class="ws-btn ws-btn-ghost" type="button" data-act="stop" hidden>Arrêter</button>
      </div>
    </div>
    <div class="il-preview-wrap" data-result hidden>
      <div class="il-status" data-status>Prêt.</div>
      ${fmtBarHTML()}
      <textarea class="il-preview" data-preview rows="10" placeholder="Le texte reconnu apparaîtra ici…"></textarea>
    </div>`;

  const stage = body.querySelector("[data-stage]");
  const video = body.querySelector("[data-video]");
  const overlay = body.querySelector("[data-overlay]");
  const shot = body.querySelector("[data-shot]");
  const result = body.querySelector("[data-result]");
  const status = body.querySelector("[data-status]");
  const preview = body.querySelector("[data-preview]");
  attachFmtBar(body, preview);
  const acts = body.querySelectorAll("[data-act]");
  const show = (name) => acts.forEach((b) => b.hidden = b.dataset.act !== name);

  let stream = null, capturedImg = null, corners = null, applying = false;

  async function startCam() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      video.srcObject = stream;
      stage.hidden = false;
      overlay.hidden = true;
      result.hidden = true;
      show("capture");
      body.querySelector("#ilCam").style.display = "none";
    } catch (e) {
      status.textContent = `Erreur caméra : ${e.message}`;
      result.hidden = false;
    }
  }

  function stopCam() {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    stage.hidden = true;
    body.querySelector("#ilCam").style.display = "";
  }

  function capture() {
    const c = document.createElement("canvas");
    c.width = video.videoWidth; c.height = video.videoHeight;
    c.getContext("2d").drawImage(video, 0, 0);
    capturedImg = c;
    shot.src = c.toDataURL("image/jpeg", 0.92);
    corners = [
      { x: 0.08, y: 0.08 }, { x: 0.92, y: 0.08 },
      { x: 0.92, y: 0.92 }, { x: 0.08, y: 0.92 },
    ];
    video.hidden = true;
    overlay.hidden = false;
    result.hidden = true;
    show("apply");
    updateHandles();
  }

  function updateHandles() {
    overlay.querySelectorAll(".il-corner").forEach((h) => {
      const c = corners[Number(h.dataset.c)];
      h.style.left = `${c.x * 100}%`;
      h.style.top = `${c.y * 100}%`;
      h.style.right = "auto"; h.style.bottom = "auto";
      h.style.transform = "translate(-50%,-50%)";
    });
    const p = corners.map((c) => `${c.x * 100},${c.y * 100}`).join(" ");
    overlay.querySelector("[data-poly]").setAttribute("points", p);
  }

  // drag handles
  overlay.querySelectorAll(".il-corner").forEach((h) => {
    h.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const idx = Number(h.dataset.c);
      const move = (ev) => {
        const r = shot.getBoundingClientRect();
        corners[idx] = {
          x: Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)),
          y: Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)),
        };
        updateHandles();
      };
      const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
  });

  async function applyCrop() {
    if (!capturedImg || applying) return;
    applying = true;
    status.textContent = "Redressement…";
    result.hidden = false;
    const w = capturedImg.width, h = capturedImg.height;
    // Output size ≈ average quad edge lengths
    const srcQ = quadFromNorm(corners, w, h);
    const dw = Math.max(200, Math.round(Math.hypot(srcQ[1].x - srcQ[0].x, srcQ[1].y - srcQ[0].y) + Math.hypot(srcQ[2].x - srcQ[3].x, srcQ[2].y - srcQ[3].y)) / 2 * 2);
    const dh = Math.max(200, Math.round(Math.hypot(srcQ[3].x - srcQ[0].x, srcQ[3].y - srcQ[0].y) + Math.hypot(srcQ[2].x - srcQ[1].x, srcQ[2].y - srcQ[1].y)) / 2 * 2);
    const dstQ = [{ x: 0, y: 0 }, { x: dw, y: 0 }, { x: dw, y: dh }, { x: 0, y: dh }];
    const out = warpQuad(capturedImg, srcQ, dstQ, dw, dh, 30);
    shot.src = out.toDataURL("image/jpeg", 0.95);
    // swap: now corners describe full rect
    corners = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
    updateHandles();
    status.textContent = "Recadrage appliqué. Lancez l'OCR ou reprenez.";
    show("ocr");
    acts.forEach((b) => { if (b.dataset.act === "retake") b.hidden = false; if (b.dataset.act === "stop") b.hidden = false; });
    applying = false;
  }

  const ocrBtn = body.querySelector('[data-act="ocr"]');
  body.querySelectorAll("[data-im]").forEach((b) => b.addEventListener("click", () => {
    imgMode = b.dataset.im;
    body.querySelectorAll("[data-im]").forEach((x) => x.dataset.active = x === b ? "true" : "false");
    if (ocrBtn) ocrBtn.textContent = imgMode === "ai" ? "Analyser (IA)" : "OCR";
  }));

  preview.addEventListener("input", () => setText(preview.value));

  async function runVision() {
    status.textContent = "Analyse de l'image par l'IA…";
    try {
      const b64 = String(shot.src || "").split(",")[1] || "";
      const text = String(await importVision(b64, "image/jpeg", visionCtx(aiContext, getWebSearch)) || "").trim();
      preview.value = text;
      setText(preview.value);
      status.textContent = text
        ? "Analyse terminée — modifiez puis importez."
        : "L'IA n'a rien reconnu — réessayez ou passez en OCR local.";
    } catch (e) {
      status.textContent = `Erreur IA : ${e.message}`;
    }
  }

  async function runOCR() {
    if (imgMode === "ai" && importVision) return runVision();
    status.textContent = "Préparation de l'OCR (le premier lancement télécharge ~10 Mo, puis mis en cache)…";
    try {
      status.textContent = "Reconnaissance du texte… cela peut prendre ~30 s…";
      const data = await ocrRecognize(shot);
      preview.value = data.text.trim();
      setText(preview.value);
      status.textContent = `OCR terminé — confiance ${Math.round((data.confidence || 0))} %. Modifiez puis importez.`;
    } catch (e) {
      status.textContent = `Erreur OCR : ${e.message}`;
    }
  }

  body.querySelector("#ilCam").addEventListener("click", startCam);
  acts.forEach((b) => b.addEventListener("click", () => {
    const a = b.dataset.act;
    if (a === "capture") capture();
    else if (a === "apply") applyCrop();
    else if (a === "retake") { video.hidden = false; overlay.hidden = true; capturedImg = null; show("capture"); }
    else if (a === "ocr") runOCR();
    else if (a === "stop") { stopCam(); result.hidden = true; };
  }));

  return () => stopCam();
}
