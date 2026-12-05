const COLORS = ["red", "orange", "yellow", "green", "blue", "purple", "gray"];
const COLOR_SPAN = new RegExp(
  `&lt;span\\s+style=&quot;color:\\s*(${COLORS.join("|")})\\s*;?&quot;&gt;([\\s\\S]*?)&lt;\\/span&gt;`,
  "gi",
);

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
    const token = `\uE000${held.length}\uE001`;
    held.push(html);
    return token;
  };
  let html = alreadyEscaped ? String(value) : escapeHtml(value);

  html = html.replace(/`([^`\n]+)`/g, (_, code) => hold(`<code>${code}</code>`));
  html = html.replace(/\\\((.+?)\\\)/g, (_, formula) => hold(`<span class="ws-ai-math">${formula}</span>`));
  html = html.replace(new RegExp(COLOR_SPAN.source, COLOR_SPAN.flags),
    (_, color, text) => `<span class="ws-ai-color-${color.toLowerCase()}">${renderInlineContent(text, true, held)}</span>`);
  html = html.replace(/&lt;mark&gt;([\s\S]*?)&lt;\/mark&gt;/gi, (_, text) => `<mark>${renderInlineContent(text, true, held)}</mark>`);
  html = html.replace(/&lt;u&gt;([\s\S]*?)&lt;\/u&gt;/gi, (_, text) => `<u>${renderInlineContent(text, true, held)}</u>`);
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
  html = html.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  return html;
}

function renderInline(value) {
  const held = [];
  return renderInlineContent(value, false, held)
    .replace(/\uE000(\d+)\uE001/g, (_, index) => held[Number(index)]);
}

function renderBlock(block) {
  const text = block.trim();
  if (!text) return "";

  const displayMath = text.match(/^(?:\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$)$/);
  if (displayMath) {
    return `<div class="ws-ai-math-block">${escapeHtml(displayMath[1] || displayMath[2])}</div>`;
  }

  const lines = text.split("\n").filter((line) => line.trim());
  const heading = lines.length === 1 ? lines[0].match(/^(#{1,4})\s+(.*)$/) : null;
  if (heading) {
    const level = Math.min(heading[1].length + 1, 5);
    return `<h${level}>${renderInline(heading[2])}</h${level}>`;
  }

  if (lines.every((line) => /^\s*[-*+] /.test(line))) {
    return `<ul>${lines.map((line) => `<li>${renderInline(line.replace(/^\s*[-*+] /, ""))}</li>`).join("")}</ul>`;
  }
  if (lines.every((line) => /^\s*\d+[.)] /.test(line))) {
    return `<ol>${lines.map((line) => `<li>${renderInline(line.replace(/^\s*\d+[.)] /, ""))}</li>`).join("")}</ol>`;
  }
  if (lines.every((line) => /^\s*> ?/.test(line))) {
    return `<blockquote>${lines.map((line) => renderInline(line.replace(/^\s*> ?/, ""))).join("<br>")}</blockquote>`;
  }
  return `<p>${lines.map(renderInline).join("<br>")}</p>`;
}

export function renderAiMarkup(value) {
  const source = String(value ?? "").replace(/\r\n?/g, "\n").trim();
  if (!source) return "";

  const specialBlocks = [];
  const prepared = source.replace(/```[^\n]*\n([\s\S]*?)```/g, (_, code) => {
    const token = `\uE100${specialBlocks.length}\uE101`;
    specialBlocks.push(`<pre><code>${escapeHtml(code.replace(/\n$/, ""))}</code></pre>`);
    return token;
  });

  const html = prepared.split(/\n{2,}/).map((block) => {
    const special = block.trim().match(/^\uE100(\d+)\uE101$/);
    return special ? specialBlocks[Number(special[1])] : renderBlock(block);
  }).join("");

  return `<div class="ws-ai-markup">${html}</div>`;
}
