// Choix du modèle, à côté de la barre de saisie : une bulle ouvre trois niveaux
// (fonction → fournisseur → modèle) qui se déplient au survol, au toucher ou au
// clavier. Rien n'est changé tant qu'un modèle n'est pas choisi.
const CLOSE_DELAY = 260;

export function mountModelMenu({ root, categories, models, current, choose }) {
  const bubble = root.querySelector("[data-model-bubble]");
  const menu = root.querySelector("[data-model-menu]");
  const columns = [...menu.querySelectorAll("[data-level]")];
  const view = { category: null, brand: null };
  let closing = 0;

  const brands = (category) => [...new Set(models(category).map((model) => model.brand))];

  function item(label, { selected, open, note, onPick }) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ai-model-item";
    button.setAttribute("role", "menuitemradio");
    button.setAttribute("aria-checked", String(!!selected));
    button.dataset.open = String(!!open);
    const text = document.createElement("span");
    text.textContent = label;
    button.append(text);
    if (note) {
      const small = document.createElement("small");
      small.textContent = note;
      button.append(small);
    }
    button.addEventListener("click", onPick);
    return button;
  }

  function levelHeading(label) {
    const heading = document.createElement("div");
    heading.className = "ai-model-level-title";
    heading.textContent = label;
    return heading;
  }

  // Rebuild only the levels that depend on the one just changed, so that the
  // hovered button stays in place.
  function draw(from = 0) {
    const chosen = current();
    if (from === 0) {
      columns[0].replaceChildren(levelHeading("Fonction"), ...categories().map(({ id, name }) => {
        const count = models(id).length;
        const button = item(name, {
          selected: id === chosen.category, open: id === view.category,
          note: count ? "" : "indisponible", onPick: () => show(0, id, true),
        });
        button.disabled = !count;
        button.addEventListener("pointerenter", (event) => { if (event.pointerType === "mouse" && count) show(0, id); });
        return button;
      }));
    }
    if (from <= 1) {
      columns[1].replaceChildren(levelHeading("Fournisseur"), ...brands(view.category).map((brand) => {
        const button = item(brand, {
          selected: brand === chosen.brand && view.category === chosen.category,
          open: brand === view.brand, onPick: () => show(1, brand, true),
        });
        button.addEventListener("pointerenter", (event) => { if (event.pointerType === "mouse") show(1, brand); });
        return button;
      }));
    }
    columns[2].replaceChildren(levelHeading("Modèle"), ...models(view.category).filter((model) => model.brand === view.brand).map((model) =>
      item(model.name, {
        selected: model.id === chosen.model && view.category === chosen.category,
        onPick: () => { choose(view.category, view.brand, model.id); close(true); },
      })));
  }

  function mark(level, label) {
    for (const button of columns[level].querySelectorAll("button")) {
      button.dataset.open = String(button.firstChild.textContent === label);
    }
  }

  function show(level, value, focusNext = false) {
    if (level === 0 && view.category !== value) {
      view.category = value;
      view.brand = brands(value)[0] || null;
      mark(0, categories().find((category) => category.id === value)?.name);
      draw(1);
    } else if (level === 1 && view.brand !== value) {
      view.brand = value;
      mark(1, value);
      draw(2);
    }
    if (focusNext) columns[level + 1].querySelector("button:not(:disabled)")?.focus();
  }

  function open(focus = false) {
    clearTimeout(closing);
    if (!menu.hidden) return;
    const chosen = current();
    const fallbackCategory = models(chosen.category).length
      ? chosen.category
      : categories().find(({ id }) => models(id).length)?.id || chosen.category;
    view.category = fallbackCategory;
    const availableBrands = brands(view.category);
    view.brand = availableBrands.includes(chosen.brand) ? chosen.brand : availableBrands[0] || null;
    draw();
    menu.hidden = false;
    bubble.setAttribute("aria-expanded", "true");
    if (focus) (menu.querySelector('[data-level="2"] [aria-checked="true"]') || menu.querySelector("button:not(:disabled)"))?.focus();
  }
  function close(focus = false) {
    clearTimeout(closing);
    menu.hidden = true;
    bubble.setAttribute("aria-expanded", "false");
    if (focus) bubble.focus();
  }

  // Au doigt ou au clavier, un appui ouvre et ferme ; à la souris, le survol suffit.
  let hovered = false;
  root.addEventListener("pointerenter", (event) => { if (event.pointerType === "mouse") { hovered = true; open(); } });
  root.addEventListener("pointerleave", (event) => {
    if (event.pointerType !== "mouse") return;
    hovered = false;
    closing = setTimeout(close, CLOSE_DELAY);
  });
  bubble.addEventListener("click", (event) => {
    if (menu.hidden) open(event.detail === 0);
    else if (!hovered) close();
  });
  document.addEventListener("pointerdown", (event) => { if (!root.contains(event.target)) close(); });
  root.addEventListener("focusout", (event) => {
    if (event.relatedTarget && !root.contains(event.relatedTarget)) close();
  });
  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menu.hidden) { event.preventDefault(); close(true); return; }
    const column = event.target.closest?.("[data-level]");
    if (!column) return;
    const level = Number(column.dataset.level);
    const buttons = [...column.querySelectorAll("button:not(:disabled)")];
    const index = buttons.indexOf(event.target);
    if (event.key === "ArrowDown") buttons[(index + 1) % buttons.length]?.focus();
    else if (event.key === "ArrowUp") buttons[(index - 1 + buttons.length) % buttons.length]?.focus();
    else if (event.key === "ArrowRight" && level < 2) event.target.click();
    else if (event.key === "ArrowLeft" && level > 0) columns[level - 1].querySelector('[data-open="true"]')?.focus();
    else return;
    event.preventDefault();
  });
}
