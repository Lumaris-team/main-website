const TOKEN_START = "\uE000";
const TOKEN_END = "\uE001";
const TOKEN_RE = new RegExp(`${TOKEN_START}(\\d+)${TOKEN_END}`, "g");
const SPECIAL_RE = new RegExp(`^${TOKEN_START}(\\d+)${TOKEN_END}$`);

const COLORS = ["red", "orange", "yellow", "green", "blue", "purple", "gray"];
const COLOR_SPAN = new RegExp(
  `&lt;span\\s+style=&quot;color:\\s*(${COLORS.join("|")})\\s*;?&quot;&gt;([\\s\\S]*?)&lt;\\/span&gt;`,
  "gi",
);

// Encadré types — normalized key (no accents) → displayed title.
const BOX_TYPES = {
  note: "À retenir", retenir: "À retenir", rappel: "Rappel",
  important: "Important", attention: "Attention", warning: "Attention",
  piege: "Piège", attention2: "Piège",
  exemple: "Exemple", example: "Exemple",
  methode: "Méthode", method: "Méthode", etapes: "Étapes",
  formule: "Formule", formula: "Formule", calcul: "Calcul",
  synthetise: "Synthèse", synthese: "Synthèse", resume: "Résumé", summary: "Synthèse",
  question: "Question", astuce: "Astuce", tip: "Astuce",
  definition: "Définition", utile: "Utile", core: "Idée clé", idee: "Idée clé",
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);
}

