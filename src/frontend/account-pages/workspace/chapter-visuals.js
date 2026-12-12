// Chapter visuals — mind map (mind_card JSON) + animated diagram (diagram JSON).
// Both are stored as JSON text on chapters.mind_card / chapters.diagram.
// Rendered with DOM/SVG (never images); inner text uses the course markup
// contract via renderAiMarkup (markdown, ::: encadrés, LaTeX).

import { renderAiMarkup } from "./ai-markup.js";
import { icon as uiIcon } from "/lib/ui-icons.js";

let api = null;
export function setVisualsApi(apis) { api = apis; }

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const PALETTE = {
  cyan: "#8cecff", violet: "#a78bfa", blue: "#6aa8ff", green: "#6ee7a0",
  orange: "#fb923c", pink: "#f472b6", gray: "#9a98a6", red: "#fb7185",
  yellow: "#facc15", teal: "#2dd4bf",
};

function colorOf(v, fallback = "#8cecff") {
  const s = String(v || "").trim();
  if (!s) return fallback;
  if (s.startsWith("#")) return s;
  return PALETTE[s.toLowerCase()] || fallback;
}

function fillOf(v) {
  const s = String(v || "soft").toLowerCase();
  return s === "solid" ? 0.22 : s === "none" ? 0.05 : 0.12;
}

function borderOf(v) {
  const s = String(v || "solid").toLowerCase();
  return ["dashed", "dotted", "none"].includes(s) ? s : "solid";
}

function parseJSONField(v, fallback = null) {
  if (v == null || v === "") return fallback;
  if (typeof v === "object") return v;
  try { return JSON.parse(v); } catch { return fallback; }
}

// ---------- modal helper (same shell as chapter-tools) ----------
function openVisualModal({ title, body, wide = true }) {
  const root = document.getElementById("modalRoot");
  root.hidden = false;
  root.innerHTML = `
    <div class="ws-modal-backdrop">
      <div class="ws-modal ws-modal-full cv-modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="ws-modal-head"><h2>${esc(title)}</h2><button class="ws-icon-btn" type="button" data-close>${uiIcon("x", 13)}</button></div>
        <div class="ws-modal-body cv-body">${body}</div>
      </div>
    </div>`;
  const close = () => { root.hidden = true; root.innerHTML = ""; };
  root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
  root.querySelector(".ws-modal-backdrop").addEventListener("click", (e) => { if (e.target.classList.contains("ws-modal-backdrop")) close(); });
  return { close, el: root.querySelector(".cv-modal") };
}

// ---------- mind map ----------

const MM_NODE_W = 190;
const MM_RING_STEP = 110; // pas radial minimal entre deux anneaux
const MM_RING_GAP = 36;   // marge verticale minimale entre nœuds d'anneaux voisins
const MM_NODE_GAP = 34;   // marge horizontale entre nœuds d'un même anneau

function mmNodeColor(n) { return colorOf(n?.color, n?.type === "root" ? "#8cecff" : "#7a7cff"); }

