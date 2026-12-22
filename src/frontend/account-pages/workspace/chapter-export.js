// Chapter export — download the course, mind map, diagram, lexicon,
// exercises/tests and flashcards as PNG, JPG, PDF or DOCX.
// EVERYTHING is generated in the browser: D1 columns are read, converted
// and downloaded locally — nothing is stored or sent to the backend.

import { renderAiMarkup } from "./ai-markup.js";
import { chapterLexicon } from "./chapter-definitions.js";
import { icon as uiIcon } from "/lib/ui-icons.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const parseJSON = (v) => {
  if (v == null || v === "") return null;
  if (typeof v === "object") return v;
  try { return JSON.parse(v); } catch { return null; }
};

// ---------- CDN libs (loaded lazily, cached) ----------
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded === "1") return resolve();
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error(`Load failed: ${src}`)), { once: true });
      return;
    }
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => { s.dataset.loaded = "1"; resolve(); };
    s.onerror = () => reject(new Error(`Load failed: ${src}`));
    document.head.appendChild(s);
  });
}

let libsPromise = null;
function ensureLibs() {
  if (!libsPromise) {
    libsPromise = Promise.all([
      loadScript("https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js"),
      loadScript("https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js"),
    ]).then(() => {
      if (!window.html2canvas || !window.jspdf?.jsPDF) throw new Error("Bibliothèques d'export indisponibles");
      return { html2canvas: window.html2canvas, jsPDF: window.jspdf.jsPDF };
    });
  }
  return libsPromise;
}

async function ensureDocx() {
  return import("https://cdn.jsdelivr.net/npm/docx@9.5.1/+esm");
}

// ---------- visual specs → static SVG (no foreignObject, export-safe) ----------
const PALETTE = {
  cyan: "#8cecff", violet: "#a78bfa", blue: "#6aa8ff", green: "#6ee7a0",
  orange: "#fb923c", pink: "#f472b6", gray: "#9a98a6", red: "#fb7185",
  yellow: "#facc15", teal: "#2dd4bf",
};
const colorOf = (v, fb = "#8cecff") => {
  const s = String(v || "").trim();
  if (!s) return fb;
  return s.startsWith("#") ? s : PALETTE[s.toLowerCase()] || fb;
};
const fillAlpha = (v) => (String(v || "soft").toLowerCase() === "solid" ? 0.2 : String(v || "").toLowerCase() === "none" ? 0.06 : 0.12);
const borderStyle = (v) => ["dashed", "dotted", "none"].includes(String(v || "").toLowerCase()) ? String(v).toLowerCase() : "solid";