function renderInlineContent(value, alreadyEscaped, held) {
  const hold = (html) => {
    const token = `${TOKEN_START}${held.length}${TOKEN_END}`;
    held.push(html);
    return token;
  };
  let html = alreadyEscaped ? String(value) : escapeHtml(value);

  html = html.replace(/`([^`\n]+)`/g, (_, code) => hold(`<code>${code}</code>`));
  // Display math first so single-$ rules never eat $$ pairs.
  html = html.replace(/\\\[([\s\S]+?)\\\]/g, (_, formula) => hold(`<span class="ws-ai-math-block">${formula}</span>`));
  html = html.replace(/\$\$([\s\S]+?)\$\$/g, (_, formula) => hold(`<span class="ws-ai-math-block">${formula}</span>`));
  html = html.replace(/\\\((.+?)\\\)/g, (_, formula) => hold(`<span class="ws-ai-math">${formula}</span>`));
  html = html.replace(/\$([^$\n]+?)\$/g, (_, formula) => hold(`<span class="ws-ai-math">${formula}</span>`));
  html = html.replace(new RegExp(COLOR_SPAN.source, COLOR_SPAN.flags),
    (_, color, text) => `<span class="ws-ai-color-${color.toLowerCase()}">${renderInlineContent(text, true, held)}</span>`);
  html = html.replace(/&lt;mark&gt;([\s\S]*?)&lt;\/mark&gt;/gi, (_, text) => `<mark>${renderInlineContent(text, true, held)}</mark>`);
  html = html.replace(/&lt;u&gt;([\s\S]*?)&lt;\/u&gt;/gi, (_, text) => `<u>${renderInlineContent(text, true, held)}</u>`);
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
  html = html.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  // Exposant ^…^ / indice ~…~ — après ~~ pour ne pas manger les <del>.
  html = html.replace(/\^([^\n^]+)\^/g, "<sup>$1</sup>");
  html = html.replace(/~([^~\n]+)~/g, "<sub>$1</sub>");
  return html;
}

function renderInline(value) {
  const held = [];
  return renderInlineContent(value, false, held)
    .replace(TOKEN_RE, (_, index) => held[Number(index)]);
}

function boxClass(type) {
  return String(type || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z]/g, "") || "note";
}

function renderBox(type, inner, specials) {
  const cls = boxClass(type);
  const title = BOX_TYPES[cls] || "Encadré";
  return `<div class="ws-ai-box ws-ai-box-${cls}"><div class="ws-ai-box-title">${escapeHtml(title)}</div>${renderBlocks(inner, specials)}</div>`;
}

// Pipe table: | h | h |\n|---|---|\n| c | c |
function tableHTML(lines) {
  const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
  const header = cells(lines[0]);
  const body = lines.slice(2).map(cells).filter((r) => r.some(Boolean));
  if (!header.length || !body.length) return null;
  return `<table class="ws-ai-table"><thead><tr>${header.map((h) => `<th>${renderInline(h)}</th>`).join("")}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${renderInline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function looksLikeTable(lines) {
  if (lines.length < 3) return false;
  const first = lines[0].trim();
  const sep = lines[1].trim();
  return first.includes("|") && /^\|?[\s:|-]+\|?$/.test(sep) && sep.includes("-") && lines.slice(2).every((l) => l.includes("|"));
}

// Lists: - * + bullets, 1. ordered, - [ ] / - [x] checklists, 2-space nesting,
// mixed with plain lines. Items are grouped into a tree by indent level.
const LIST_RE = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TASK_RE = /^\[([ xX])\]\s+(.*)$/;

function listTree(items) {
  const roots = [];
  const stack = [{ indent: -1, children: roots }];
  for (const it of items) {
    while (stack.length > 1 && it.indent <= stack[stack.length - 1].indent) stack.pop();
    const node = { text: it.text, ordered: it.ordered, task: it.task, children: [] };
    stack[stack.length - 1].children.push(node);
    stack.push({ indent: it.indent, children: node.children });
  }
  return roots;
}

function renderListNodes(nodes) {
  let html = "";
  let i = 0;
  while (i < nodes.length) {
    const ordered = nodes[i].ordered;
    const group = [];
    while (i < nodes.length && nodes[i].ordered === ordered) { group.push(nodes[i]); i++; }
    const tag = ordered ? "ol" : "ul";
    html += `<${tag}>${group.map((n) =>
      `<li>${n.task != null ? `<input type="checkbox" class="ws-ai-task" ${n.task === "x" ? "checked" : ""} disabled>` : ""}${renderInline(n.text)}${n.children.length ? renderListNodes(n.children) : ""}</li>`
    ).join("")}</${tag}>`;
  }
  return html;
}

// Renders a block line-by-line: consecutive list markers become (possibly
// nested) lists, other lines become paragraphs. Returns null when the block
// contains no list marker at all.
function renderMixedLines(lines) {
  if (!lines.some((line) => LIST_RE.test(line))) return null;
  const out = [];
  let i = 0;
  while (i < lines.length) {
    if (LIST_RE.test(lines[i])) {
      const items = [];
      while (i < lines.length) {
        const m = lines[i].match(LIST_RE);
        if (!m) break;
        let text = m[3];
        let task = null;
        const t = text.match(TASK_RE);
        if (t) { task = t[1].toLowerCase(); text = t[2]; }
        items.push({
          indent: m[1].replace(/\t/g, "  ").length,
          text,
          ordered: /\d/.test(m[2][0]),
          task,
        });
        i++;
      }
      out.push(renderListNodes(listTree(items)));
    } else {
      const run = [];
      while (i < lines.length && !LIST_RE.test(lines[i])) { run.push(lines[i]); i++; }
      out.push(`<p>${run.map(renderInline).join("<br>")}</p>`);
    }
  }
  return out.join("");
}

function renderBlock(block, specials) {
  const text = block.trim();
  if (!text) return "";

  const displayMath = text.match(/^(?:\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$)$/);
  if (displayMath) {
    return `<div class="ws-ai-math-block">${escapeHtml(displayMath[1] || displayMath[2])}</div>`;
  }

  const lines = text.split("\n").filter((line) => line.trim());

  // Thematic break: --- / *** / ___ alone on its own line.
  if (lines.length === 1 && /^\s{0,3}((-[ \t]*){3,}|(\*[ \t]*){3,}|(_[ \t]*){3,})$/.test(lines[0])) {
    return `<hr class="ws-ai-hr">`;
  }

  const heading = lines.length === 1 ? lines[0].match(/^(#{1,4})\s+(.*)$/) : null;
  if (heading) {
    const level = Math.min(heading[1].length + 1, 5);
    return `<h${level}>${renderInline(heading[2])}</h${level}>`;
  }

  // AI output often packs "### Title\n> quote\nplain text" in a single block
  // (no blank line between). Headings and blockquotes must be split out
  // line-by-line or they render as literal markup.
  if (lines.some((line) => /^(#{1,4})\s/.test(line.trim()) || /^\s*>/.test(line))) {
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const h = lines[i].trim().match(/^(#{1,4})\s+(.*)$/);
      if (h) {
        const level = Math.min(h[1].length + 1, 5);
        out.push(`<h${level}>${renderInline(h[2])}</h${level}>`);
        i++;
        continue;
      }
      if (/^\s*>/.test(lines[i])) {
        const quote = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) {
          quote.push(lines[i].replace(/^\s*> ?/, ""));
          i++;
        }
        out.push(`<blockquote>${quote.map(renderInline).join("<br>")}</blockquote>`);
        continue;
      }
      const run = [];
      while (i < lines.length && !/^(#{1,4})\s/.test(lines[i].trim()) && !/^\s*>/.test(lines[i])) {
        run.push(lines[i]);
        i++;
      }
      out.push(renderBlock(run.join("\n"), specials));
    }
    return out.join("");
  }

  if (looksLikeTable(lines)) {
    const table = tableHTML(lines);
    if (table) return table;
  }

  if (lines.every((line) => /^\s*> ?/.test(line))) {
    return `<blockquote>${lines.map((line) => renderInline(line.replace(/^\s*> ?/, ""))).join("<br>")}</blockquote>`;
  }

  const mixed = renderMixedLines(lines);
  if (mixed) return mixed;

  return `<p>${lines.map(renderInline).join("<br>")}</p>`;
}

function renderBlocks(source, specials) {
  let prepared = String(source ?? "").replace(/\r\n?/g, "\n").trim();
  if (!prepared) return "";

  // 1. Fenced code blocks — extracted first so ::: inside code stays literal.
  prepared = prepared.replace(/```[^\n]*\n([\s\S]*?)```/g, (_, code) => {
    const token = `${TOKEN_START}${specials.length}${TOKEN_END}`;
    specials.push(`<pre><code>${escapeHtml(code.replace(/\n$/, ""))}</code></pre>`);
    return `\n\n${token}\n\n`;
  });

  // 2. :::type encadrés — inner content rendered recursively (shared specials
  //    keep code/math tokens valid at any depth).
  prepared = prepared.replace(/(?:^|\n)[ \t]*:::[ \t]*([A-Za-zÀ-ÿ]+)[ \t]*\n([\s\S]*?)\n[ \t]*:::[ \t]*(?=\n|$)/g,
    (_, type, inner, offset) => {
      const token = `${TOKEN_START}${specials.length}${TOKEN_END}`;
      specials.push(renderBox(type, inner, specials));
      return `${offset === 0 ? "" : "\n"}\n${token}\n`;
    });

  // 3. Blocks.
  return prepared.split(/\n{2,}/).map((block) => {
    const special = block.trim().match(SPECIAL_RE);
    return special ? specials[Number(special[1])] : renderBlock(block, specials);
  }).join("");
}

export function renderAiMarkup(value) {
  const specials = [];
  const html = renderBlocks(value, specials);
  return html ? `<div class="ws-ai-markup">${html}</div>` : "";
}
