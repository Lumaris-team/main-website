/* Shared sliding "bubble" indicator — same technology as the navbar.
   Auto-attaches to every `aside[class$="-sidebar"]` (settings, tools, ai,
   files, websites…) and to segmented nav lists (`.ws-segmented` in workspace).
   The bubble follows pointerenter, returns to the active item
   ([data-active="true"], .active, .is-active or [aria-current]) on
   pointerleave, and tracks active/visibility changes via MutationObserver. */

const NAV_INDICATOR_STYLE = `
.lumaris-nav-bubble {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 1;
  width: 0;
  height: 0;
  border-radius: 999px;
  background: rgba(140, 236, 255, .16);
  box-shadow: 0 0 26px rgba(140, 236, 255, .14), inset 0 0 0 1px rgba(140, 236, 255, .04);
  opacity: 0;
  pointer-events: none;
  transform: translate3d(0, 0, 0);
  transition: transform 360ms cubic-bezier(.22, 1, .36, 1),
              width 360ms cubic-bezier(.22, 1, .36, 1),
              height 360ms cubic-bezier(.22, 1, .36, 1),
              opacity 180ms ease;
}
@media (prefers-reduced-motion: reduce) {
  .lumaris-nav-bubble { transition: none }
}
.lumaris-nav-bubble[data-hovering="true"],
.lumaris-nav-bubble[data-hovering="false"] { opacity: 1; }
`;

const NAV_ITEM_SELECTOR = "button[class$='-nav'], a[class$='-nav'], .ws-seg";
const ACTIVE_SELECTOR = "[data-active='true'], .active, .is-active, [aria-current]";

function ensureIndicatorStyles() {
  if (document.getElementById("lumaris-nav-indicator-styles")) return;
  const style = document.createElement("style");
  style.id = "lumaris-nav-indicator-styles";
  style.textContent = NAV_INDICATOR_STYLE;
  document.head.appendChild(style);
}

function navItemsOf(container) {
  return [...container.querySelectorAll(NAV_ITEM_SELECTOR)];
}

function activeItemOf(container) {
  return container.querySelector(ACTIVE_SELECTOR) || navItemsOf(container)[0] || null;
}

function effectiveZoom(element) {
  let zoom = 1;
  for (let current = element; current; current = current.parentElement) {
    const value = getComputedStyle(current).zoom;
    const parsed = Number.parseFloat(value);
    if (!Number.isFinite(parsed) || parsed <= 0) continue;
    zoom *= value.endsWith("%") ? parsed / 100 : parsed;
  }
  return zoom;
}

export function attachNavIndicator(container) {
  if (!container) return;
  const items = navItemsOf(container);
  if (!items.length) return;

  // Bubble needs a positioned ancestor to measure against.
  if (getComputedStyle(container).position === "static") {
    container.style.position = "relative";
  }

  ensureIndicatorStyles();

  // Ré-attach idempotent : des items ajoutés après le premier attach
  // (sous-menus construits en JS) doivent rejoindre la même bulle.
  container.querySelector(":scope > .lumaris-nav-bubble")?.remove();
  container._navIndicatorObserver?.disconnect();

  const bubble = document.createElement("span");
  bubble.className = "lumaris-nav-bubble";
  bubble.dataset.hovering = "false";
  bubble.setAttribute("aria-hidden", "true");
  container.appendChild(bubble);

  const move = (item, hovering) => {
    if (!item || container.hidden) return;
    const boxRect = container.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    if (!itemRect.width || !itemRect.height) return;
    const zoom = effectiveZoom(container);
    const style = getComputedStyle(container);
    const borderLeft = Number.parseFloat(style.borderLeftWidth) || 0;
    const borderTop = Number.parseFloat(style.borderTopWidth) || 0;
    bubble.dataset.hovering = String(hovering);
    bubble.style.width = `${itemRect.width / zoom}px`;
    bubble.style.height = `${itemRect.height / zoom}px`;
    bubble.style.transform = `translate3d(${(itemRect.left - boxRect.left) / zoom + container.scrollLeft - borderLeft}px, ${(itemRect.top - boxRect.top) / zoom + container.scrollTop - borderTop}px, 0)`;
  };

  items.forEach((item) => {
    item.addEventListener("pointerenter", () => move(item, true));
    item.addEventListener("focus", () => move(item, true));
  });
  container.addEventListener("pointerleave", () => move(activeItemOf(container), false));

  // Keep the bubble glued to the active item when scripts flip
  // data-active/class, and re-measure when visibility toggles.
  const observer = new MutationObserver(() => {
    if (container.matches(":hover")) return;
    move(activeItemOf(container), false);
  });
  observer.observe(container, {
    attributes: true,
    subtree: true,
    attributeFilter: ["data-active", "class", "aria-current", "hidden"],
  });
  container._navIndicatorObserver = observer;

  // Wrapping and font loading can move buttons without resizing the window.
  const layout = new ResizeObserver(() => {
    const hover = items.find(item => item.matches(":hover, :focus-visible"));
    move(hover || activeItemOf(container), !!hover);
  });
  layout.observe(container);
  items.forEach(item => layout.observe(item));
  container.dataset.navIndicator = "1";
}

export function initNavIndicators(root = document) {
  const containers = root.querySelectorAll(
    "aside[class$='-sidebar'], nav[class$='-sidebar'], .ws-segmented"
  );
  containers.forEach(attachNavIndicator);
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => initNavIndicators());
  } else {
    initNavIndicators();
  }
}