function stripMarkup(s) {
  return String(s || "")
    .replace(/:::?[a-zà-ÿ]*\n?/gi, "")
    .replace(/\\\[[\s\S]*?\\\]/g, " [formule] ")
    .replace(/\$\$([\s\S]*?)\$\$/g, " $1 ")
    .replace(/\\\((.+?)\\\)/g, " $1 ")
    .replace(/\$([^$\n]+?)\$/g, " $1 ")
    .replace(/<[^>]+>/g, " ")
    .replace(/[*_`~#>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function wrapText(text, maxChars) {
  const words = stripMarkup(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > maxChars) { if (cur) lines.push(cur); cur = w; }
    else cur = (cur + " " + w).trim();
    if (lines.length >= 5) break;
  }
  if (cur && lines.length < 6) lines.push(cur);
  return lines.slice(0, 6);
}

// ---------- mind map: tidy vertical tree → static SVG ----------
function mindMapExportSVG(spec) {
  const root = spec?.type === "root" ? spec : (spec?.children?.length ? { ...spec, type: "root" } : spec);
  if (!root) return "";
  const NODE_H = 46, GAP_Y = 34, GAP_X = 26, PAD = 24;
  const measure = (n) => {
    const title = String(n?.title || n?.text || "?").slice(0, 40);
    const w = Math.max(110, Math.min(240, title.length * 7.2 + 34));
    const kids = (n?.children || []).map(measure);
    const childrenW = kids.reduce((a, k) => a + k.w, 0) + Math.max(0, kids.length - 1) * GAP_X;
    return { n, w: Math.max(w, childrenW), kids, h: NODE_H };
  };
  const tree = measure(root);
  // assign x positions (center of each subtree)
  const layout = (node, x, y, out) => {
    const cx = x + node.w / 2;
    out.push({ node: node.n, cx, y, w: node.w, h: NODE_H });
    let childX = x;
    const childY = y + NODE_H + GAP_Y;
    for (const k of node.kids) {
      layout(k, childX, childY, out);
      childX += k.w + GAP_X;
    }
  };
  const boxes = [];
  layout(tree, PAD, PAD, boxes);
  // links between children indices of the same node
  const boxByNode = new Map();
  boxes.forEach((b, i) => boxByNode.set(b.node, b));
  const links = [];
  const collectLinks = (n) => {
    (n?.links || []).forEach((l) => {
      const kids = n?.children || [];
      const a = kids[l?.from], b = kids[l?.to];
      if (a && b) links.push({ a, b, label: l?.label, arrow: l?.arrow });
    });
    (n?.children || []).forEach(collectLinks);
  };
  collectLinks(root);

  const W = tree.w + PAD * 2, H = Math.max(...boxes.map((b) => b.y)) + NODE_H + PAD;
  const nodeSVG = (b) => {
    const n = b.node, color = colorOf(n.color), fill = fillAlpha(n.fill), bd = borderStyle(n.border);
    const x = b.cx - b.w / 2, y = b.y;
    const stroke = bd === "none" ? "none" : `${bd === "dashed" ? "3 3" : bd === "dotted" ? "1.5 3" : "0"} ${color}`;
    const isRoot = n.type === "root" || n.type === "frame";
    const rx = isRoot ? 18 : n.type === "leaf" ? 999 : 12;
    const title = String(n.title || "").slice(0, 40);
    return `<g>
      <rect x="${x}" y="${y}" width="${b.w}" height="${b.h}" rx="${rx}" fill="${color}" fill-opacity="${fill}" stroke="${color}" stroke-opacity="0.85" stroke-width="1.4" stroke-dasharray="${stroke}"/>
      <text x="${b.cx}" y="${y + b.h / 2 + 4}" text-anchor="middle" font-family="Segoe UI, system-ui, sans-serif" font-size="12.5" font-weight="${isRoot ? 700 : 600}" fill="#eef1f8">${esc(title)}</text>
    </g>`;
  };
  // parent→child connectors
  const connectors = [];
  const wire = (node) => {
    const parentBox = boxByNode.get(node);
    (node?.children || []).forEach((kid) => {
      const kb = boxByNode.get(kid);
      if (parentBox && kb) {
        const x1 = parentBox.cx, y1 = parentBox.y + NODE_H;
        const x2 = kb.cx, y2 = kb.y;
        connectors.push(`<path d="M ${x1} ${y1} C ${x1} ${(y1 + y2) / 2}, ${x2} ${(y1 + y2) / 2}, ${x2} ${y2}" fill="none" stroke="${colorOf(kid.color, "#8cecff")}" stroke-opacity="0.5" stroke-width="1.3"/>`);
      }
      wire(kid);
    });
  };
  wire(root);
  const linkSVG = links.map((l) => {
    const a = boxByNode.get(l.a), b = boxByNode.get(l.b);
    if (!a || !b) return "";
    const mk = l.arrow === "back" ? 'marker-end="url(#mmBack)"' : l.arrow === "none" ? "" : 'marker-end="url(#mmArrow)"';
    return `<path d="M ${a.cx} ${a.y + NODE_H / 2} C ${a.cx + 40} ${a.y + NODE_H / 2}, ${b.cx - 40} ${b.y + NODE_H / 2}, ${b.cx} ${b.y + NODE_H / 2}" fill="none" stroke="#9a98a6" stroke-width="1" stroke-dasharray="4 3" ${mk}/>` +
      (l.label ? `<text x="${(a.cx + b.cx) / 2}" y="${(a.y + b.y) / 2 - 6}" text-anchor="middle" font-size="10" fill="#9a98a6">${esc(l.label)}</text>` : "");
  }).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="background:#0b0f1a;border-radius:14px">
    <defs>
      <marker id="mmArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#8cecff"/></marker>
      <marker id="mmBack" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#fb7185"/></marker>
    </defs>
    ${connectors.join("")}${linkSVG}${boxes.map(nodeSVG).join("")}
  </svg>`;
}

// ---------- diagram: normalized coords → static SVG ----------
const KIND_SHAPE = {
  box: (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10"/>`,
  circle: (x, y, w, h) => `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}"/>`,
  diamond: (x, y, w, h) => `<polygon points="${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}"/>`,
  pill: (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}"/>`,
  icon: (x, y, w, h) => `<circle cx="${x + w / 2}" cy="${y + h / 2}" r="${Math.min(w, h) / 2}"/>`,
};

