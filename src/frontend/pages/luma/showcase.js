import { createLumaGalaxy } from "../../account-pages/luma/galaxy.js";

const canvases = [...document.querySelectorAll("canvas[data-luma-galaxy]")];
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

function mount(canvas) {
  let galaxy = null;
  const start = () => {
    if (!galaxy && !reduceMotion.matches) galaxy = createLumaGalaxy(canvas);
  };
  const stop = () => {
    galaxy?.stop();
    galaxy = null;
  };

  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) start();
      else stop();
    }, { rootMargin: "120px 0px", threshold: 0.05 });
    observer.observe(canvas);
  } else {
    start();
  }

  reduceMotion.addEventListener?.("change", () => {
    if (reduceMotion.matches) stop();
    else if (canvas.getBoundingClientRect().top < innerHeight && canvas.getBoundingClientRect().bottom > 0) start();
  });
}

canvases.forEach(mount);