// Estimation de la hauteur rendue d'un nœud : le layout radial est calculé
// AVANT le rendu, donc on approxime à partir du contenu (titre + texte +
// puces de liens). Sert à espacer les anneaux et dimensionner le canvas —
// sans ça les nœuds hauts débordent et se chevauchent.
function mmEstHeight(n) {
  const title = String(n?.title || "");
  const text = String(n?.text || "").replace(/[#*`>_~[\]()\\|:-]/g, " ");
  const links = Array.isArray(n?.links) ? n.links : [];
  let h = 18; // padding vertical
  if (title.trim()) h += Math.min(3, Math.ceil(title.trim().length / 26)) * 15 + 3;
  if (text.trim()) h += Math.min(16, Math.ceil(text.trim().length / 30)) * 15.5 + 6;
  if (links.length) h += Math.min(4, Math.ceil(links.length / 2)) * 19 + 8;
  return Math.min(h, 260);
}

// Nombre de feuilles d'un sous-arbre — pilote le partage angulaire.
function mmLeafCount(node) {
  const kids = Array.isArray(node?.children) ? node.children : [];
  if (!kids.length) return 1;
  return kids.reduce((s, k) => s + mmLeafCount(k), 0);
}

// Layout radial : la racine est au centre, chaque sous-arbre occupe un
// secteur angulaire proportionnel à son nombre de feuilles — le parent est
// toujours « au-dessus » (angulairement centré sur) ses enfants.
// Retourne pos: Map<path,{x,y,node,depth,angle}> en px + dims du canvas.
function mmRadialPositions(spec) {
  const byDepth = new Map(); // depth -> [{path, angle}]
  const pos = new Map();
  const walk = (node, depth, path, a0, a1) => {
    const angle = (a0 + a1) / 2;
    pos.set(path, { node, depth, angle });
    if (!byDepth.has(depth)) byDepth.set(depth, []);
    byDepth.get(depth).push({ path, angle });
    const kids = Array.isArray(node?.children) ? node.children : [];
    if (!kids.length || a1 - a0 <= 0) return;
    const total = kids.reduce((s, k) => s + mmLeafCount(k), 0) || 1;
    const span = a1 - a0;
    const gap = Math.min(span * 0.04, span / Math.max(kids.length * 3, 1));
    const usable = Math.max(span - gap * (kids.length - 1), span * 0.5);
    let cur = a0;
    kids.forEach((k, i) => {
      const share = usable * (mmLeafCount(k) / total);
      walk(k, depth + 1, `${path}.${i}`, cur, cur + share);
      cur += share + gap;
    });
  };
  walk(spec, 0, "0", -Math.PI / 2, Math.PI * 1.5);

  // Rayon de chaque anneau : assez grand pour que les nœuds voisins d'un
  // même anneau ne se chevauchent pas (distance à vol d'oiseau ≥ largeur
  // nœud + marge), et toujours ≥ anneau précédent + pas radial.
  const maxDepth = Math.max(0, ...byDepth.keys());
  // Hauteur estimée max par anneau — le pas radial doit dégager la somme des
  // demi-hauteurs des nœuds des deux anneaux, sinon ils se chevauchent.
  const maxH = new Map();
  for (const p of pos.values()) {
    const h = mmEstHeight(p.node);
    maxH.set(p.depth, Math.max(maxH.get(p.depth) || 0, h));
  }
  const radius = [0];
  for (let d = 1; d <= maxDepth; d++) {
    const nodes = [...(byDepth.get(d) || [])].sort((a, b) => a.angle - b.angle);
    let need = 0;
    if (nodes.length > 1) {
      for (let i = 0; i < nodes.length; i++) {
        const a1 = nodes[i].angle;
        const a2 = i + 1 < nodes.length ? nodes[i + 1].angle : nodes[0].angle + Math.PI * 2;
        const dth = Math.max(a2 - a1, 1e-4);
        need = Math.max(need, (MM_NODE_W + MM_NODE_GAP) / (2 * Math.sin(dth / 2)));
      }
    }
    const ringNeed = (maxH.get(d - 1) || 0) / 2 + (maxH.get(d) || 0) / 2 + MM_RING_GAP;
    radius[d] = Math.max(need, (radius[d - 1] || 0) + Math.max(MM_RING_STEP, ringNeed));
  }
  const maxR = radius[maxDepth] || 0;
  // Marge du canvas = moitié de la plus grande emprise d'un nœud (largeur ou
  // hauteur estimée) + padding — sinon les nœuds des bords dépassent.
  const maxHalf = Math.max(MM_NODE_W, ...[...pos.values()].map((p) => mmEstHeight(p.node))) / 2;
  const size = Math.ceil(2 * (maxR + maxHalf + 60));
  const c = size / 2;
  for (const [path, p] of pos) {
    const r = radius[p.depth] || 0;
    p.x = c + r * Math.cos(p.angle);
    p.y = c + r * Math.sin(p.angle);
  }
  return { pos, size };
}

export function mindMapSVG(spec) {
  if (!spec || typeof spec !== "object") return "";
  const { pos, size } = mmRadialPositions(spec);

  // Node elements — left/top = centre du nœud ; `translate: -50% -50%`
  // (propriété CSS indépendante) centre la boîte quelle que soit sa hauteur,
  // sans entrer en conflit avec l'animation d'entrée (transform).
  const nodesHTML = [...pos.entries()].map(([path, p]) => {
    const n = p.node;
    const kids = Array.isArray(n?.children) ? n.children : [];
    const links = Array.isArray(n?.links) ? n.links : [];
    const linkChips = links.map((l) => {
      const ft = kids[l?.from]?.title || `#${l?.from}`;
      const tt = kids[l?.to]?.title || `#${l?.to}`;
      const arrow = { back: "⇠", both: "⇄", none: "—" }[l?.arrow] || "→";
      return `<span class="cv-mm-link">${arrow} ${esc(l?.label || `${ft} → ${tt}`)}</span>`;
    }).join("");
    const color = mmNodeColor(n);
    const border = borderOf(n?.border);
    const borderCss = border === "none" ? "none" : `${border === "dashed" ? "2px dashed" : border === "dotted" ? "2px dotted" : "1.5px solid"} ${color}`;
    const isLeaf = n?.type === "leaf";
    const sizeCss = isLeaf ? "width:auto;min-width:110px;max-width:280px;" : `width:${MM_NODE_W}px;`;
    return `
      <div class="cv-mm-node cv-mm-${esc(n?.type || "node")}" data-path="${path}"
           style="left:${p.x.toFixed(1)}px;top:${p.y.toFixed(1)}px;${sizeCss}--c:${color};--f:${fillOf(n?.fill)};border:${borderCss};animation-delay:${Math.min(p.depth * 90, 900)}ms">
        ${n?.title ? `<div class="cv-mm-title">${esc(n.title)}</div>` : ""}
        ${n?.text ? `<div class="cv-mm-text">${renderAiMarkup(String(n.text))}</div>` : ""}
        ${linkChips ? `<div class="cv-mm-links">${linkChips}</div>` : ""}
      </div>`;
  }).join("");

  // Edges: tree edges + cross links, drawn after layout via measured rects.
  const edges = [];
  const collect = (node, depth, path) => {
    const kids = Array.isArray(node?.children) ? node.children : [];
    kids.forEach((k, i) => {
      const kp = `${path}.${i}`;
      if (pos.has(path) && pos.has(kp)) edges.push({ kind: "tree", from: path, to: kp });
      collect(k, depth + 1, kp);
    });
    const selfLinks = Array.isArray(node?.links) ? node.links : [];
    selfLinks.forEach((l) => {
      const fp = `${path}.${l?.from}`, tp = `${path}.${l?.to}`;
      if (pos.has(fp) && pos.has(tp)) edges.push({ kind: "link", from: fp, to: tp, label: l?.label, arrow: l?.arrow });
    });
  };
  collect(spec, 0, "0");

  return `
    <div class="cv-mm-canvas" style="width:${size}px;height:${size}px">
      <svg class="cv-mm-edges" width="${size}" height="${size}"></svg>
      ${nodesHTML}
      <script type="application/json" class="cv-mm-data">${JSON.stringify({ edges, pos: Object.fromEntries([...pos.entries()].map(([k, v]) => [k, { x: v.x, y: v.y }])) }).replace(/</g, "\\u003c")}</script>
    </div>`;
}

// Draw connectors once nodes are laid out (called after insertion).
export function drawMindMapEdges(container) {
  container.querySelectorAll(".cv-mm-canvas").forEach((canvas) => {
    const svg = canvas.querySelector(".cv-mm-edges");
    const dataEl = canvas.querySelector(".cv-mm-data");
    if (!svg || !dataEl) return;

    const paint = () => {
      const W = canvas.offsetWidth || Number(svg.getAttribute("width")) || 800;
      const H = canvas.offsetHeight || Number(svg.getAttribute("height")) || 800;
      svg.setAttribute("width", String(W));
      svg.setAttribute("height", String(H));

      let data;
      try { data = JSON.parse(dataEl.textContent); } catch { return; }
      const nodeEl = (path) => canvas.querySelector(`[data-path="${path}"]`);
      // Centre du nœud + point où le rayon centre→cible sort du rectangle :
      // les traits partent et arrivent radialement, faciles à suivre.
      const geom = (el, tx, ty) => {
        const r = el.getBoundingClientRect();
        const c = canvas.getBoundingClientRect();
        const cx = r.left - c.left + r.width / 2;
        const cy = r.top - c.top + r.height / 2;
        if (tx == null) return { x: cx, y: cy, cx, cy };
        const dx = tx - cx, dy = ty - cy;
        const sx = (r.width / 2) / Math.max(Math.abs(dx), 1e-6);
        const sy = (r.height / 2) / Math.max(Math.abs(dy), 1e-6);
        const s = Math.min(sx, sy);
        return { x: cx + dx * s, y: cy + dy * s, cx, cy };
      };
      const paths = [];
      for (const e of data.edges || []) {
        const a = nodeEl(e.from), b = nodeEl(e.to);
        if (!a || !b) continue;
        const ca = geom(a), cb = geom(b);
        const pa = geom(a, cb.cx, cb.cy), pb = geom(b, ca.cx, ca.cy);
        const dx = cb.cx - ca.cx, dy = cb.cy - ca.cy;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len, uy = dy / len;
        const k = Math.min(70, len * 0.25);
        const d = `M ${pa.x.toFixed(1)} ${pa.y.toFixed(1)} C ${(pa.x + ux * k).toFixed(1)} ${(pa.y + uy * k).toFixed(1)}, ${(pb.x - ux * k).toFixed(1)} ${(pb.y - uy * k).toFixed(1)}, ${pb.x.toFixed(1)} ${pb.y.toFixed(1)}`;
        const isLink = e.kind === "link";
        paths.push(`<path d="${d}" class="cv-mm-edge ${isLink ? "is-link" : ""}" marker-end="url(#cvArrow${isLink ? "L" : ""})" ${e.arrow === "back" || e.arrow === "both" ? `marker-start="url(#cvArrowB${isLink ? "L" : ""})"` : ""}/>`);
        if (isLink && e.label) {
          const mx = (pa.x + pb.x) / 2, myy = (pa.y + pb.y) / 2 - 8;
          paths.push(`<text x="${mx.toFixed(1)}" y="${myy.toFixed(1)}" class="cv-mm-edge-label" text-anchor="middle">${esc(e.label)}</text>`);
        }
      }
      svg.innerHTML = `
      <defs>
        <marker id="cvArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#8cecff" opacity=".8"/></marker>
        <marker id="cvArrowB" viewBox="0 0 10 10" refX="2" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M10 0L0 5L10 10z" fill="#a78bfa" opacity=".8"/></marker>
        <marker id="cvArrowL" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#fb923c" opacity=".8"/></marker>
        <marker id="cvArrowBL" viewBox="0 0 10 10" refX="2" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M10 0L0 5L10 10z" fill="#fb923c" opacity=".8"/></marker>
      </defs>
      ${paths.join("")}`;
    };

    paint();

    // KaTeX / polices changent la hauteur des nœuds après le premier rendu :
    // on re-mesure et re-dessine les traits à chaque resize (debounce rAF).
    if (!canvas.dataset.mmObserved && typeof ResizeObserver !== "undefined") {
      canvas.dataset.mmObserved = "1";
      let raf = 0;
      const ro = new ResizeObserver(() => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => { if (canvas.isConnected) paint(); });
      });
      canvas.querySelectorAll(".cv-mm-node").forEach((n) => ro.observe(n));
      canvas.addEventListener("DOMNodeRemoved", () => ro.disconnect(), { once: true });
    }
  });
}