function diagramExportSVG(spec) {
  if (!spec?.nodes?.length) return "";
  const W = Number(spec.width) || 1000, H = Number(spec.height) || 640;
  const px = (v, total) => (Number(v) || 0) * total;
  const nodeMap = new Map();
  const nodesSVG = (spec.nodes || []).map((n, i) => {
    const x = px(n.x, W), y = px(n.y, H), w = px(n.w, W), h = px(n.h, H);
    const color = colorOf(n.color), fill = fillAlpha(n.fill), bd = borderStyle(n.border);
    const shape = (KIND_SHAPE[n.kind] || KIND_SHAPE.box)(x, y, w, h)
      .replace("/>", ` fill="${color}" fill-opacity="${fill}" stroke="${color}" stroke-opacity="0.9" stroke-width="1.5" stroke-dasharray="${bd === "dashed" ? "6 4" : bd === "dotted" ? "2 4" : "0"}"/>`);
    nodeMap.set(n.id, { x, y, w, h });
    const lines = [String(n.title || "").slice(0, 60), ...wrapText(n.text || "", 34)];
    const textSVG = lines.slice(0, 6).map((ln, li) =>
      `<text x="${x + w / 2}" y="${y + h / 2 + (li - (Math.min(lines.length, 6) - 1) / 2) * 14 + 4}" text-anchor="middle" font-family="Segoe UI, system-ui, sans-serif" font-size="${li === 0 ? 12.5 : 10.5}" font-weight="${li === 0 ? 700 : 400}" fill="${li === 0 ? "#eef1f8" : "#c9c6d4"}">${esc(ln)}</text>`
    ).join("");
    const tag = n.tag ? `<text x="${x + w - 6}" y="${y + 14}" text-anchor="end" font-family="monospace" font-size="10" font-weight="700" fill="${color}">${esc(n.tag)}</text>` : "";
    return `<g>${shape}${textSVG}${tag}</g>`;
  }).join("");

  const anchor = (n, side) => {
    const cx = n.x + n.w / 2, cy = n.y + n.h / 2;
    if (side === "top") return { x: cx, y: n.y };
    if (side === "bottom") return { x: cx, y: n.y + n.h };
    if (side === "left") return { x: n.x, y: cy };
    return { x: n.x + n.w, y: cy };
  };
  const edgesSVG = (spec.edges || []).map((e) => {
    const a = nodeMap.get(e.from), b = nodeMap.get(e.to);
    if (!a || !b) return "";
    const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 }, bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    const dx = bc.x - ac.x, dy = bc.y - ac.y;
    const aSide = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : (dy > 0 ? "bottom" : "top");
    const bSide = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "left" : "right") : (dy > 0 ? "top" : "bottom");
    const pa = anchor(a, aSide), pb = anchor(b, bSide);
    const style = e.style === "orthogonal" ? "orthogonal" : e.style === "straight" ? "straight" : "curve";
    let d;
    if (style === "straight") d = `M ${pa.x} ${pa.y} L ${pb.x} ${pb.y}`;
    else if (style === "orthogonal") {
      const mx = (pa.x + pb.x) / 2;
      d = `M ${pa.x} ${pa.y} L ${mx} ${pa.y} L ${mx} ${pb.y} L ${pb.x} ${pb.y}`;
    } else {
      const dist = Math.hypot(pb.x - pa.x, pb.y - pa.y);
      const k = Math.min(60, dist * 0.25);
      d = `M ${pa.x} ${pa.y} C ${pa.x + (pb.x - pa.x) * 0.4} ${pa.y + (dy >= 0 ? k : -k)}, ${pa.x + (pb.x - pa.x) * 0.6} ${pb.y + (dy >= 0 ? -k : k)}, ${pb.x} ${pb.y}`;
    }
    const color = colorOf(e.color, "#8cecff");
    const marker = e.arrow === "back" ? "url(#dgBack)" : e.arrow === "none" ? "none" : "url(#dgArrow)";
    const label = e.label ? `<text x="${(pa.x + pb.x) / 2}" y="${(pa.y + pb.y) / 2 - 6}" text-anchor="middle" font-size="10.5" fill="${color}" font-family="Segoe UI, system-ui, sans-serif">${esc(e.label)}</text>` : "";
    return `<path d="${d}" fill="none" stroke="${color}" stroke-width="1.6" stroke-opacity="0.85" marker-end="${marker}"/>${label}`;
  }).join("");

  const labelsSVG = (spec.labels || []).map((l) => {
    const x = px(l.x, W), y = px(l.y, H);
    const color = colorOf(l.color, "#8cecff");
    const banner = l.style === "banner";
    return `<g>
      ${banner ? `<rect x="${x - 60}" y="${y - 14}" width="120" height="26" rx="9" fill="${color}" fill-opacity="0.16" stroke="${color}" stroke-width="1.2"/>` : ""}
      ${l.tag ? `<text x="${x}" y="${y - (banner ? 4 : 12)}" text-anchor="middle" font-family="monospace" font-size="10" font-weight="700" fill="${color}">${esc(l.tag)}</text>` : ""}
      <text x="${x}" y="${y + (banner ? 4 : 2)}" text-anchor="middle" font-family="Segoe UI, system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#eef1f8">${esc(stripMarkup(l.text).slice(0, 60))}</text>
    </g>`;
  }).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="background:#0b0f1a;border-radius:14px">
    <defs>
      <marker id="dgArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#8cecff"/></marker>
      <marker id="dgBack" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#fb7185"/></marker>
    </defs>
    ${edgesSVG}${labelsSVG}${nodesSVG}
  </svg>`;
}

function svgToPng(svgString, maxWidth = 900) {
  return new Promise((resolve, reject) => {
    const m = svgString.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
    const vbW = m ? Number(m[1]) : 1000, vbH = m ? Number(m[2]) : 640;
    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = vbW * scale;
    canvas.height = vbH * scale;
    const img = new Image();
    img.onload = () => {
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve({ dataUrl: canvas.toDataURL("image/png"), width: vbW, height: vbH, pxWidth: canvas.width, pxHeight: canvas.height });
    };
    img.onerror = () => reject(new Error("SVG rasterization failed"));
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgString);
  });
}

// ---------- export DOM ----------
function sectionHTML(title, inner) {
  return `<section class="ex-sec"><h2 class="ex-sec-title">${esc(title)}</h2>${inner}</section>`;
}

async function buildExportDOM(chapter, sel) {
  const subject = sel.subjectName || "";
  const visuals = [];
  const parts = [];

  // header
  parts.push(`<header class="ex-head">
    <div class="ex-kicker">Lumaris · Export du chapitre</div>
    <h1 class="ex-title">${esc(chapter.lesson_name || "Chapitre")}</h1>
    <div class="ex-sub">${esc([subject, chapter.session_date ? `Séance du ${chapter.session_date}` : ""].filter(Boolean).join(" · "))}</div>
  </header>`);

  if (sel.course) {
    const entries = sel.courseEntries || [];
    const body = entries.length
      ? entries.map(({ label, content }) => `<h3 class="ex-day">${esc(label)}</h3><div class="ex-markup">${renderAiMarkup(content)}</div>`).join("")
      : `<p class="ex-empty">Aucun cours généré.</p>`;
    parts.push(sectionHTML("Cours", body));
  }

  if (sel.mindmap) {
    const svg = mindMapExportSVG(parseJSON(chapter.mind_card));
    if (svg) {
      const png = await svgToPng(svg);
      visuals.push(png);
      parts.push(sectionHTML("Carte mentale", `<div class="ex-visual"><img src="${png.dataUrl}" alt="Carte mentale" style="width:100%;max-width:${Math.min(900, png.width)}px"></div>`));
    }
  }

  if (sel.diagram) {
    const svg = diagramExportSVG(parseJSON(chapter.diagram));
    if (svg) {
      const png = await svgToPng(svg);
      visuals.push(png);
      parts.push(sectionHTML("Schéma", `<div class="ex-visual"><img src="${png.dataUrl}" alt="Schéma" style="width:100%;max-width:${Math.min(900, png.width)}px"></div>`));
    }
  }

  if (sel.lexicon) {
    const lex = chapterLexicon(chapter);
    const chunks = [];
    if (lex.definitions.length) {
      chunks.push(`<h3 class="ex-sub2">Définitions</h3><dl class="ex-defs">${lex.definitions.map((d) =>
        `<div class="ex-def"><dt>${renderAiMarkup(String(d.term))} <span class="ex-kind">${esc(d.kind || "definition")}</span></dt><dd>${renderAiMarkup(String(d.definition || ""))}${d.example ? `<div class="ex-ex">Exemple : ${renderAiMarkup(String(d.example))}</div>` : ""}</dd></div>`).join("")}</dl>`);
    }
    if (lex.notions.length || lex.vocabulary.length) {
      chunks.push(`<h3 class="ex-sub2">Notions & vocabulaire</h3><dl class="ex-defs">${[
        ...lex.notions.map((n) => `<div class="ex-def"><dt>${renderAiMarkup(String(n.term))} <span class="ex-kind">notion</span></dt><dd>${n.note ? renderAiMarkup(String(n.note)) : ""}</dd></div>`),
        ...lex.vocabulary.map((v) => `<div class="ex-def"><dt>${renderAiMarkup(String(v.term))} <span class="ex-kind">vocabulaire</span></dt><dd>${v.definition ? renderAiMarkup(String(v.definition)) : ""}</dd></div>`),
      ].join("")}</dl>`);
    }
    if (lex.translations.length) {
      chunks.push(`<h3 class="ex-sub2">Traductions${lex.language ? ` · ${esc(lex.language)}` : ""}</h3><table class="ex-table"><tbody>${lex.translations.map((t) =>
        `<tr><td>${renderAiMarkup(String(t.term))}</td><td class="ex-arrow">→</td><td>${renderAiMarkup(String(t.translation))}</td></tr>`).join("")}</tbody></table>`);
    }
    if (chunks.length) parts.push(sectionHTML("Lexique", chunks.join("")));
  }

  if (sel.activities) {
    const activities = sel.activitiesList || [];
    const body = activities.length
      ? activities.map((a, i) => {
        const title = a?.title || `Activité ${i + 1}`;
        const instruction = a?.instruction || a?.question || "";
        const answer = a?.answer;
        const explanation = a?.explanation || "";
        return `<div class="ex-card">
          <div class="ex-card-head"><span class="ex-card-num">${i + 1}</span><strong>${renderAiMarkup(String(title))}</strong>${a?.component ? `<span class="ex-kind">${esc(a.component)}</span>` : ""}</div>
          ${instruction ? `<div class="ex-markup">${renderAiMarkup(String(instruction))}</div>` : ""}
          ${sel.withAnswers && answer !== undefined ? `<div class="ex-answer"><span class="ex-answer-label">Corrigé</span><pre>${esc(typeof answer === "string" ? answer : JSON.stringify(answer, null, 2))}</pre></div>` : ""}
          ${sel.withAnswers && explanation ? `<div class="ex-expl"><span class="ex-answer-label">Explication</span><div class="ex-markup">${renderAiMarkup(String(explanation))}</div></div>` : ""}
        </div>`;
      }).join("")
      : `<p class="ex-empty">Aucune activité générée.</p>`;
    parts.push(sectionHTML(sel.withAnswers ? "Exercices, tests & QCM" : "Exercices, tests & QCM (sans corrigés)", body));
  }

  if (sel.flashcards) {
    const cards = sel.flashcardsList || [];
    const body = cards.length
      ? `<table class="ex-table ex-cards"><tbody>${cards.map((c, i) => `
        <tr><td class="ex-card-num">${i + 1}</td><td><strong>${renderAiMarkup(String(c.front || c.question || ""))}</strong>${c.hint ? `<div class="ex-hint">${uiIcon("bulb", 12)} ${renderAiMarkup(String(c.hint))}</div>` : ""}</td><td class="ex-card-back">${renderAiMarkup(String(c.back || c.answer || ""))}</td></tr>`).join("")}</tbody></table>`
      : `<p class="ex-empty">Aucune flashcard.</p>`;
    parts.push(sectionHTML("Flashcards", body));
  }

  const el = document.createElement("div");
  el.className = "ex-root";
  el.innerHTML = `
    <style>
      .ex-root { width: 794px; background: #ffffff; color: #1a1d29; font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; padding: 48px 56px; box-sizing: border-box; }
      .ex-head { border-bottom: 2.5px solid #8cecff; padding-bottom: 18px; margin-bottom: 26px; }
      .ex-kicker { font-size: 11px; font-weight: 800; letter-spacing: .14em; text-transform: uppercase; color: #6aa8ff; }
      .ex-title { font-size: 30px; margin: 6px 0 4px; color: #10131f; }
      .ex-sub { font-size: 13px; color: #6b6f80; }
      .ex-sec { margin-bottom: 34px; page-break-inside: auto; }
      .ex-sec-title { font-size: 20px; color: #10131f; border-left: 4px solid #8cecff; padding-left: 12px; margin: 0 0 16px; }
      .ex-day { font-size: 15px; color: #6aa8ff; margin: 18px 0 8px; }
      .ex-sub2 { font-size: 14px; color: #4a4e60; margin: 14px 0 8px; }
      .ex-markup { font-size: 13.5px; line-height: 1.65; color: #2a2e3d; }
      .ex-markup h2, .ex-markup h3, .ex-markup h4, .ex-markup h5 { margin: 14px 0 6px; color: #10131f; }
      .ex-markup p, .ex-markup ul, .ex-markup ol, .ex-markup blockquote { margin: 7px 0; }
      .ex-markup ul, .ex-markup ol { padding-left: 22px; }
      .ex-markup table { border-collapse: collapse; margin: 10px 0; font-size: 12.5px; }
      .ex-markup th, .ex-markup td { border: 1px solid #d8dae4; padding: 5px 10px; }
      .ex-markup th { background: #f2f4fa; }
      .ex-markup pre { background: #f6f7fb; border: 1px solid #e2e4ee; border-radius: 8px; padding: 10px; overflow-x: auto; font-size: 11.5px; }
      .ws-ai-box { margin: 10px 0; padding: 10px 14px; border-radius: 10px; border: 1px solid #e2e4ee; background: #fafbfe; border-left: 3px solid #8cecff; }
      .ws-ai-box-title { font-size: 10px; font-weight: 800; letter-spacing: .12em; text-transform: uppercase; color: #6b6f80; margin-bottom: 5px; }
      .ex-defs { margin: 0; }
      .ex-def { margin: 0 0 10px; padding: 9px 13px; border: 1px solid #e6e8f0; border-radius: 10px; background: #fbfcfe; }
      .ex-def dt { font-weight: 700; font-size: 13px; color: #10131f; margin-bottom: 4px; }
      .ex-def dd { margin: 0; font-size: 12.5px; color: #3c4052; line-height: 1.55; }
      .ex-kind { font-size: 9.5px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: #6aa8ff; background: #eef4ff; border-radius: 999px; padding: 2px 8px; margin-left: 6px; vertical-align: 1px; }
      .ex-ex { margin-top: 5px; padding: 6px 10px; border-left: 3px solid #6ee7a0; background: #f2fbf5; border-radius: 0 8px 8px 0; font-size: 12px; }
      .ex-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
      .ex-table td { border: 1px solid #e6e8f0; padding: 8px 12px; vertical-align: top; }
      .ex-table tr:nth-child(even) td { background: #fafbfe; }
      .ex-arrow { color: #8cecff; font-weight: 700; width: 24px; text-align: center; }
      .ex-cards td { border: none; border-bottom: 1px solid #eef0f6; padding: 10px 8px; }
      .ex-card-back { color: #3c4052; width: 55%; }
      .ex-card { border: 1px solid #e6e8f0; border-radius: 12px; padding: 13px 16px; margin-bottom: 12px; background: #fbfcfe; page-break-inside: avoid; }
      .ex-card-head { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; font-size: 13.5px; }
      .ex-card-num { flex: none; width: 22px; height: 22px; border-radius: 7px; background: #10131f; color: #fff; font-size: 11px; font-weight: 800; display: inline-flex; align-items: center; justify-content: center; }
      .ex-answer, .ex-expl { margin-top: 10px; padding: 10px 13px; border-radius: 9px; background: #f0f7ff; border: 1px solid #d8e6fb; }
      .ex-expl { background: #f6fbf7; border-color: #d9efe2; }
      .ex-answer-label { display: block; font-size: 9.5px; font-weight: 800; letter-spacing: .12em; text-transform: uppercase; color: #6aa8ff; margin-bottom: 5px; }
      .ex-expl .ex-answer-label { color: #3f9e63; }
      .ex-answer pre { margin: 0; font-size: 11.5px; white-space: pre-wrap; word-break: break-word; font-family: Consolas, monospace; color: #1d3a5f; }
      .ex-hint { font-size: 11.5px; color: #7a6f4d; margin-top: 5px; }
      .ex-empty { color: #8a8e9c; font-style: italic; }
      .ex-visual { margin: 6px 0 14px; }
      .ex-visual img { border-radius: 12px; }
      .katex { font-size: 1.02em; }
      .ws-ai-math-block { display: block; text-align: center; margin: 8px 0; }
    </style>
    <div class="ex-content">${parts.join("\n")}</div>
  `;
  return { el, visuals };
}

// ---------- downloads ----------
function triggerDownload(blobOrUrl, filename) {
  const a = document.createElement("a");
  if (typeof blobOrUrl === "string") { a.href = blobOrUrl; }
  else { a.href = URL.createObjectURL(blobOrUrl); }
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { if (a.href.startsWith("blob:")) URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}

const safeName = (s) => String(s || "chapitre").replace(/[^\w\sàâäéèêëïîôùûüç-]/gi, "").trim().replace(/\s+/g, "-").slice(0, 60) || "chapitre";

async function renderCanvas(exportEl) {
  const { html2canvas } = await ensureLibs();
  // let KaTeX + fonts settle
  await document.fonts?.ready;
  await new Promise((r) => setTimeout(r, 350));
  return html2canvas(exportEl, {
    backgroundColor: "#ffffff",
    scale: 2,
    useCORS: true,
    logging: false,
    windowWidth: 794,
  });
}

async function exportPNGJPG(canvas, format, filename) {
  const MAX_H = 15000;
  const chunks = [];
  for (let y = 0; y < canvas.height; y += MAX_H) {
    const h = Math.min(MAX_H, canvas.height - y);
    const c = document.createElement("canvas");
    c.width = canvas.width; c.height = h;
    c.getContext("2d").drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
    chunks.push(c);
  }
  chunks.forEach((c, i) => {
    const suffix = chunks.length > 1 ? `-${i + 1}` : "";
    if (format === "jpg") {
      const url = c.toDataURL("image/jpeg", 0.92);
      triggerDownload(url, filename.replace(/\.[^.]+$/, "") + suffix + ".jpg");
    } else {
      c.toBlob((b) => triggerDownload(b, filename.replace(/\.[^.]+$/, "") + suffix + ".png"), "image/png");
    }
  });
  return chunks.length;
}

async function exportPDF(canvas, filename) {
  const { jsPDF } = await ensureLibs();
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const pageW = 210, pageH = 297, margin = 8;
  const imgW = pageW - margin * 2;
  const pxPerMm = canvas.width / imgW;
  const sliceH = Math.floor((pageH - margin * 2) * pxPerMm);
  let y = 0, first = true;
  while (y < canvas.height) {
    const h = Math.min(sliceH, canvas.height - y);
    const c = document.createElement("canvas");
    c.width = canvas.width; c.height = h;
    c.getContext("2d").drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
    if (!first) pdf.addPage();
    pdf.addImage(c.toDataURL("image/jpeg", 0.9), "JPEG", margin, margin, imgW, h / pxPerMm);
    y += h; first = false;
  }
  pdf.save(filename);
}

// ---------- DOCX ----------
function texOfKatex(el) {
  const ann = el.querySelector?.('annotation[encoding="application/x-tex"]');
  return ann?.textContent?.trim() || el.textContent?.trim() || "";
}

function inlineToDocxRuns(node, D) {
  const runs = [];
  const walk = (n, bold = false, italic = false) => {
    if (n.nodeType === 3) {
      const t = n.textContent || "";
      if (t.trim() || t.includes("\n")) runs.push(new D.TextRun({ text: t, bold, italics: italic }));
      return;
    }
    if (n.nodeType !== 1) return;
    const tag = n.tagName.toLowerCase();
    if (tag === "br") { runs.push(new D.TextRun({ break: 1 })); return; }
    if (tag === "img") {
      const src = n.getAttribute("src") || "";
      if (src.startsWith("data:image/png")) {
        const w = Math.min(600, Number(n.getAttribute("width")) || 600);
        const ratio = n.naturalHeight && n.naturalWidth ? n.naturalHeight / n.naturalWidth : 0.6;
        runs.push(new D.ImageRun({ data: src, transformation: { width: w, height: Math.round(w * ratio) }, type: "png" }));
      }
      return;
    }
    if (tag === "input") { runs.push(new D.TextRun({ text: n.checked ? "[x] " : "[ ] ", bold, italics: italic })); return; }
    if (tag === "math" || (n.getAttribute?.("encoding") === "application/x-tex")) return; // handled via katex wrapper
    if (tag === "annotation") return;
    if (n.classList?.contains("katex") || n.classList?.contains("ws-ai-math") || n.classList?.contains("ws-ai-math-block")) {
      const tex = texOfKatex(n);
      if (tex) runs.push(new D.TextRun({ text: (n.classList.contains("ws-ai-math-block") ? "\\[" : "\\(") + tex + (n.classList.contains("ws-ai-math-block") ? "\\]" : "\\)"), italics: true, font: "Cambria Math" }));
      return;
    }
    const b = bold || ["strong", "b"].includes(tag);
    const i = italic || ["em", "i", "u", "del", "mark", "code", "span"].includes(tag);
    n.childNodes.forEach((c) => walk(c, b, i));
  };
  node.childNodes.forEach((c) => walk(c));
  return runs.length ? runs : [new D.TextRun({ text: "", bold, italics: italic })];
}

function blockToDocx(el, D) {
  const out = [];
  const tag = el.tagName?.toLowerCase();
  if (!tag) return out;
  if (/^h[1-6]$/.test(tag)) {
    const level = Math.min(6, Math.max(1, Number(tag[1])));
    out.push(new D.Paragraph({
      heading: D.HeadingLevel[`HEADING_${level}`] || D.HeadingLevel.HEADING_1,
      children: inlineToDocxRuns(el, D),
      spacing: { before: 240, after: 120 },
    }));
    return out;
  }
  if (tag === "p" || tag === "blockquote") {
    out.push(new D.Paragraph({
      children: inlineToDocxRuns(el, D),
      indent: tag === "blockquote" ? { left: 360 } : undefined,
      spacing: { after: 120 },
    }));
    return out;
  }
  if (tag === "hr") {
    out.push(new D.Paragraph({ border: { bottom: { style: D.BorderStyle.SINGLE, size: 6, color: "8cecff" } }, spacing: { before: 120, after: 120 } }));
    return out;
  }
  if (tag === "ul" || tag === "ol") {
    el.querySelectorAll(":scope > li").forEach((li, idx) => {
      const marker = tag === "ul" ? "•  " : `${idx + 1}.  `;
      out.push(new D.Paragraph({
        children: [new D.TextRun({ text: marker }), ...inlineToDocxRuns(li, D)],
        indent: { left: 360 },
        spacing: { after: 60 },
      }));
    });
    return out;
  }
  if (tag === "table") {
    const rows = [];
    el.querySelectorAll("tr").forEach((tr) => {
      const cells = [];
      tr.querySelectorAll(":scope > th, :scope > td").forEach((cell) => {
        cells.push(new D.TableCell({
          children: [new D.Paragraph({ children: inlineToDocxRuns(cell, D) })],
        }));
      });
      if (cells.length) rows.push(new D.TableRow({ children: cells }));
    });
    if (rows.length) {
      out.push(new D.Table({ width: { size: 100, type: D.WidthType.PERCENTAGE }, rows }));
      out.push(new D.Paragraph({ text: "", spacing: { after: 120 } }));
    }
    return out;
  }
  if (tag === "pre") {
    out.push(new D.Paragraph({
      children: [new D.TextRun({ text: el.textContent || "", font: "Consolas" })],
      shading: { fill: "F4F5FA" },
      spacing: { after: 120 },
    }));
    return out;
  }
  if (tag === "img") {
    const src = el.getAttribute("src") || "";
    if (src.startsWith("data:image/png")) {
      const w = 600;
      const ratio = el.naturalHeight && el.naturalWidth ? el.naturalHeight / el.naturalWidth : 0.6;
      out.push(new D.Paragraph({
        children: [new D.ImageRun({ data: src, transformation: { width: w, height: Math.round(w * ratio) }, type: "png" })],
        alignment: D.AlignmentType.CENTER,
        spacing: { after: 200 },
      }));
    }
    return out;
  }
  if (["script", "style", "noscript", "svg", "math", "annotation"].includes(tag)) return out;
  if (tag === "li") {
    out.push(new D.Paragraph({ children: inlineToDocxRuns(el, D), indent: { left: 360 }, spacing: { after: 60 } }));
    return out;
  }
  // container (div, section, dl, details…) → recurse
  el.childNodes.forEach((c) => {
    if (c.nodeType === 1) out.push(...blockToDocx(c, D));
    else if (c.nodeType === 3 && c.textContent.trim()) {
      out.push(new D.Paragraph({ children: [new D.TextRun({ text: c.textContent.trim() })], spacing: { after: 100 } }));
    }
  });
  return out;
}

async function exportDOCX(exportEl, filename) {
  const D = await ensureDocx();
  // clone so KaTeX MathML cleanup doesn't touch the live DOM
  const clone = exportEl.querySelector(".ex-content").cloneNode(true);
  clone.querySelectorAll(".katex, .ws-ai-math, .ws-ai-math-block").forEach((el) => {
    const tex = texOfKatex(el);
    el.replaceWith(document.createTextNode((el.classList.contains("ws-ai-math-block") ? "\\[" : "\\(") + tex + (el.classList.contains("ws-ai-math-block") ? "\\]" : "\\)")));
  });
  const children = [];
  clone.childNodes.forEach((c) => {
    if (c.nodeType === 1) children.push(...blockToDocx(c, D));
    else if (c.nodeType === 3 && c.textContent.trim()) children.push(new D.Paragraph({ children: [new D.TextRun({ text: c.textContent.trim() })] }));
  });
  const doc = new D.Document({
    creator: "Lumaris",
    title: filename.replace(/\.[^.]+$/, ""),
    styles: { default: { document: { run: { font: "Calibri", size: 22 } } } },
    sections: [{ children }],
  });
  const blob = await D.Packer.toBlob(doc);
  triggerDownload(blob, filename);
}

// ---------- modal ----------
export function openChapterExport(chapter, ctx = {}) {
  const activities = parseJSON(chapter.tests)?.activities;
  const activityList = Array.isArray(activities) ? activities : [];
  const flashcards = parseJSON(chapter.flashcards)?.cards;
  const cardList = Array.isArray(flashcards) ? flashcards : [];
  const lex = chapterLexicon(chapter);
  const courseEntries = ctx.courseEntries || [];

  const options = [
    { key: "course", label: "Cours", count: courseEntries.length, checked: courseEntries.length > 0 },
    { key: "mindmap", label: "Carte mentale", count: parseJSON(chapter.mind_card) ? 1 : 0, checked: !!parseJSON(chapter.mind_card) },
    { key: "diagram", label: "Schéma", count: parseJSON(chapter.diagram) ? 1 : 0, checked: !!parseJSON(chapter.diagram) },
    { key: "lexicon", label: "Lexique", count: lex.total, checked: lex.total > 0 },
    { key: "activities", label: "Exercices, tests & QCM", count: activityList.length, checked: activityList.length > 0 },
    { key: "flashcards", label: "Flashcards", count: cardList.length, checked: cardList.length > 0 },
  ];

  const root = document.getElementById("modalRoot");
  root.hidden = false;
  const title = `Exporter — ${chapter.lesson_name || "chapitre"}`;
  root.innerHTML = `
    <div class="ws-modal-backdrop">
      <div class="ws-modal ce-modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="ws-modal-head"><h2>${esc(title)}</h2><button class="ws-icon-btn" type="button" data-close>${uiIcon("x", 13)}</button></div>
        <div class="ws-modal-body">
          <div class="ce-group-label">Contenu à exporter</div>
          <div class="ce-options">
            ${options.map((o) => `
              <label class="ce-option ${o.count ? "" : "ce-option-empty"}">
                <input type="checkbox" data-opt="${o.key}" ${o.checked && o.count ? "checked" : ""} ${o.count ? "" : "disabled"}>
                <span class="ce-check"></span>
                <span class="ce-option-text"><strong>${esc(o.label)}</strong><small>${o.count ? `${o.count} élément${o.count > 1 ? "s" : ""}` : "non généré"}</small></span>
              </label>`).join("")}
          </div>
          <div class="ce-group-label">Options</div>
          <label class="ce-option ce-option-inline" id="ce-answers-row">
            <input type="checkbox" data-opt="withAnswers" checked>
            <span class="ce-check"></span>
            <span class="ce-option-text"><strong>Inclure les corrigés</strong><small>Réponses et explications des exercices</small></span>
          </label>
          <div class="ce-group-label">Format</div>
          <div class="ce-formats">
            ${["png", "jpg", "pdf", "docx"].map((f, i) => `<button class="ce-format ${i === 2 ? "active" : ""}" type="button" data-format="${f}">${f.toUpperCase()}</button>`).join("")}
          </div>
          <p class="ce-note">Le fichier est généré entièrement dans le navigateur — rien n'est envoyé ni stocké côté serveur.</p>
        </div>
        <div class="ws-modal-foot">
          <button class="ws-btn ws-btn-ghost" type="button" data-close>Annuler</button>
          <button class="ws-btn ws-btn-primary" type="button" data-go>${uiIcon("download", 14)} Télécharger</button>
        </div>
      </div>
    </div>`;
  const close = () => { root.hidden = true; root.innerHTML = ""; };
  root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
  root.querySelector(".ws-modal-backdrop").addEventListener("click", (e) => { if (e.target.classList.contains("ws-modal-backdrop")) close(); });
  root.querySelectorAll("[data-format]").forEach((b) => b.addEventListener("click", () => {
    root.querySelectorAll("[data-format]").forEach((x) => x.classList.toggle("active", x === b));
  }));
  root.querySelector("[data-opt='activities']")?.addEventListener("change", (e) => {
    const row = root.querySelector("#ce-answers-row");
    if (row) row.style.opacity = e.target.checked ? "" : ".45";
  });

  root.querySelector("[data-go]")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const sel = {};
    root.querySelectorAll("[data-opt]").forEach((inp) => { sel[inp.dataset.opt] = inp.checked; });
    if (!["course", "mindmap", "diagram", "lexicon", "activities", "flashcards"].some((k) => sel[k])) {
      ctx.toast?.("Sélectionne au moins un contenu à exporter.");
      return;
    }
    const format = root.querySelector(".ce-format.active")?.dataset.format || "pdf";
    const answersRow = root.querySelector("[data-opt='withAnswers']");
    sel.withAnswers = !!answersRow?.checked && !!sel.activities;
    sel.subjectName = ctx.subjectName || "";
    sel.courseEntries = courseEntries;
    sel.activitiesList = activityList;
    sel.flashcardsList = cardList;

    btn.disabled = true;
    const old = btn.textContent;
    btn.textContent = "Génération…";
    const holder = document.createElement("div");
    holder.style.cssText = "position:absolute;left:-10000px;top:0;pointer-events:none;";
    document.body.appendChild(holder);
    try {
      const { el } = await buildExportDOM(chapter, sel);
      holder.appendChild(el);
      // wait for KaTeX render of math inside export
      await new Promise((r) => setTimeout(r, 600));
      const canvas = await renderCanvas(el);
      const filename = `${safeName(chapter.lesson_name)}.${format === "docx" ? "docx" : format}`;
      if (format === "docx") await exportDOCX(el, filename);
      else if (format === "pdf") await exportPDF(canvas, filename);
      else await exportPNGJPG(canvas, format, filename);
      ctx.toast?.(`Export ${format.toUpperCase()} téléchargé`);
      close();
    } catch (err) {
      ctx.toast?.(`Export impossible : ${err.message || err}`);
    } finally {
      holder.remove();
      btn.disabled = false;
      btn.textContent = old;
    }
  });
}
