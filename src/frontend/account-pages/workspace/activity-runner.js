// Activity runner — renders the 25 AI activity components and collects answers.
// Correctness is judged by the backend AI feedback endpoint.

import { lumarisAlert } from "/lib/dialog.js";
import { renderAiMarkup } from "./ai-markup.js";
import { icon as uiIcon } from "/lib/ui-icons.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- small builders ----------
function el(html) { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; }
function shuffle(arr, seed = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(seed() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// Each renderer returns { node, getAnswer() }
//
// L'IA dévie souvent du spec : items en objets {text,label,…}, options dans
// choices/answers, component en alias ou casse différente, payload.text
// absent (phrase à trous dans instruction). Les helpers ci-dessous
// normalisent tout ça pour que le rendu reste logique.
const txt = (v) => {
  if (v == null) return "";
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return v.map(txt).filter(Boolean).join(" — ");
  return String(v.text ?? v.label ?? v.title ?? v.name ?? v.item ?? v.content ?? v.value ?? "");
};
const listOf = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]).map(txt).filter(Boolean);
const optsOf = (p) => listOf(p?.options ?? p?.choices ?? p?.answers ?? p?.propositions);
// Marqueurs de trou : ___+ , {{…}} , [blank]/[trou]
const BLANK_SPLIT = /_{3,}|\{\{[^}]*\}\}|\[\s*(?:blank|trou|point|…)\s*\]/gi;
const hasBlankMarkers = (s) => /_{3,}|\{\{[^}]*\}\}|\[\s*(?:blank|trou|point)\s*\]/i.test(s);