export function openMindMap(chapter) {
  const spec = parseJSONField(chapter?.mind_card);
  if (!spec) { api?.toast?.("Pas encore de carte mentale — génère d'abord le cours."); return; }
  const m = openVisualModal({
    title: `Carte mentale — ${chapter.lesson_name || "chapitre"}`,
    body: `<div class="cv-scroll"><div class="cv-mm-wrap">${mindMapSVG(spec)}</div></div>`,
  });
  requestAnimationFrame(() => drawMindMapEdges(m.el));
  // Les nœuds ont une animation d'entrée (delai jusqu'à ~1,3 s) : un second
  // passage replace les ancres une fois les nœuds stabilisés.
  setTimeout(() => { if (m.el.isConnected) drawMindMapEdges(m.el); }, 1400);
}

// ---------- animated diagram ----------

const KIND_SHAPE = {
  box: (x, y, w, h, r = 14) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/>`,
  circle: (x, y, w, h) => `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}"/>`,
  diamond: (x, y, w, h) => `<polygon points="${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}"/>`,
  pill: (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}"/>`,
  // Scientific apparatus — drawn as stroked SVG paths (fill stays subtle).
  atom: (x, y, w, h) => `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}"/>`,
  tube: (x, y, w, h) => {
    const r = Math.max(6, Math.min(w / 2 - 5, (w * 0.42)));
    const bot = y + h - r - 2;
    return `<path d="M ${x + 6} ${y + 2} H ${x + w - 6} V ${bot} A ${r} ${r} 0 0 1 ${x + 6} ${bot} Z"/>`;
  },
  beaker: (x, y, w, h) => `<path d="M ${x + 6} ${y + 6} H ${x + w - 6} V ${y + h - 6} Q ${x + w - 6} ${y + h - 1} ${x + w - 11} ${y + h - 1} H ${x + 11} Q ${x + 6} ${y + h - 1} ${x + 6} ${y + h - 6} Z"/>`,
  flask: (x, y, w, h) => {
    const cx = x + w / 2, nw = w * 0.3, ny = y + h * 0.3;
    return `<path d="M ${cx - nw / 2} ${y} H ${cx + nw / 2} V ${ny} L ${x + w - 7} ${y + h - 5} Q ${x + w - 7} ${y + h} ${x + w - 12} ${y + h} H ${x + 12} Q ${x + 7} ${y + h} ${x + 7} ${y + h - 5} L ${cx - nw / 2} ${ny} Z"/>`;
  },
};

