// Portable format shared with main-website/src/frontend/lib/graph-document.js.
// Only data crosses the boundary. Never execute expressions from a file.
export const kinds = ["function", "explicit", "recurrence", "points", "parametric", "polar"];
export const colors = ["#61e3ff","#c0a1ff","#ffc36f","#67e8b3","#ff87ac","#a9baff","#e2e980","#ff9479"];
export const graphLimit = 96 * 1024;

export function graphDocument(g) {
  function check(condition) { if (!condition) throw new Error("Graphique invalide ou version non prise en charge."); }
  function num(v, min=-1e9, max=1e9) {
    check(Number.isFinite(v) && v >= min && v <= max);
    return v;
  }
  function str(v, max) { check(typeof v === "string" && v.length <= max); return v; }
  function flag(v) { check(typeof v === "boolean"); return v; }
  function choice(v, options) { check(options.includes(v)); return v; }
  check(g?.version === 1 && Array.isArray(g.series) && g.series.length > 0 && g.series.length <= colors.length);
  const series = g.series.map(s => {
    check(s && /^#[\da-f]{6}$/i.test(str(s.color,7)));
    const row = {kind:choice(s.kind,kinds), name:str(s.name,60), color:s.color, visible:flag(s.visible)};
    if (s.kind === "points") {
      check(Array.isArray(s.points) && s.points.length <= 1000);
      row.points = s.points.map(p => {
        check(Array.isArray(p) && p.length === 2);
        return [num(p[0]), num(p[1])];
      });
      row.mode = choice(s.mode, ["scatter","line","bars","step"]);
      row.fit = choice(s.fit, ["none","linear","quadratic","exponential"]);
    } else {
      row.expr = str(s.expr,240);
      if (s.kind === "parametric") row.xExpr = str(s.xExpr,240);
      if (s.kind === "recurrence") row.initial = num(s.initial);
      if (s.kind !== "function" || s.start != null || s.end != null) {
        row.start = num(s.start); row.end = num(s.end);
        if (s.kind === "explicit" || s.kind === "recurrence") {
          check(Number.isInteger(s.start) && Number.isInteger(s.end) && s.start >= 0 &&
            s.end >= s.start && s.end - s.start <= 2000);
        } else check(s.end > s.start);
      }
    }
    return row;
  });
  const result = {
    version:1, title:str(g.title,120), description:str(g.description,4000),
    xLabel:str(g.xLabel,48), yLabel:str(g.yLabel,48),
    xmin:num(g.xmin), xmax:num(g.xmax), ymin:num(g.ymin), ymax:num(g.ymax),
    a:num(g.a), b:num(g.b), c:num(g.c), probe:num(g.probe), probe2:num(g.probe2 === undefined ? g.probe : g.probe2), from:num(g.from), to:num(g.to),
    grid:flag(g.grid), axes:flag(g.axes), series,
    active:num(g.active,0,series.length-1)
  };
  check(Number.isInteger(g.active) && g.xmax-g.xmin >= 1e-7 && g.ymax-g.ymin >= 1e-7);
  for (const k of ["derivative","second","primitive","area","tangent","secant","limits","roots","extrema","inflections","variation","crossings","join","cobweb"])
    result[k] = g[k] === undefined ? false : flag(g[k]);
  if (new TextEncoder().encode(JSON.stringify(result)).length > graphLimit)
    throw new Error("Ce graphique dépasse 96 Kio. Réduisez le nombre de points.");
  return result;
}