const RENDERERS = {
  ShortTextInput(a) {
    const node = el(`<div class="ar-input"><input type="text" placeholder="${esc(a.payload?.placeholder || "Votre réponse…")}"></div>`);
    return { node, getAnswer: () => ({ text: node.querySelector("input").value }) };
  },
  LongTextInput(a) {
    const node = el(`<div class="ar-input"><textarea rows="5" placeholder="${esc(a.payload?.placeholder || "Écrivez votre réponse…")}"></textarea></div>`);
    return { node, getAnswer: () => ({ text: node.querySelector("textarea").value }) };
  },
  NumberInput(a) {
    const node = el(`<div class="ar-input"><input type="number" step="any" placeholder="${esc(a.payload?.placeholder || "0")}"></div>`);
    return { node, getAnswer: () => ({ number: node.querySelector("input").value === "" ? null : Number(node.querySelector("input").value) }) };
  },
  MathInput(a) {
    const node = el(`<div class="ar-input ar-math"><span class="ar-math-tag">f(x)=</span><input type="text" placeholder="ex. x^2 + 2x + 1"></div>`);
    return { node, getAnswer: () => ({ expression: node.querySelector("input").value }) };
  },
  CodeInput(a) {
    const node = el(`<div class="ar-input"><textarea class="mono" rows="6" spellcheck="false" placeholder="${esc(a.payload?.placeholder || "// votre code…")}"></textarea></div>`);
    return { node, getAnswer: () => ({ code: node.querySelector("textarea").value }) };
  },
  SingleChoice(a) {
    const node = el(`<div class="ar-choices"></div>`);
    const opts = optsOf(a.payload);
    let sel = -1;
    opts.forEach((o, i) => {
      const b = el(`<button class="ar-choice" type="button">${esc(o)}</button>`);
      b.addEventListener("click", () => { sel = i; node.querySelectorAll(".ar-choice").forEach((x) => x.classList.remove("sel")); b.classList.add("sel"); });
      node.appendChild(b);
    });
    return { node, getAnswer: () => ({ index: sel }) };
  },
  MultipleChoice(a) {
    const node = el(`<div class="ar-choices"></div>`);
    const opts = optsOf(a.payload);
    const picked = new Set();
    opts.forEach((o, i) => {
      const b = el(`<button class="ar-choice" type="button">${esc(o)}</button>`);
      b.addEventListener("click", () => { picked.has(i) ? picked.delete(i) : picked.add(i); b.classList.toggle("sel"); });
      node.appendChild(b);
    });
    return { node, getAnswer: () => ({ indexes: [...picked].sort((x, y) => x - y) }) };
  },
  TrueFalse(a) {
    const p = a.payload || {};
    // Le statement/affirmation est souvent dans payload.statement|text|question —
    // il DOIT être affiché sinon l'exercice est incompréhensible.
    const stmt = txt(p.statement ?? p.text ?? p.question ?? p.affirmation ?? p.proposition);
    const askWhy = p.justification === true || p.justification === "true";
    const node = el(`<div>
      ${stmt ? `<p class="ar-statement">${esc(stmt)}</p>` : ""}
      <div class="ar-choices ar-tf">
        <button class="ar-choice ar-tf-true" type="button">${uiIcon("check", 14)} Vrai</button>
        <button class="ar-choice ar-tf-false" type="button">${uiIcon("x", 14)} Faux</button>
      </div>
      ${askWhy ? `<div class="ar-justify">
        <label class="ar-justify-label" for="arJustify">Justification</label>
        <textarea id="arJustify" class="ar-justify-input" rows="3" placeholder="Explique pourquoi cette affirmation est vraie ou fausse…"></textarea>
      </div>` : ""}
    </div>`);
    let val = null;
    node.querySelector(".ar-tf-true").addEventListener("click", () => { val = true; node.querySelectorAll(".ar-choice").forEach((x) => x.classList.remove("sel")); node.querySelector(".ar-tf-true").classList.add("sel"); });
    node.querySelector(".ar-tf-false").addEventListener("click", () => { val = false; node.querySelectorAll(".ar-choice").forEach((x) => x.classList.remove("sel")); node.querySelector(".ar-tf-false").classList.add("sel"); });
    // Instruction dupliquée dans le composant (payload.statement === instruction
    // ou inversement) → on la masque pour ne pas afficher deux fois l'énoncé.
    const instrNorm = String(a.instruction || "").trim();
    const stmtNorm = String(stmt || "").trim();
    const consumed = !!stmtNorm && !!instrNorm &&
      (instrNorm === stmtNorm || instrNorm.includes(stmtNorm) || stmtNorm.includes(instrNorm));
    return { node, consumedInstruction: consumed, getAnswer: () => ({
      value: val,
      ...(askWhy ? { justification: node.querySelector("#arJustify")?.value?.trim() || "" } : {}),
    }) };
  },
  FillBlanks(a) {
    const p = a.payload || {};
    // Source du texte : payload.text/sentence/content/template, sinon
    // l'instruction quand elle contient elle-même les marqueurs de trou
    // (l'IA met parfois la phrase à trous dans instruction, pas dans payload).
    let src = txt(p.text ?? p.sentence ?? p.content ?? p.template ?? p.prompt);
    let consumedInstruction = false;
    if (!src && hasBlankMarkers(String(a.instruction || ""))) {
      src = String(a.instruction).trim();
      consumedInstruction = true;
    }
    const parts = String(src || "").split(BLANK_SPLIT);
    const hasBlanks = parts.length > 1;
    const node = el(`<div class="ar-blanks"></div>`);
    if (!src.trim() && !hasBlanks) {
      // Rien à trouer → réponse libre plutôt qu'un cadre vide.
      node.innerHTML = `<textarea rows="4" placeholder="${esc(a.instruction || "Votre réponse…")}"></textarea>`;
      return { node, consumedInstruction: true, getAnswer: () => ({ blanks: [node.querySelector("textarea").value] }) };
    }
    parts.forEach((part, i) => {
      node.appendChild(document.createTextNode(part));
      if (hasBlanks && i < parts.length - 1) {
        const inp = el(`<input type="text" class="ar-blank" placeholder="…">`);
        node.appendChild(inp);
      }
    });
    // Texte sans marqueur de trou → un seul champ de réponse quand même.
    if (!hasBlanks) {
      const inp = el(`<input type="text" class="ar-blank" placeholder="Votre réponse…">`);
      node.appendChild(inp);
    }
    // Le texte à trous peut venir du payload ET être identique à l'instruction
    // → consumedInstruction empêche l'affichage en double.
    const srcText = String(src || "").trim();
    const instrText = String(a.instruction || "").trim();
    const consumed = consumedInstruction || (!!srcText && !!instrText && srcText === instrText);
    return {
      node,
      consumedInstruction: consumed,
      getAnswer: () => {
        const blanks = [...node.querySelectorAll(".ar-blank")].map((x) => x.value);
        if (!blanks.length && node.querySelector("textarea")) return { blanks: [node.querySelector("textarea").value] };
        return { blanks };
      },
    };
  },
  MatchingPairs(a) {
    const p = a.payload || {};
    // L'IA peut envoyer {pairs:[{left,right}|[l,r]]} ou {left:[],right:[]}
    // avec des items objets → tout est normalisé en texte.
    let left = listOf(p.left ?? p.items?.map?.((x) => x?.left ?? x?.gauche ?? x) ?? p.colonnes?.map?.((x) => x?.left ?? x));
    let right = listOf(p.right ?? p.items?.map?.((x) => x?.right ?? x?.droite ?? x) ?? p.colonnes?.map?.((x) => x?.right ?? x));
    const rawPairs = p.pairs ?? p.matches ?? p.associations;
    if (Array.isArray(rawPairs) && rawPairs.length && !left.length) {
      rawPairs.forEach((pr) => {
        if (Array.isArray(pr)) { left.push(txt(pr[0])); right.push(txt(pr[1])); }
        else if (pr && typeof pr === "object") {
          left.push(txt(pr.left ?? pr.gauche ?? pr.a ?? pr[0]));
          right.push(txt(pr.right ?? pr.droite ?? pr.b ?? pr[1]));
        }
      });
      left = left.filter(Boolean); right = right.filter(Boolean);
    }
    // Secours : une seule liste d'items → première moitié à gauche, seconde à droite.
    if (!right.length && left.length >= 4) {
      const half = Math.floor(left.length / 2);
      right = left.splice(half);
    }
    const order = shuffle(right.map((_, i) => i));
    const node = el(`<div class="ar-match"><div class="ar-match-col" data-side="l"></div><div class="ar-match-col" data-side="r"></div></div>`);
    const lc = node.querySelector('[data-side="l"]'), rc = node.querySelector('[data-side="r"]');
    const pairs = new Map(); // leftIdx -> rightIdx
    let selL = -1;
    left.forEach((t, i) => {
      const b = el(`<button class="ar-match-item" type="button">${esc(t)}</button>`);
      b.addEventListener("click", () => {
        lc.querySelectorAll(".ar-match-item").forEach((x) => x.classList.remove("sel"));
        b.classList.add("sel"); selL = i;
      });
      lc.appendChild(b);
    });
    order.forEach((origIdx, pos) => {
      const b = el(`<button class="ar-match-item" type="button">${esc(right[origIdx])}</button>`);
      b.dataset.orig = origIdx;
      b.addEventListener("click", () => {
        if (selL < 0) return;
        pairs.set(selL, Number(b.dataset.orig));
        b.classList.add("paired");
        selL = -1; lc.querySelectorAll(".sel").forEach((x) => x.classList.remove("sel"));
      });
      rc.appendChild(b);
    });
    return { node, getAnswer: () => ({ pairs: [...pairs.entries()].map(([l, r]) => [l, r]) }) };
  },
  OrderingBase(a, label) {
    const items = listOf(a.payload?.items ?? a.payload?.steps ?? a.payload?.elements ?? a.payload?.cards);
    const idx = items.map((_, i) => i);
    const node = el(`<div class="ar-order"><p class="ar-hint-sm">${esc(label || "Remettez les éléments dans le bon ordre.")}</p><div class="ar-order-list"></div></div>`);
    const list = node.querySelector(".ar-order-list");
    function render() {
      list.innerHTML = "";
      idx.forEach((origIdx, pos) => {
        const row = el(`<div class="ar-order-item"><span class="ar-order-pos">${pos + 1}</span><span class="ar-order-text">${esc(items[origIdx])}</span>
          <span class="ar-order-btns"><button type="button" data-mv="-1" ${pos === 0 ? "disabled" : ""}>↑</button><button type="button" data-mv="1" ${pos === idx.length - 1 ? "disabled" : ""}>↓</button></span></div>`);
        row.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
          const d = Number(b.dataset.mv);
          [idx[pos], idx[pos + d]] = [idx[pos + d], idx[pos]];
          render();
        }));
        list.appendChild(row);
      });
    }
    render();
    return { node, getAnswer: () => ({ order: [...idx] }) };
  },
  DragSort(a) { return RENDERERS.OrderingBase(a, "Glissez-déposez ou utilisez les flèches pour trier."); },
  OrderingExercise(a) { return RENDERERS.OrderingBase(a, "Remettez les éléments dans le bon ordre."); },
  TimelineBuilder(a) {
    const rawEvents = a.payload?.events ?? a.payload?.items ?? a.payload?.timeline ?? [];
    const events = (Array.isArray(rawEvents) ? rawEvents : [rawEvents])
      .map((ev) => {
        if (ev == null) return null;
        if (typeof ev === "string" || typeof ev === "number") return { date: "", label: txt(ev) };
        return { date: txt(ev.date ?? ev.annee ?? ev.time ?? ev.epoch ?? ev.year), label: txt(ev.label ?? ev.text ?? ev.title ?? ev.event ?? ev.description) };
      })
      .filter((e) => e && (e.date || e.label));
    const node = el(`<div class="ar-timeline"></div>`);
    events.forEach((ev) => {
      node.appendChild(el(`<div class="ar-tl-item"><span class="ar-tl-date">${esc(ev.date || "…")}</span><span>${esc(ev.label || "")}</span></div>`));
    });
    const order = RENDERERS.OrderingBase({ payload: { items: events.map((e) => [e.date, e.label].filter(Boolean).join(" — ")) } }, "Remettez les événements par ordre chronologique.");
    const wrap = el(`<div></div>`);
    wrap.appendChild(node);
    wrap.appendChild(order.node);
    return { node: wrap, getAnswer: order.getAnswer };
  },
  CategorySort(a) {
    const p = a.payload || {};
    const items = listOf(p.items ?? p.cards ?? p.elements);
    let cats = listOf(p.categories ?? p.buckets ?? p.groups ?? p.columns);
    // Secours : catégories portées par chaque item {text, category}.
    if (!cats.length && Array.isArray(p.items)) {
      cats = [...new Set(p.items.map((x) => txt(x?.category ?? x?.categorie ?? x?.group)).filter(Boolean))];
    }
    const node = el(`<div class="ar-cats"></div>`);
    const assigns = items.map(() => 0);
    items.forEach((t, i) => {
      const row = el(`<div class="ar-cat-row"><span class="ar-cat-item">${esc(t)}</span>
        <select>${cats.map((c, j) => `<option value="${j}">${esc(c)}</option>`).join("")}</select></div>`);
      row.querySelector("select").addEventListener("change", (e) => { assigns[i] = Number(e.target.value); });
      node.appendChild(row);
    });
    return { node, getAnswer: () => ({ assignment: assigns }) };
  },
  ImageLabeling(a) {
    const p = a.payload || {};
    const labels = listOf(p.labels ?? p.regions ?? p.items ?? p.zones);
    const img = a.payload?.image;
    const node = el(`<div class="ar-imglabel"><div class="ar-imglabel-img">${img ? `<img src="${esc(img)}" alt="">` : `<div class="ar-img-ph">${uiIcon("image", 18)} image</div>`}</div>
      <div class="ar-imglabel-list"></div></div>`);
    const list = node.querySelector(".ar-imglabel-list");
    const regions = labels.map(() => "");
    labels.forEach((l, i) => {
      const row = el(`<div class="ar-cat-row"><span class="ar-cat-item">${esc(l)}</span><input type="text" placeholder="Décrivez la région…"></div>`);
      row.querySelector("input").addEventListener("input", (e) => { regions[i] = e.target.value; });
      list.appendChild(row);
    });
    return { node, getAnswer: () => ({ regions }) };
  },
  HotspotSelection(a) {
    const p = a.payload || {};
    const rawPts = p.points ?? p.hotspots ?? p.regions ?? [];
    const img = p.image ?? p.image_url ?? p.src;
    // Coordonnées tolérées : {x,y} en 0–1 ou %, ou absentes → réparties en ligne.
    const pts = (Array.isArray(rawPts) ? rawPts : [rawPts]).map((pt, i, arr) => {
      if (pt == null) return null;
      const nx = (v) => {
        const n = Number(v);
        if (!Number.isFinite(n)) return null;
        return n > 1 ? n / 100 : n; // >1 supposé en pixels %
      };
      const x = nx(pt.x ?? pt.px), y = nx(pt.y ?? pt.py ?? pt.top);
      return {
        x: x ?? (arr.length > 1 ? (i + 0.5) / arr.length : 0.5),
        y: y ?? 0.5,
        label: txt(pt.label ?? pt.name ?? pt.text ?? pt.title) || `Point ${i + 1}`,
      };
    }).filter(Boolean);
    const node = el(`<div class="ar-hotspot"><div class="ar-hotspot-img">${img ? `<img src="${esc(img)}" alt="">` : `<div class="ar-img-ph">${uiIcon("image", 18)} image</div>`}</div>
      <div class="ar-hotspot-pts"></div></div>`);
    const wrap = node.querySelector(".ar-hotspot-img");
    const picked = new Set();
    const list = node.querySelector(".ar-hotspot-pts");
    pts.forEach((p, i) => {
      const dot = el(`<button class="ar-dot" type="button" style="left:${p.x * 100}%;top:${p.y * 100}%" title="${esc(p.label || `Point ${i + 1}`)}"></button>`);
      dot.addEventListener("click", () => { picked.has(i) ? picked.delete(i) : picked.add(i); dot.classList.toggle("sel"); });
      wrap.appendChild(dot);
      list.appendChild(el(`<button class="ar-choice ar-dotlabel" type="button" data-i="${i}">${esc(p.label || `Point ${i + 1}`)}</button>`));
    });
    list.querySelectorAll(".ar-dotlabel").forEach((b) => b.addEventListener("click", () => {
      const i = Number(b.dataset.i);
      picked.has(i) ? picked.delete(i) : picked.add(i);
      b.classList.toggle("sel");
      wrap.querySelectorAll(".ar-dot")[i]?.classList.toggle("sel", picked.has(i));
    }));
    return { node, getAnswer: () => ({ selected: [...picked].sort((x, y) => x - y) }) };
  },
  GraphPlotter(a) {
    const node = el(`<div class="ar-graph"><canvas width="480" height="300"></canvas><p class="ar-hint-sm">Cliquez pour placer des points (coordonnées normalisées 0–1).</p></div>`);
    const cv = node.querySelector("canvas"), ctx = cv.getContext("2d");
    const pts = [];
    function draw() {
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.strokeStyle = "rgba(255,255,255,.15)"; ctx.strokeRect(1, 1, cv.width - 2, cv.height - 2);
      ctx.strokeStyle = "#8cecff"; ctx.lineWidth = 2; ctx.beginPath();
      pts.forEach((p, i) => { const x = p[0] * cv.width, y = (1 - p[1]) * cv.height; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.stroke();
      pts.forEach((p) => { ctx.fillStyle = "#8cecff"; ctx.beginPath(); ctx.arc(p[0] * cv.width, (1 - p[1]) * cv.height, 4, 0, 7); ctx.fill(); });
    }
    cv.addEventListener("click", (e) => {
      const r = cv.getBoundingClientRect();
      pts.push([(e.clientX - r.left) / r.width, 1 - (e.clientY - r.top) / r.height]);
      draw();
    });
    return { node, getAnswer: () => ({ points: pts }) };
  },
  DiagramBuilder(a) {
    const p = a.payload || {};
    const nodes = listOf(p.nodes ?? p.elements ?? p.items);
    const node = el(`<div class="ar-diagram"><div class="ar-diagram-nodes">${nodes.map((n) => `<span class="ar-chip">${esc(n)}</span>`).join("")}</div>
      <div class="ar-diagram-edges"></div>
      <button class="ws-btn ws-btn-ghost" type="button" data-add>+ Ajouter un lien</button></div>`);
    const list = node.querySelector(".ar-diagram-edges");
    const edges = [];
    const nodeIndex = (v) => {
      if (v == null || v === "") return 0;
      const n = Number(v);
      if (Number.isInteger(n) && n >= 0 && n < nodes.length) return n;
      const byName = nodes.findIndex((nm) => nm.toLowerCase() === String(v).toLowerCase());
      return byName >= 0 ? byName : 0;
    };
    function addRow(f = 0, t = 1) {
      const row = el(`<div class="ar-cat-row"><select class="ar-e-from">${nodes.map((n, i) => `<option value="${i}">${esc(n)}</option>`).join("")}</select>
        <span>→</span><select class="ar-e-to">${nodes.map((n, i) => `<option value="${i}">${esc(n)}</option>`).join("")}</select>
        <button class="ws-icon-btn" type="button" data-rm>${uiIcon("x", 13)}</button></div>`);
      row.querySelector(".ar-e-from").value = String(nodeIndex(f));
      row.querySelector(".ar-e-to").value = String(nodeIndex(t));
      row.querySelector("[data-rm]").addEventListener("click", () => { edges.splice(edges.indexOf(rec), 1); row.remove(); });
      const rec = { row };
      edges.push(rec);
      list.appendChild(row);
    }
    node.querySelector("[data-add]").addEventListener("click", () => addRow());
    // Pré-remplit les liens fournis par l'IA ({from,to} indices ou noms).
    const rawEdges = Array.isArray(p.edges) ? p.edges : [];
    if (rawEdges.length) {
      rawEdges.forEach((e) => {
        if (Array.isArray(e)) addRow(e[0], e[1]);
        else if (e && typeof e === "object") addRow(e.from ?? e.source ?? e.debut, e.to ?? e.target ?? e.arrivee ?? e.fin);
      });
    } else addRow();
    return { node, getAnswer: () => ({ edges: edges.map((r) => [Number(r.row.querySelector(".ar-e-from").value), Number(r.row.querySelector(".ar-e-to").value)]) }) };
  },
  TableCompletion(a) {
    const p = a.payload || {};
    const headers = listOf(p.headers ?? p.columns ?? p.cols);
    let rowsData = Array.isArray(p.rows) ? p.rows : [];
    // L'IA envoie parfois les lignes en objets {cellules:[…]} ou en texte.
    rowsData = rowsData.map((r) => (Array.isArray(r) ? r : [r?.cells ?? r?.values ?? r?.row ?? r]));
    const isBlank = (c) => c == null || c === "" || c === "…" || c === "..." || /^_{2,}$/.test(String(c)) || /^\[.*\]$/.test(String(c).trim());
    const width = Math.max(headers.length, ...rowsData.map((r) => r.length), 1);
    while (headers.length < width) headers.push(`Colonne ${headers.length + 1}`);
    const node = el(`<div class="ar-table-wrap"><table class="ar-table"><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody></tbody></table></div>`);
    const tbody = node.querySelector("tbody");
    const cells = [];
    rowsData.forEach((row, ri) => {
      const tr = document.createElement("tr");
      for (let ci = 0; ci < width; ci++) {
        const cell = row[ci];
        const td = document.createElement("td");
        if (isBlank(cell)) {
          const inp = el(`<input type="text" class="ar-cell">`);
          inp.addEventListener("input", () => { const rec = cells.find((c) => c.r === ri && c.c === ci); if (rec) rec.v = inp.value; else cells.push({ r: ri, c: ci, v: inp.value }); });
          cells.push({ r: ri, c: ci, v: "" });
          td.appendChild(inp);
        } else td.textContent = txt(cell);
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    });
    return { node, getAnswer: () => ({ cells: cells.filter((c) => c.v !== "") }) };
  },
  ErrorCorrection(a) {
    const p = a.payload || {};
    const text = txt(p.text ?? p.sentence ?? p.content ?? p.original ?? p.passage);
    const node = el(`<div class="ar-err"><p class="ar-err-text">${esc(text)}</p>
      <textarea rows="4" placeholder="Réécrivez le texte corrigé…"></textarea></div>`);
    return { node, getAnswer: () => ({ text: node.querySelector("textarea").value }) };
  },
  AudioRecorder(a) {
    const node = el(`<div class="ar-audio"><p class="ar-hint-sm">${esc(a.payload?.prompt || "Enregistrez votre réponse.")}</p>
      <div class="ar-audio-btns"><button class="ws-btn ws-btn-primary" type="button" data-rec>● Enregistrer</button><audio controls hidden></audio></div></div>`);
    const btn = node.querySelector("[data-rec]"), audio = node.querySelector("audio");
    let rec = null, chunks = [], url = null, stream = null;
    btn.addEventListener("click", async () => {
      if (rec && rec.state === "recording") { rec.stop(); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        rec = new MediaRecorder(stream);
        chunks = [];
        rec.ondataavailable = (e) => chunks.push(e.data);
        rec.onstop = () => {
          stream?.getTracks().forEach((t) => t.stop());
          stream = null;
          url = URL.createObjectURL(new Blob(chunks));
          audio.src = url; audio.hidden = false;
          btn.textContent = "● Enregistrer à nouveau";
        };
        rec.start();
        btn.textContent = "■ Arrêter";
      } catch (e) { lumarisAlert("Microphone indisponible : " + e.message); }
    });
    return {
      node,
      getAnswer: () => ({ recorded: !!url, audio: url || null }),
      // Stop the mic if the runner moves on or closes mid-recording.
      destroy: () => { try { rec?.state === "recording" && rec.stop(); } catch {} stream?.getTracks().forEach((t) => t.stop()); stream = null; },
    };
  },
  AudioPlayer(a) {
    const p = a.payload || {};
    const src = typeof p.audio === "string" ? p.audio : txt(p.audio_url ?? p.audio?.url ?? p.audio?.src ?? p.audio ?? p.src ?? p.url);
    const node = el(`<div class="ar-audio"><p class="ar-hint-sm">${esc(a.payload?.question || a.instruction || "Écoutez puis répondez.")}</p>
      ${src ? `<audio controls src="${esc(src)}"></audio>` : `<div class="ar-img-ph">${uiIcon("volume", 18)} audio</div>`}
      <input type="text" placeholder="Votre réponse…"></div>`);
    return { node, getAnswer: () => ({ text: node.querySelector("input").value }) };
  },
  DrawingBoard(a) {
    const node = el(`<div class="ar-draw"><p class="ar-hint-sm">${esc(a.payload?.prompt || a.instruction || "Dessinez votre réponse.")}</p>
      <canvas width="640" height="360" class="ar-draw-cv"></canvas>
      <div class="ar-audio-btns"><button class="ws-btn ws-btn-ghost" type="button" data-clear>Effacer</button></div></div>`);
    const cv = node.querySelector("canvas"), ctx = cv.getContext("2d");
    ctx.strokeStyle = "#e8e6f0"; ctx.lineWidth = 2; ctx.lineCap = "round";
    let drawing = false;
    const pos = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * (cv.width / r.width), (e.clientY - r.top) * (cv.height / r.height)]; };
    cv.addEventListener("pointerdown", (e) => { drawing = true; cv.setPointerCapture(e.pointerId); const [x, y] = pos(e); ctx.beginPath(); ctx.moveTo(x, y); });
    cv.addEventListener("pointermove", (e) => { if (!drawing) return; const [x, y] = pos(e); ctx.lineTo(x, y); ctx.stroke(); });
    cv.addEventListener("pointerup", () => { drawing = false; });
    cv.addEventListener("pointercancel", () => { drawing = false; });
    node.querySelector("[data-clear]").addEventListener("click", () => ctx.clearRect(0, 0, cv.width, cv.height));
    return { node, getAnswer: () => ({ drawing: cv.toDataURL("image/png") }) };
  },
  Flashcard(a) {
    const node = el(`<div class="ar-flash"><div class="ar-flash-card" data-card><div class="ar-flash-face ar-flash-front"></div><div class="ar-flash-face ar-flash-back" hidden></div></div>
      <div class="ar-audio-btns"><button class="ws-btn ws-btn-ghost" type="button" data-flip>Retourner</button>
      <button class="ar-choice ar-tf-true" type="button">${uiIcon("check", 14)} Je savais</button><button class="ar-choice ar-tf-false" type="button">${uiIcon("x", 14)} À revoir</button></div></div>`);
    node.querySelector(".ar-flash-front").innerHTML = renderAiMarkup(txt(a.payload?.front ?? "?"));
    node.querySelector(".ar-flash-back").innerHTML = renderAiMarkup(txt(a.payload?.back ?? ""));
    let grade = null;
    node.querySelector("[data-flip]").addEventListener("click", () => {
      const f = node.querySelector(".ar-flash-front"), b = node.querySelector(".ar-flash-back");
      f.hidden = !f.hidden; b.hidden = !b.hidden;
    });
    node.querySelector(".ar-tf-true").addEventListener("click", () => { grade = "known"; node.querySelectorAll(".ar-choice").forEach((x) => x.classList.remove("sel")); node.querySelector(".ar-tf-true").classList.add("sel"); });
    node.querySelector(".ar-tf-false").addEventListener("click", () => { grade = "review"; node.querySelectorAll(".ar-choice").forEach((x) => x.classList.remove("sel")); node.querySelector(".ar-tf-false").classList.add("sel"); });
    return { node, getAnswer: () => ({ flipped: true, grade }) };
  },
};