const KIND_ICON = {
  book: () => uiIcon("book", 18), bolt: () => uiIcon("zap", 18), target: () => uiIcon("target", 18),
  clock: () => uiIcon("timer", 18), users: () => uiIcon("users", 18),
  warning: () => uiIcon("warning", 18), check: () => uiIcon("check", 18), star: () => uiIcon("star", 18),
  brain: () => uiIcon("brain", 18), link: () => uiIcon("link", 18),
  flask: () => uiIcon("flask", 18), microscope: () => uiIcon("microscope", 18), dna: () => uiIcon("dna", 18),
  magnet: () => uiIcon("magnet", 18), atom: () => uiIcon("atom", 18),
};

export function diagramHTML(spec) {
  if (!spec || typeof spec !== "object") return "";
  const W = Math.min(2400, Math.max(400, Number(spec.width) || 1000));
  const H = Math.min(1800, Math.max(300, Number(spec.height) || 640));
  const nodes = Array.isArray(spec.nodes) ? spec.nodes : [];
  const edges = Array.isArray(spec.edges) ? spec.edges : [];
  const labels = Array.isArray(spec.labels) ? spec.labels : [];
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  // Specs are meant to be 0–1 fractions, but the AI sometimes emits
  // percentages (50.125 = 50%) or stray huge values — normalize to 0–1 so
  // SVG paths never contain absurd coordinates.
  const unit = (v) => {
    let n = Number(v);
    if (!Number.isFinite(n)) return 0;
    if (n > 1.5) n = n / 100;
    return Math.min(1, Math.max(0, n));
  };
  const px = (v) => `${unit(v) * 100}%`;
  const pxn = (v, dim) => unit(v) * dim;

  // Node anchors for edges (center of each side)
  const anchor = (n, side) => {
    const x = pxn(n.x, W) + pxn(n.w, W) / 2;
    const y = pxn(n.y, H) + pxn(n.h, H) / 2;
    const hw = pxn(n.w, W) / 2, hh = pxn(n.h, H) / 2;
    switch (side) {
      case "top": return { x, y: y - hh };
      case "bottom": return { x, y: y + hh };
      case "left": return { x: x - hw, y };
      case "right": return { x: x + hw, y };
      default: return { x, y };
    }
  };

  const nodesHTML = nodes.map((n, i) => {
    const color = colorOf(n.color, "#8cecff");
    const fill = fillOf(n.fill);
    const border = borderOf(n.border);
    const borderCss = border === "none" ? "none" : `${border === "dashed" ? "2px dashed" : border === "dotted" ? "2px dotted" : "1.5px solid"} ${color}`;
    const kind = KIND_SHAPE[n.kind] ? n.kind : "box";
    const x = pxn(n.x, W), y = pxn(n.y, H), w = pxn(n.w, W), h = pxn(n.h, H);
    const shape = (KIND_SHAPE[kind] || KIND_SHAPE.box)(x, y, w, h);
    const icon = n.icon && KIND_ICON[n.icon] ? KIND_ICON[n.icon]() : "";
    const tag = n.tag ? `<span class="cv-diag-tag">${esc(n.tag)}</span>` : "";
    return `
      <g class="cv-diag-node" style="animation-delay:${i * 120}ms">
        <g class="cv-diag-shape" style="--c:${color};--f:${fill}">
          ${shape.replace("/>", ` fill="${color}" fill-opacity="${fill}" stroke="${color}" stroke-opacity="${border === "none" ? 0 : 0.9}" stroke-width="1.6" stroke-dasharray="${border === "dashed" ? "6 4" : border === "dotted" ? "2 4" : "0"}"/>`)}
        </g>
        <foreignObject x="${x + 6}" y="${y + 6}" width="${Math.max(10, w - 12)}" height="${Math.max(10, h - 12)}">
          <div xmlns="http://www.w3.org/1999/xhtml" class="cv-diag-node-text">
            ${icon ? `<div class="cv-diag-icon">${icon}</div>` : ""}
            ${n.title ? `<div class="cv-diag-title">${esc(n.title)}</div>` : ""}
            ${n.text ? `<div class="cv-diag-body">${renderAiMarkup(String(n.text))}</div>` : ""}
          </div>
        </foreignObject>
        ${tag ? `<text x="${x + w - 4}" y="${y + 16}" class="cv-diag-tagpos" text-anchor="end">${esc(n.tag)}</text>` : ""}
      </g>`;
  }).join("");

  const edgesHTML = edges.map((e, i) => {
    const a = nodeMap.get(e.from), b = nodeMap.get(e.to);
    if (!a || !b) return "";
    // Pick sides by relative position
    const ac = anchor(a, "center"), bc = anchor(b, "center");
    const dx = bc.x - ac.x, dy = bc.y - ac.y;
    const aSide = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : (dy > 0 ? "bottom" : "top");
    const bSide = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "left" : "right") : (dy > 0 ? "top" : "bottom");
    const pa = anchor(a, aSide === "center" ? "right" : aSide);
    const pb = anchor(b, bSide === "center" ? "left" : bSide);
    const style = e.style === "orthogonal" ? "orthogonal" : e.style === "straight" ? "straight" : "curve";
    let d;
    if (style === "straight") d = `M ${pa.x} ${pa.y} L ${pb.x} ${pb.y}`;
    else if (style === "orthogonal") {
      const mx = (pa.x + pb.x) / 2;
      d = `M ${pa.x} ${pa.y} L ${mx} ${pa.y} L ${mx} ${pb.y} L ${pb.x} ${pb.y}`;
    } else {
      const dist = Math.hypot(pb.x - pa.x, pb.y - pa.y);
      const k = Math.min(60, dist * 0.25);
      const c1 = { x: pa.x + (pb.x - pa.x) * 0.4, y: pa.y + (dy >= 0 ? k : -k) };
      const c2 = { x: pa.x + (pb.x - pa.x) * 0.6, y: pb.y + (dy >= 0 ? -k : k) };
      d = `M ${pa.x} ${pa.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${pb.x} ${pb.y}`;
    }
    const color = colorOf(e.color, "#8cecff");
    const animated = e.animated !== false;
    const dur = Math.max(0.4, Math.min(4, Number(e.duration) || 1.4));
    const marker = e.arrow === "back" ? "url(#cvDiagArrowB)" : e.arrow === "none" ? "none" : "url(#cvDiagArrow)";
    const labelPos = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 - 6 };
    return `
      <g class="cv-diag-edge" style="animation-delay:${400 + i * 150}ms">
        <path d="${d}" fill="none" stroke="${color}" stroke-width="1.8" stroke-opacity=".75"
              ${animated ? `stroke-dasharray="7 6" class="cv-diag-flow"` : ""}
              marker-end="${marker}" ${e.arrow === "back" || e.arrow === "both" ? `marker-start="url(#cvDiagArrowS)"` : ""}
              style="--dur:${dur}s"/>
        ${e.label ? `<text x="${labelPos.x}" y="${labelPos.y}" class="cv-diag-edge-label" text-anchor="middle">${esc(e.label)}</text>` : ""}
      </g>`;
  }).join("");

  const labelsHTML = labels.map((l) => {
    const color = colorOf(l.color, "#8cecff");
    return `
      <div class="cv-diag-label cv-diag-label-${esc(l.style || "chip")}" style="left:${px(l.x)};top:${px(l.y)};--c:${color}">
        ${l.tag ? `<span class="cv-diag-tag">${esc(l.tag)}</span>` : ""}
        <span>${renderAiMarkup(String(l.text || ""))}</span>
      </div>`;
  }).join("");

  return `
    <div class="cv-diag-wrap" style="aspect-ratio:${W}/${H}">
      <svg class="cv-diag-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
        <defs>
          <marker id="cvDiagArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#8cecff"/></marker>
          <marker id="cvDiagArrowB" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#a78bfa"/></marker>
          <marker id="cvDiagArrowS" viewBox="0 0 10 10" refX="2" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M10 0L0 5L10 10z" fill="#8cecff"/></marker>
          <marker id="cvDiagArrowBoth" viewBox="0 0 10 10" refX="4" refY="5" markerWidth="9" markerHeight="9" orient="auto"><path d="M0 0L10 5L0 10z" fill="#8cecff"/><path d="M10 0L0 5L10 10z" fill="#8cecff" transform="translate(10,0) scale(-1,1)"/></marker>
        </defs>
        ${edgesHTML}
        ${nodesHTML}
      </svg>
      ${labelsHTML}
    </div>`;
}

