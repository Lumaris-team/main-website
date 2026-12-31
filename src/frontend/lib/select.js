// Lumaris select — morphs native <select> elements into themed dropdowns.
// The original element stays in the DOM and synced (value + change/input
// events), so existing code reading `.value` keeps working untouched.
// A global MutationObserver auto-enhances every select inserted anywhere.

const CSS = `
.lum-select-native { display: none !important; }
.lum-select { position: relative; display: inline-block; min-width: 0; max-width: 100%; }
.lum-select[hidden] { display: none !important; }
.lum-select-trigger:disabled { opacity: .55; cursor: not-allowed; }
/* Mirror of the .ws-field select width rule — the wrapper replaces the
   select in the layout, so it must fill the field like the native did. */
.ws-field .lum-select { display: block; width: 100%; }
.lum-select-trigger {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  width: 100%; padding: 7px 10px; border-radius: 9px; cursor: pointer;
  border: 1px solid var(--line, rgba(255,255,255,.14));
  background: var(--panel, rgba(255,255,255,.05));
  color: var(--text, #eef0f8); font: inherit; font-size: .85rem;
  transition: border-color .15s ease, box-shadow .15s ease;
}
.lum-select-trigger:hover { border-color: rgba(163,224,240,.4); }
.lum-select-trigger:focus-visible { outline: 2px solid var(--accent, #a3e0f0); outline-offset: 2px; }
.lum-select.is-open .lum-select-trigger {
  border-color: rgba(163,224,240,.5);
  box-shadow: 0 0 0 3px rgba(163,224,240,.12);
}
.lum-select-value { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lum-select-caret { flex: none; color: var(--muted, rgba(255,255,255,.55)); transition: transform .18s ease; }
.lum-select.is-open .lum-select-caret { transform: rotate(180deg); }
.lum-select-options {
  position: absolute; top: calc(100% + 5px); left: 0; right: auto; z-index: 4000;
  width: max-content; min-width: max(100%, 180px); max-width: min(420px, calc(100vw - 24px));
  display: none; flex-direction: column; gap: 2px; padding: 5px;
  border-radius: 13px; max-height: 230px; overflow-y: auto; overscroll-behavior: contain;
  border: 1px solid var(--line, rgba(255,255,255,.14));
  background: #1a2036;
  box-shadow: 0 16px 40px rgba(0,0,0,.4);
  scrollbar-width: thin; scrollbar-color: rgba(163,224,240,.3) transparent;
}
.lum-select.is-open .lum-select-options { display: flex; }
.lum-select.is-align-right .lum-select-options { left: auto; right: 0; }
/* Flip upward when there isn't room below (modals scroll, lists clip). */
.lum-select.is-up .lum-select-options { top: auto; bottom: calc(100% + 5px); }
.lum-select-option {
  display: block; flex: none; width: 100%; min-height: 36px; padding: 7px 10px; border: 0; border-radius: 9px;
  background: transparent; color: var(--text, #eef0f8); font: inherit; font-size: .9rem;
  text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  cursor: pointer; transition: background .12s ease;
}
.lum-select-option:hover, .lum-select-option:focus-visible { outline: none; background: rgba(255,255,255,.08); }
.lum-select-option:focus-visible { box-shadow: inset 0 0 0 2px var(--accent, #a3e0f0); }
.lum-select-option.is-selected { background: rgba(163,224,240,.14); color: var(--accent, #a3e0f0); }
.lum-select-option.is-selected::after { content: ""; float: right; width: .8rem; height: .8rem; background: currentColor; -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 6 9 17l-5-5'/%3E%3C/svg%3E") center/contain no-repeat; mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 6 9 17l-5-5'/%3E%3C/svg%3E") center/contain no-repeat; }
.lum-select-option[disabled] { opacity: .4; cursor: default; }
`;
if (typeof document !== "undefined" && !document.getElementById("lum-select-css")) {
  const st = document.createElement("style");
  st.id = "lum-select-css";
  st.textContent = CSS;
  document.head.appendChild(st);
}