RENDERERS.ProofBuilder = (a) => RENDERERS.OrderingBase({ payload: { items: a.payload?.steps || a.payload?.items || [] } }, "Remettez les étapes de la démonstration dans l'ordre.");

// L'IA nomme parfois le composant en français, en alias ou avec une casse
// différente → on résout vers la clé RENDERERS la plus proche.
const normComp = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
const normKey = (k) => k.toLowerCase().replace(/[^a-z]/g, "");
const COMPONENT_ALIASES = {
  fillinblank: "FillBlanks", filltheblank: "FillBlanks", blanks: "FillBlanks", completion: "FillBlanks",
  trous: "FillBlanks", trousacompleter: "FillBlanks", cloze: "FillBlanks",
  relier: "MatchingPairs", match: "MatchingPairs", paires: "MatchingPairs", association: "MatchingPairs",
  associer: "MatchingPairs", correspondance: "MatchingPairs",
  ordering: "OrderingExercise", order: "OrderingExercise", tri: "OrderingExercise", classement: "OrderingExercise",
  sequencer: "OrderingExercise", sequence: "OrderingExercise",
  dragdrop: "DragSort", glisser: "DragSort", trier: "CategorySort", categoriser: "CategorySort",
  categorisation: "CategorySort", categorie: "CategorySort", triage: "CategorySort",
  vraioufaux: "TrueFalse", vraioufofaux: "TrueFalse", boolean: "TrueFalse", affirmation: "TrueFalse",
  qcm: "SingleChoice", choix: "SingleChoice", choixunique: "SingleChoice", uniquechoice: "SingleChoice",
  qcmmultiple: "MultipleChoice", choixmultiple: "MultipleChoice", multipleschoices: "MultipleChoice",
  texte: "LongTextInput", redaction: "LongTextInput", essai: "LongTextInput", reponse: "LongTextInput",
  reponsetexte: "LongTextInput", answer: "LongTextInput", textecourt: "ShortTextInput",
  nombre: "NumberInput", numerique: "NumberInput", chiffre: "NumberInput",
  equation: "MathInput", maths: "MathInput", formule: "MathInput", fonction: "MathInput",
  code: "CodeInput", programmation: "CodeInput", script: "CodeInput",
  chronologie: "TimelineBuilder", frise: "TimelineBuilder", chronologique: "TimelineBuilder",
  tableau: "TableCompletion", table: "TableCompletion", grille: "TableCompletion",
  correction: "ErrorCorrection", erreurs: "ErrorCorrection", errons: "ErrorCorrection",
  dessin: "DrawingBoard", canvas: "DrawingBoard", schema: "DiagramBuilder", diagramme: "DiagramBuilder",
  graphe: "GraphPlotter", courbe: "GraphPlotter", plot: "GraphPlotter",
  audio: "AudioPlayer", ecoute: "AudioPlayer", ecouter: "AudioPlayer", son: "AudioPlayer",
  enregistrement: "AudioRecorder", enregistreur: "AudioRecorder", micro: "AudioRecorder",
  flashcard: "Flashcard", flashcards: "Flashcard", carte: "Flashcard", cartes: "Flashcard",
  preuve: "ProofBuilder", demonstration: "ProofBuilder", demo: "ProofBuilder",
  image: "ImageLabeling", etiquetage: "ImageLabeling", etiquetter: "ImageLabeling",
  hotspots: "HotspotSelection", pointschauds: "HotspotSelection", cliquersur: "HotspotSelection",
};
function rendererFor(name) {
  const n = normComp(name);
  if (!n) return null;
  const exact = Object.keys(RENDERERS).find((k) => normKey(k) === n);
  if (exact) return exact;
  if (COMPONENT_ALIASES[n]) return COMPONENT_ALIASES[n];
  // Tolérance : « OrderingExercice », « fillblankexercise »… on compare les radicaux.
  const strip = (s) => s.replace(/(exercise|exercice|input|builder|player|recorder|selection|completion|sort|base|board|plotter|labeling|activity|activite)$/, "");
  const hit = Object.keys(RENDERERS).find((k) => strip(normKey(k)) === strip(n));
  if (hit) return hit;
  // Dernier recours : sous-chaîne (ex. « text » → LongTextInput/ShortTextInput).
  if (n.length >= 4) {
    const sub = Object.keys(RENDERERS).find((k) => {
      const nk = normKey(k);
      return nk.includes(n) || (n.includes(nk) && nk.length >= 6);
    });
    if (sub) return sub;
  }
  return null;
}