export function openChapterDiagram(chapter) {
  const spec = parseJSONField(chapter?.diagram);
  if (!spec) { api?.toast?.("Pas encore de schéma — génère d'abord le cours."); return; }
  openVisualModal({
    title: `Schéma — ${chapter.lesson_name || "chapitre"}`,
    body: `<div class="cv-scroll">${diagramHTML(spec)}</div>`,
  });
}

/** Inline diagram card for the course reader — rendered inside the course. */
export function chapterDiagramCard(chapter) {
  const spec = parseJSONField(chapter?.diagram);
  if (!spec) return "";
  return `
    <section class="ws-dashboard-panel ws-course-diagram">
      <header class="ws-dashboard-panel-head">
        <div><span class="ws-dashboard-eyebrow">SCHÉMA</span><h3>Visualisation animée</h3></div>
      </header>
      <div class="cv-diag-embed">${diagramHTML(spec)}</div>
    </section>`;
}

// ---------- gallery: list every chapter's mind maps / diagrams ----------

function visualTitle(spec, chapter) {
  // Prefer the visual's own title (mind-map root / first diagram node),
  // fall back to the chapter name.
  if (spec && typeof spec === "object") {
    if (spec.type === "root" && spec.title) return String(spec.title);
    const first = Array.isArray(spec.nodes) ? spec.nodes.find((n) => n?.title) : null;
    if (first?.title) return String(first.title);
  }
  return String(chapter?.lesson_name || "Sans titre");
}

