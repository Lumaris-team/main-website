// Lumaris dialogs — promise-based replacements for native
// alert()/confirm()/prompt(). Styled to match the dashboard theme.

const CSS = `
.lum-dialog-overlay {
  position: fixed; inset: 0; z-index: 5000;
  display: flex; align-items: center; justify-content: center; padding: 20px;
  background: rgba(4,7,16,.72);
  animation: lumDialogFade .15s ease;
}
.lum-dialog {
  width: min(420px, 100%); max-height: calc(100dvh - 40px); overflow-y: auto;
  padding: 24px; border-radius: 20px;
  border: 1px solid var(--line, rgba(255,255,255,.14));
  background: #111628; color: var(--text, #eef0f8);
  box-shadow: 0 24px 60px rgba(0,0,0,.45);
  animation: lumDialogPop .2s cubic-bezier(.22,1,.36,1);
}
.lum-dialog-msg { margin: 0 0 20px; font-size: 1rem; line-height: 1.55; overflow-wrap: anywhere; }
.lum-dialog-input {
  width: 100%; box-sizing: border-box; margin-bottom: 20px; padding: 11px 13px;
  border-radius: 12px; border: 1px solid var(--line, rgba(255,255,255,.14));
  background: var(--panel, rgba(255,255,255,.05)); color: var(--text, #eef0f8);
  font: inherit; font-size: 16px; outline: none;
}
.lum-dialog-input:focus { border-color: var(--accent, #a3e0f0); box-shadow: 0 0 0 3px rgba(163,224,240,.16); }
.lum-dialog-actions { display: flex; gap: 10px; justify-content: flex-end; }
.lum-dialog-btn {
  min-height: 44px; padding: 8px 18px; border-radius: 12px; border: 1px solid transparent;
  background: rgba(255,255,255,.08); color: var(--text, #eef0f8);
  font: inherit; font-size: .92rem; font-weight: 650; cursor: pointer;
  transition: background .14s ease, border-color .14s ease;
}
.lum-dialog-btn:hover { background: rgba(255,255,255,.13); }
.lum-dialog-btn:focus-visible { outline: 2px solid var(--accent, #a3e0f0); outline-offset: 3px; }
.lum-dialog-ok { background: #a3e0f0; color: #071123; }
.lum-dialog-ok:hover { background: #d3f1f9; }
.lum-dialog-ok.is-danger { background: #ff98a3; color: #2b060c; }
.lum-dialog-ok.is-danger:hover { background: #ffb5bd; }
.lum-dialog-ok:disabled { opacity: .45; cursor: not-allowed; }
@keyframes lumDialogFade { from { opacity: 0; } }
@keyframes lumDialogPop { from { opacity: 0; transform: translateY(8px); } }
@media (prefers-reduced-motion: reduce) { .lum-dialog, .lum-dialog-overlay { animation: none; } }
`;
if (typeof document !== "undefined" && !document.getElementById("lum-dialog-css")) {
  const st = document.createElement("style");
  st.id = "lum-dialog-css";
  st.textContent = CSS;
  document.head.appendChild(st);
}

function showDialog({ message, input = null, confirmLabel = "OK", cancelLabel = null, danger = false, confirmText = null }) {
  return new Promise((resolve) => {
    const previousFocus = document.activeElement;
    const overlay = document.createElement("div");
    overlay.className = "lum-dialog-overlay";
    const msgHtml = String(message ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])).replace(/\n/g, "<br>");
    overlay.innerHTML = `
      <div class="lum-dialog" role="${input !== null ? "dialog" : "alertdialog"}" aria-modal="true" aria-labelledby="lum-dialog-msg">
        <p class="lum-dialog-msg" id="lum-dialog-msg">${msgHtml}</p>
        ${input !== null ? `<input type="text" class="lum-dialog-input" aria-labelledby="lum-dialog-msg" value="${String(input).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]))}" spellcheck="false" autocomplete="off">` : ""}
        <div class="lum-dialog-actions">
          ${cancelLabel ? `<button type="button" class="lum-dialog-btn lum-dialog-cancel">${cancelLabel}</button>` : ""}
          <button type="button" class="lum-dialog-btn lum-dialog-ok${danger ? " is-danger" : ""}"${confirmText ? " disabled" : ""}>${confirmLabel}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    const field = overlay.querySelector(".lum-dialog-input");
    const okBtn = overlay.querySelector(".lum-dialog-ok");
    const done = (val) => {
      document.removeEventListener("keydown", onKey, true);
      overlay.remove();
      if (previousFocus?.isConnected) previousFocus.focus?.({ preventScroll: true });
      resolve(val);
    };
    const onKey = (e) => {
      if (e.key === "Escape") { e.stopPropagation(); done(cancelLabel ? false : null); }
      // A focused button keeps its own Enter: "Annuler" must never confirm.
      if (e.key === "Enter" && document.activeElement === field) { e.preventDefault(); submit(); }
      if (e.key === "Tab") {
        const items = [...overlay.querySelectorAll("input, button:not(:disabled)")];
        const first = items[0], last = items[items.length - 1];
        if (!overlay.contains(document.activeElement)) { e.preventDefault(); first?.focus(); }
        else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    const submit = () => { if (!okBtn.disabled) done(field ? field.value : true); };

    if (field && confirmText) {
      field.addEventListener("input", () => { okBtn.disabled = field.value !== confirmText; });
    }

    okBtn.addEventListener("click", submit);
    overlay.querySelector(".lum-dialog-cancel")?.addEventListener("click", () => done(false));
    overlay.addEventListener("click", (e) => { if (e.target === overlay) done(cancelLabel ? false : null); });
    document.addEventListener("keydown", onKey, true);
    (field || okBtn).focus();
    field?.select();
  });
}

export const lumarisAlert = (message) => showDialog({ message });
export const lumarisConfirm = (message, { confirmLabel = "Supprimer", cancelLabel = "Annuler" } = {}) =>
  showDialog({ message, confirmLabel, cancelLabel, danger: true });
export const lumarisPrompt = (message, initial = "") =>
  showDialog({ message, input: initial, confirmLabel: "Valider", cancelLabel: "Annuler" });
// Destructive-action confirm: OK stays disabled until the user types
// `confirmText` exactly. Resolves the typed string on success, false on cancel.
export const lumarisTypeConfirm = (message, confirmText, { confirmLabel = "Supprimer", cancelLabel = "Annuler" } = {}) =>
  showDialog({ message, input: "", confirmLabel, cancelLabel, danger: true, confirmText });