function fallbackRenderer(a) {
  const node = el(`<div class="ar-input"><textarea rows="4" placeholder="${esc(a.instruction || "Votre réponse…")}"></textarea></div>`);
  return { node, getAnswer: () => ({ text: node.querySelector("textarea").value }) };
}

// Mount a single activity component outside the full runner — used by learning
// sessions whose questions carry an interactive "activity" payload.
// Returns { node, getAnswer(), destroy? }.
export function mountActivityComponent(a) {
  const key = rendererFor(a?.component) || "fallback";
  const r = (key === "fallback" ? fallbackRenderer : RENDERERS[key])(a || {});
  const wrap = el(`<div class="ar-mount"></div>`);
  wrap.appendChild(r.node);
  return { node: wrap, getAnswer: r.getAnswer, destroy: r.destroy, consumedInstruction: !!r.consumedInstruction };
}

// Garde-fou : un appel IA qui ne répond jamais ne doit pas laisser
// « Valider » tourner indéfiniment — on échoue proprement après 75 s.
const API_TIMEOUT_MS = 75000;
const api = (action, payload) => Promise.race([
  apiLearning(action, payload),
  new Promise((_, rej) => setTimeout(() => rej(new Error(`Le service IA ne répond pas depuis ${Math.round(API_TIMEOUT_MS / 1000)} s — réessaie.`)), API_TIMEOUT_MS)),
]);