export function openVisualsGallery(kind /* "mindmap" | "diagram" */) {
  const chapters = (api?.getChapters?.() || []).filter((c) => {
    const raw = kind === "mindmap" ? c.mind_card : c.diagram;
    return parseJSONField(raw) != null;
  });
  const isMap = kind === "mindmap";
  const label = isMap ? "cartes mentales" : "schémas";
  if (!chapters.length) {
    api?.toast?.(`Aucune ${isMap ? "carte mentale" : "schéma"} pour le moment — génère d'abord un cours.`);
    return;
  }
  chapters.sort((a, b) => String(a.lesson_name || "").localeCompare(String(b.lesson_name || ""), "fr"));
  const items = chapters.map((c) => {
    const spec = parseJSONField(isMap ? c.mind_card : c.diagram);
    const subject = api?.getSubjectName?.(c.subject_id);
    const title = visualTitle(spec, c);
    const sub = [subject, c.lesson_name && c.lesson_name !== title ? c.lesson_name : ""].filter(Boolean).join(" · ");
    return `
      <button class="cv-gallery-item" type="button" data-lesson="${esc(c.lesson_id)}">
        <span class="cv-gallery-icon">${isMap ? uiIcon("brain", 18) : uiIcon("sparkles", 18)}</span>
        <span class="cv-gallery-text">
          <span class="cv-gallery-title">${esc(title)}</span>
          ${sub ? `<span class="cv-gallery-sub">${esc(sub)}</span>` : ""}
        </span>
        <span class="cv-gallery-go">→</span>
      </button>`;
  }).join("");
  const m = openVisualModal({
    title: isMap ? "Cartes mentales" : "Schémas animés",
    body: `<p class="cv-gallery-hint">${chapters.length} ${label} — choisis-en une pour l'ouvrir.</p><div class="cv-gallery-list">${items}</div>`,
  });
  m.el.querySelectorAll("[data-lesson]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const ch = chapters.find((c) => String(c.lesson_id) === btn.dataset.lesson);
      m.close();
      if (!ch) return;
      if (isMap) openMindMap(ch); else openChapterDiagram(ch);
    });
  });
}

/** Regenerate mind_card + diagram via the learning worker. */
export async function refreshChapterVisuals(lessonId) {
  return api?.apiLearning ? api.apiLearning("chapter-visuals", { lesson_id: lessonId }) : null;
}
