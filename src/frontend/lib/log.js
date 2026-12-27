// Structured browser logging — same JSON convention as the workers
// ({ w, lvl, ev, ...fields }). `pg` identifies the page so events stay
// attributable across the site. Errors never include tokens or secrets.

const PAGE = () => (typeof location !== "undefined" ? location.pathname : "");

function emit(lvl, ev, fields = {}) {
  try {
    console[lvl](JSON.stringify({ w: "web", lvl, ev, pg: PAGE(), ts: Date.now(), ...fields }));
  } catch { /* le logging ne doit jamais lever */ }
}

export const logInfo = (ev, fields) => emit("info", ev, fields);
export const logWarn = (ev, fields) => emit("warn", ev, fields);
export const logError = (ev, fields) => emit("error", ev, fields);
export const errMsg = (e) => (e instanceof Error ? e.message : String(e));