// ---------- Runner ----------
// test: { lessonId, notation, maxMinutes, chapterName, onDone(res) } — simulation mode
export function openActivityRunner(activities, { onClose, test } = {}) {
  let learningSession = test?.learningSession || null;
  const learningQuestions = Array.isArray(learningSession?.content?.questions)
    ? learningSession.content.questions
    : [];
  if (learningSession && learningQuestions.length) {
    activities = learningQuestions.map((question) => question.activity).filter(Boolean);
  }
  const root = document.createElement("div");
  root.className = "ws-modal-root ar-root";
  root.innerHTML = `
    <div class="ws-modal-backdrop"></div>
    <div class="ws-modal ar-modal" role="dialog" aria-modal="true">
      <div class="ar-head">
        <div class="ar-progress"><div class="ar-progress-bar" data-bar></div></div>
        <span class="ar-timer" data-timer hidden>--:--</span>
        <span class="ar-count" data-count></span>
        <button class="ws-icon-btn" type="button" data-close>${uiIcon("x", 13)}</button>
      </div>
      <div class="ar-body">
        <div class="ar-meta"><span class="ws-badge" data-comp></span><span class="ar-title" data-title></span></div>
        <p class="ar-instruction" data-instr></p>
        <div class="ar-stage" data-stage></div>
        <div class="ar-feedback" data-feedback hidden></div>
      </div>
      <div class="ws-modal-foot">
        <button class="ws-btn ws-btn-ghost" type="button" data-prev>← Préc.</button>
        <button class="ws-btn ws-btn-primary" type="button" data-next>Valider et continuer →</button>
      </div>
    </div>`;
  document.body.appendChild(root);

  let idx = 0, current = null, answered = new Set();
  const stage = root.querySelector("[data-stage]");
  const feedbackEl = root.querySelector("[data-feedback]");
  const timerEl = root.querySelector("[data-timer]");
  const results = new Array(activities.length).fill(null);
  if (learningSession) {
    for (const answer of learningSession.answers || []) {
      const answerIndex = learningQuestions.findIndex((question) => question.id === answer.question_id);
      if (answerIndex < 0 || answerIndex >= results.length) continue;
      results[answerIndex] = { score: Number(answer.score) || 0, correct: !!answer.correct };
      answered.add(answerIndex);
    }
    const currentId = learningSession.progress?.queue?.[0];
    const currentIndex = learningQuestions.findIndex((question) => question.id === currentId);
    if (currentIndex >= 0) idx = currentIndex;
  }
  const startedAt = Date.now() - (Number(learningSession?.duration_seconds) || 0) * 1000;
  let finished = false;
  let finishing = false;
  let timerInt = null;
  let questionStartedAt = Date.now();

  const close = () => {
    if (timerInt) clearInterval(timerInt);
    current?.destroy?.();
    root.remove(); onClose?.();
  };
  root.querySelector("[data-close]").addEventListener("click", close);
  root.querySelector(".ws-modal-backdrop").addEventListener("click", close);

  // ---------- test mode: countdown ----------
  if (test?.maxMinutes > 0) {
    const deadline = startedAt + test.maxMinutes * 60000;
    timerEl.hidden = false;
    const tick = () => {
      const left = Math.max(0, deadline - Date.now());
      const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
      timerEl.textContent = `${m}:${String(s).padStart(2, "0")}`;
      timerEl.classList.toggle("is-low", left < 60000);
      if (left <= 0 && !finished && !finishing) showResults(true);
    };
    tick();
    timerInt = setInterval(tick, 1000);
  }

  function render() {
    phase = "answer"; // every freshly rendered activity awaits a new answer
    questionStartedAt = Date.now();
    current?.destroy?.(); // release resources (mic, streams) of the previous activity
    const a = activities[idx];
    stage.innerHTML = "";
    feedbackEl.hidden = true; feedbackEl.innerHTML = "";
    root.querySelector("[data-comp]").textContent = a.component || "Exercice";
    // Le titre généré = première ligne de la question → souvent préfixe de
    // l'instruction : on ne l'affiche que s'il est réellement distinct.
    const titleText = String(a.title || "").trim();
    const instrForTitle = String(a.instruction || "").trim();
    root.querySelector("[data-title]").textContent =
      titleText && (!instrForTitle || (titleText !== instrForTitle && !instrForTitle.startsWith(titleText))) ? titleText : "";
    root.querySelector("[data-count]").textContent = `${idx + 1} / ${activities.length}`;
    root.querySelector("[data-bar]").style.width = `${((idx) / activities.length) * 100}%`;
    root.querySelector("[data-prev]").disabled = idx === 0 || !!learningSession;
    const instrEl = root.querySelector("[data-instr]");
    // Certains renderers consomment l'instruction comme texte à trous —
    // on ne l'affiche alors pas deux fois.
    let r;
    try {
      const key = rendererFor(a.component);
      r = (key ? RENDERERS[key] : fallbackRenderer)(a);
    } catch {
      r = fallbackRenderer(a);
    }
    current = r;
    if (r.consumedInstruction) instrEl.innerHTML = "";
    else instrEl.innerHTML = renderAiMarkup(a.instruction || "");
    stage.appendChild(r.node);
    root.querySelector("[data-next]").textContent = idx === activities.length - 1 ? "Terminer" : "Valider et continuer";
  }

  root.querySelector("[data-prev]").addEventListener("click", () => { if (idx > 0) { idx--; render(); } });
  // Single click handler with an explicit phase: "answer" submits for feedback,
  // "next" (set after a successful validation) navigates. Never mix addEventListener
  // with .onclick reassignment — both would fire and double-advance.
  let phase = "answer";
  root.querySelector("[data-next]").addEventListener("click", async () => {
    const btn = root.querySelector("[data-next]");
    if (phase === "finish") { await finishTest(); return; }
    if (phase === "next") {
      if (idx === activities.length - 1) { test ? finishTest() : close(); }
      else { idx++; render(); phase = "answer"; }
      return;
    }
    const a = activities[idx];
    // getAnswer peut planter sur un payload exotique — on ne bloque jamais le clic.
    let answer = {};
    try { answer = current?.getAnswer ? current.getAnswer() : {}; } catch { answer = {}; }
    btn.disabled = true; btn.textContent = "Vérification…";
    try {
      let fb;
      if (learningSession) {
        const question = learningQuestions[idx];
        const saved = await api("session-answer", {
          session_id: learningSession.id,
          question_id: question.id,
          answer,
          response_seconds: Math.round((Date.now() - questionStartedAt) / 1000),
        });
        learningSession = saved.session;
        fb = saved.result;
      } else {
        fb = await api("feedback", {
          component: a.component, instruction: a.instruction,
          expected: a.answer, answer, context: a.explanation || "",
        });
      }
      answered.add(idx);
      results[idx] = { score: fb.score ?? (fb.correct ? 100 : 0), correct: !!fb.correct };
      feedbackEl.hidden = false;
      if (test) {
        // Simulation: never reveal correctness mid-test.
        feedbackEl.className = "ar-feedback";
        feedbackEl.innerHTML = `<div class="ar-fb-head">${uiIcon("check", 13)} Réponse enregistrée</div><div class="ar-fb-comment">Les résultats sont révélés à la fin du test.</div>`;
      } else {
        feedbackEl.className = `ar-feedback ${fb.correct ? "ok" : "ko"}`;
        feedbackEl.innerHTML = `
          <div class="ar-fb-head">${fb.correct ? `${uiIcon("check", 13)} Correct` : `${uiIcon("x", 13)} Pas tout à fait`} ${fb.score != null ? `· ${fb.score}/100` : ""}</div>
          <div class="ar-fb-comment">${renderAiMarkup(fb.comment || "")}</div>
          ${fb.hint ? `<div class="ar-fb-hint">${uiIcon("bulb", 13)} ${renderAiMarkup(fb.hint)}</div>` : ""}
          ${a.explanation ? `<div class="ar-fb-expl">${renderAiMarkup(a.explanation)}</div>` : ""}`;
      }
      phase = "next";
      btn.textContent = idx === activities.length - 1 ? "Terminer" : "Continuer";
      btn.disabled = false;
    } catch (e) {
      btn.disabled = false;
      btn.textContent = "Réessayer";
      feedbackEl.hidden = false;
      feedbackEl.className = "ar-feedback ko";
      feedbackEl.textContent = `Erreur de feedback : ${e.message}`;
    }
  });

  // ---------- test mode: results + progression remark ----------
  function computeResults() {
    const answeredList = results.filter(Boolean);
    const totalScore = answeredList.reduce((s, r) => s + (Number(r.score) || 0), 0);
    // Unanswered exercises count as 0 for the grade.
    const maxScore = activities.length * 100;
    const pct = maxScore ? (totalScore / maxScore) * 100 : 0;
    const notation = Number(test?.notation) || 20;
    const grade = Math.round((pct / 100) * notation * 10) / 10;
    const correctCount = answeredList.filter((r) => r.correct).length;
    const elapsedMin = (Date.now() - startedAt) / 60000;
    return { pct, grade, notation, correctCount, total: activities.length, answeredCount: answeredList.length, elapsedMin, results: answeredList };
  }

  async function finishTest() {
    if (finished || finishing) return;
    finishing = true;
    if (learningSession && learningSession.status === "active") {
      const next = root.querySelector("[data-next]");
      next.disabled = true;
      next.textContent = "Analyse…";
      try {
        learningSession = await api("session-finish", { session_id: learningSession.id });
      } catch (e) {
        finishing = false;
        phase = "finish";
        next.disabled = false;
        next.textContent = "Réessayer le bilan";
        feedbackEl.hidden = false;
        feedbackEl.className = "ar-feedback ko";
        feedbackEl.textContent = `Bilan indisponible : ${e.message}`;
        return;
      }
    }
    finished = true;
    finishing = false;
    if (timerInt) clearInterval(timerInt);
    const res = computeResults();
    current?.destroy?.();
    stage.innerHTML = "";
    feedbackEl.hidden = true;
    root.querySelector("[data-comp]").textContent = "Résultats";
    root.querySelector("[data-title]").textContent = test?.chapterName || "Test";
    root.querySelector("[data-instr]").textContent = "";
    root.querySelector("[data-count]").textContent = "";
    root.querySelector("[data-prev]").disabled = true;
    root.querySelector("[data-next]").disabled = true;
    root.querySelector("[data-next]").textContent = "…";
    stage.innerHTML = `
      <div class="ar-results">
        <div class="ar-grade">${res.grade}<span>/${res.notation}</span></div>
        <div class="ar-grade-sub">${res.pct.toFixed(1)}% — ${res.correctCount}/${res.total} correctes, ${res.answeredCount}/${res.total} répondues${test?.maxMinutes ? ` — ${res.elapsedMin.toFixed(1)}/${test.maxMinutes} min` : ""}</div>
        ${learningSession?.summary ? `<div class="ar-remark">${renderAiMarkup(learningSession.summary)}</div><p class="ar-grade-sub">${Number(learningSession.points) || 0} points Lumaris</p>` : ""}
        <div class="ar-remark" data-remark><em>Rédaction de la remarque de progression…</em></div>
        <p class="ar-remark-err" data-save-error role="status" hidden></p>
      </div>`;
    try {
      const report = await api("test-report", {
        lesson_id: test.lessonId, pct: res.pct, grade: res.grade, notation: res.notation,
        max_minutes: test.maxMinutes || null, elapsed_minutes: res.elapsedMin,
        correct_count: res.correctCount, total_count: res.total, answered_count: res.answeredCount,
      });
      res.remark = report.remark || "";
      stage.querySelector("[data-remark]").innerHTML = `<strong>Progression</strong>${renderAiMarkup(report.remark || "")}`;
    } catch (e) {
      stage.querySelector("[data-remark]").innerHTML = `<strong>Progression</strong><p class="ar-remark-err">Remarque indisponible : ${esc(e.message)}</p>`;
    }
    const foot = root.querySelector(".ws-modal-foot");
    foot.innerHTML = learningSession
      ? `<button class="ws-btn ws-btn-ghost" type="button" data-discard>Supprimer la séance</button>
         <button class="ws-btn ws-btn-primary" type="button" data-save>Enregistrer la séance</button>`
      : `<button class="ws-btn ws-btn-ghost" type="button" data-close>Fermer</button>
         <button class="ws-btn ws-btn-primary" type="button" data-save>Enregistrer les résultats</button>`;
    foot.querySelector("[data-close]")?.addEventListener("click", close);
    foot.querySelector("[data-discard]")?.addEventListener("click", async () => {
      const button = foot.querySelector("[data-discard]");
      button.disabled = true;
      try {
        await api("session-discard", { session_id: learningSession.id });
        close();
      } catch (e) {
        button.disabled = false;
        const error = stage.querySelector("[data-save-error]");
        error.textContent = `La séance n'a pas été supprimée : ${e.message}`;
        error.hidden = false;
      }
    });
    foot.querySelector("[data-save]").addEventListener("click", async () => {
      const saveButton = foot.querySelector("[data-save]");
      const error = stage.querySelector("[data-save-error]");
      saveButton.disabled = true;
      saveButton.textContent = "Enregistrement…";
      error.hidden = true;
      try {
        if (learningSession) {
          learningSession = await api("session-save", { session_id: learningSession.id });
        }
        await test.onDone?.(res);
        close();
      } catch (e) {
        saveButton.disabled = false;
        saveButton.textContent = "Réessayer l'enregistrement";
        error.textContent = `Le résultat n'a pas été enregistré : ${e.message}`;
        error.hidden = false;
      }
    });
  }

  function showResults() { finishTest(); }

  if (learningSession?.status === "awaiting_save") showResults();
  else render();
}

// apiLearning injected to avoid circular import — set by script.js
let apiLearning = async () => { throw new Error("apiLearning not initialized"); };
export function setLearningApi(fn) { apiLearning = fn; }