const openState = { el: null };

function closeAll() {
  if (!openState.el) return;
  openState.el.classList.remove("is-open", "is-up");
  openState.el.classList.remove("is-align-right");
  openState.el.querySelector(".lum-select-options")?.style.removeProperty("max-width");
  openState.el.querySelector(".lum-select-trigger")?.setAttribute("aria-expanded", "false");
  openState.el = null;
}

const escMap = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => escMap[c]);

export function enhanceSelect(select) {
  if (!select || select.dataset.lumSelect || select.multiple || select.size > 1) return;
  select.dataset.lumSelect = "1";
  select.classList.add("lum-select-native");
  select.setAttribute("aria-hidden", "true");
  select.tabIndex = -1;

  const wrap = document.createElement("div");
  wrap.className = "lum-select";
  wrap.innerHTML = `
    <button type="button" class="lum-select-trigger" aria-haspopup="listbox" aria-expanded="false">
      <span class="lum-select-value"></span>
      <svg class="lum-select-caret" viewBox="0 0 10 6" width="10" height="6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button>
    <div class="lum-select-options" role="listbox"></div>`;
  select.insertAdjacentElement("afterend", wrap);

  const trigger = wrap.querySelector(".lum-select-trigger");
  const valueEl = wrap.querySelector(".lum-select-value");
  const listEl = wrap.querySelector(".lum-select-options");

  // (Re)build the option list from the live <select> — respects hidden/disabled
  // options and picks up options injected asynchronously.
  const buildOptions = () => {
    listEl.innerHTML = [...select.options]
      .filter((o) => !o.hidden && !o.disabled)
      .map((o) => `<button type="button" class="lum-select-option" role="option" data-value="${esc(o.value)}">${esc(o.textContent.trim())}</button>`)
      .join("");
    listEl.querySelectorAll(".lum-select-option").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (select.value !== btn.dataset.value) {
          select.value = btn.dataset.value;
          select.dispatchEvent(new Event("input", { bubbles: true }));
          select.dispatchEvent(new Event("change", { bubbles: true }));
        }
        syncLabel();
        closeAll();
        trigger.focus({ preventScroll: true });
      });
    });
  };

  const syncLabel = () => {
    const opt = select.selectedOptions?.[0];
    valueEl.textContent = opt ? opt.textContent.trim() : "";
    valueEl.title = valueEl.textContent;
    listEl.querySelectorAll(".lum-select-option").forEach((o) => {
      const selected = o.dataset.value === select.value;
      o.classList.toggle("is-selected", selected);
      o.setAttribute("aria-selected", String(selected));
    });
  };

  // The native element is hidden: carry its accessible name to the button.
  const fieldLabel = select.closest("label") || select.labels?.[0];
  const name = select.getAttribute("aria-label") || select.title;
  const nameTrigger = () => {
    const label = name || fieldLabel?.querySelector(":scope > span")?.textContent.trim()
      || (fieldLabel && !fieldLabel.contains(select) ? fieldLabel.textContent.trim() : "");
    if (label) trigger.setAttribute("aria-label", `${label} : ${valueEl.textContent}`);
  };

  // Same keys as a native list: arrows, Home, End, and typing a first letter.
  wrap.addEventListener("keydown", (e) => {
    const open = wrap.classList.contains("is-open");
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); trigger.click(); }
      else return;
    }
    const options = [...listEl.querySelectorAll(".lum-select-option")];
    if (!options.length) return;
    const at = options.indexOf(document.activeElement);
    let next = -1;
    if (!open) next = Math.max(0, options.findIndex((o) => o.classList.contains("is-selected")));
    else if (e.key === "ArrowDown") next = Math.min(options.length - 1, at + 1);
    else if (e.key === "ArrowUp") next = Math.max(0, at - 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = options.length - 1;
    else if (e.key === "Tab") { closeAll(); return; }
    else if (e.key === "Escape") {
      // Close the list only, not the dialog behind it.
      e.preventDefault();
      e.stopPropagation();
      closeAll();
      trigger.focus({ preventScroll: true });
      return;
    } else if (e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const letter = e.key.toLowerCase();
      const order = [...options.slice(at + 1), ...options.slice(0, at + 1)];
      next = options.indexOf(order.find((o) => o.textContent.trim().toLowerCase().startsWith(letter)));
    }
    if (next < 0) return;
    e.preventDefault();
    options[next].focus();
  });

  // The visible control follows the hidden native one.
  const syncState = () => {
    wrap.hidden = select.hidden;
    trigger.disabled = select.disabled;
    if ((select.hidden || select.disabled) && openState.el === wrap) closeAll();
  };

  // Options injected or toggled after enhancement → refresh the list. It is
  // only built when open: some catalogs hold hundreds of entries.
  new MutationObserver(() => {
    syncState();
    if (openState.el === wrap) buildOptions();
    syncLabel();
    nameTrigger();
  })
    .observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "disabled"] });
  select.addEventListener("change", () => { syncLabel(); nameTrigger(); });

  // Code that writes `select.value` fires no event: follow it as well, or the
  // button would keep showing the previous choice.
  for (const key of ["value", "selectedIndex"]) {
    const native = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, key);
    if (!native?.set) continue;
    Object.defineProperty(select, key, {
      configurable: true,
      get() { return native.get.call(this); },
      set(next) { native.set.call(this, next); syncLabel(); nameTrigger(); },
    });
  }

  // Fields wrap the select in a <label> — clicking the label text should open
  // the dropdown like it would focus the native select.
  fieldLabel?.addEventListener("click", (e) => {
    if (e.target.closest(".lum-select") || e.target === select) return;
    e.preventDefault();
    // Once this click is over, or the page would close the list right away.
    setTimeout(() => trigger.click());
  });

  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    if (wrap.classList.contains("is-open")) { closeAll(); return; }
    closeAll();
    buildOptions(); // fresh list: hidden/disabled states may have changed
    syncLabel();
    wrap.classList.add("is-open");
    const rect = wrap.getBoundingClientRect();
    const roomRight = window.innerWidth - rect.left - 12;
    const roomLeft = rect.right - 12;
    const alignRight = roomLeft > roomRight;
    const room = alignRight ? roomLeft : roomRight;
    listEl.style.maxWidth = `${Math.max(120, Math.min(420, room))}px`;
    wrap.classList.toggle("is-align-right", alignRight);
    // Not enough room below → open upward instead of being clipped.
    const roomBelow = window.innerHeight - rect.bottom;
    wrap.classList.toggle("is-up", roomBelow < 240 && rect.top > roomBelow);
    trigger.setAttribute("aria-expanded", "true");
    openState.el = wrap;
    listEl.querySelector(".is-selected")?.scrollIntoView({ block: "nearest" });
  });

  syncState();
  syncLabel();
  nameTrigger();
}

export function enhanceSelects(root = document) {
  root.querySelectorAll?.("select:not([data-lum-select]):not([multiple])").forEach(enhanceSelect);
  if (root.matches?.("select:not([data-lum-select]):not([multiple])")) enhanceSelect(root);
}

// Auto-enhance every <select> inserted anywhere in the page.
if (typeof document !== "undefined") {
  const scan = (node) => {
    if (node.nodeType !== 1) return;
    if (node.matches?.("select")) enhanceSelect(node);
    node.querySelectorAll?.("select").forEach(enhanceSelect);
  };
  new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) scan(n);
  }).observe(document.documentElement, { childList: true, subtree: true });

  document.addEventListener("click", (e) => {
    if (openState.el && !openState.el.contains(e.target)) closeAll();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeAll();
  });

  // Enhance selects already present at load — the observer only catches
  // nodes inserted later.
  const boot = () => enhanceSelects(document);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
}
