// « Ce qu'ils peuvent faire » : l'aperçu démarre dès l'ouverture de l'onglet
// et s'arrête quand on le quitte. Rien n'est téléchargé avant.
const $ = (id) => document.getElementById(id);
const film = $("childFilm");
const toggle = $("childFilmToggle");
const sound = $("childFilmSound");
const calm = matchMedia("(prefers-reduced-motion: reduce)");
let wanted = false;
let opened = false;

const isOpen = () => location.hash === "#possibilites";

async function sync() {
  if (isOpen() && !document.hidden && wanted) {
    try { await film.play(); }
    catch (error) {
      // Lecture refusée (économie d'énergie, par exemple) : le bouton prend le relais.
      if (error?.name !== "AbortError") { wanted = false; showStill(); }
    }
  } else film.pause();
  toggle.textContent = wanted ? "Pause" : "Lancer";
}

function showStill() {
  film.poster = film.dataset.poster;
  film.classList.add("ready");
}

function openTab() {
  if (isOpen() === opened) return;
  opened = isOpen();
  if (opened) {
    if (film.readyState) film.currentTime = 0;
    wanted = !calm.matches && document.documentElement.dataset.lumarisReduceMotion !== "true";
    if (!wanted) showStill();
  }
  sync();
}

film.addEventListener("playing", () => film.classList.add("ready"));
// L'erreur arrive sur la dernière source quand aucune ne peut être lue.
film.querySelector("source:last-of-type").addEventListener("error", () => {
  $("childFilmFrame").hidden = true;
  $("childFilmActions").hidden = true;
  $("childFilmError").hidden = false;
});
toggle.addEventListener("click", () => { wanted = !wanted; sync(); });
sound.addEventListener("click", () => {
  film.muted = !film.muted;
  sound.setAttribute("aria-pressed", String(!film.muted));
  sound.textContent = film.muted ? "Activer le son" : "Couper le son";
});
document.addEventListener("visibilitychange", sync);
window.addEventListener("hashchange", openTab);
openTab();
