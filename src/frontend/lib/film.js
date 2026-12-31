// Aperçu animé de Lumaris, pour chaque élément [data-film].
// Les images sont dessinées dans un canvas : le navigateur n'ajoute donc ni
// lecteur, ni bouton. La lecture suit la présence à l'écran.
const BASE = "https://shared-assets.lumaris.fr.eu.org/presentation/";
const ICONS = {
  pause: '<path d="M8 5v14M16 5v14"/>',
  play: '<path d="M7 4.5v15l12-7.5z"/>',
  sound: '<path d="M4 9v6h4l5 4V5L8 9zM17 9a4 4 0 0 1 0 6M19.5 6.5a8 8 0 0 1 0 11"/>',
  muted: '<path d="M4 9v6h4l5 4V5L8 9zM17 9.5l5 5M22 9.5l-5 5"/>',
};
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches ||
  document.documentElement.dataset.lumarisReduceMotion === "true";

function mount(box) {
  box.innerHTML = `<canvas aria-hidden="true"></canvas>
    <div class="film-bar">
      <button type="button"></button>
      <input type="range" min="0" max="1" step="0.05" value="0" aria-label="Position dans l’aperçu">
      <button type="button"></button>
    </div>`;
  const canvas = box.querySelector("canvas");
  const context = canvas.getContext("2d");
  const cursor = box.querySelector("input");
  const [toggle, sound] = box.querySelectorAll("button");

  const film = document.createElement("video");
  film.muted = true;
  film.loop = true;
  film.playsInline = true;
  film.disableRemotePlayback = true;

  const sources = ["lumaris.mp4", "lumaris-mobile.mp4"];
  if (matchMedia("(max-width: 760px)").matches) sources.reverse();
  let wanted = !calm();  // Lecture souhaitée : seul le bouton Pause la retire.
  let visible = false;
  let held = false;      // Le curseur est tenu.
  let target = null;     // Dernière position demandée pendant un déplacement.
  let frame = 0;
  let drawnAt = -1;
  let failed = false;

  function icon(button, name, label) {
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
    button.setAttribute("aria-label", label);
  }
  function buttons() {
    icon(toggle, wanted ? "pause" : "play", wanted ? "Mettre en pause" : "Lancer");
    icon(sound, film.muted ? "muted" : "sound", film.muted ? "Activer le son" : "Couper le son");
    box.classList.toggle("idle", !wanted);
  }

  function paint(image, width, height) {
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.drawImage(image, 0, 0, width, height);
    box.classList.add("ready");
  }
  function showCursor(time) {
    if (!film.duration) return;
    cursor.style.setProperty("--p", `${time / film.duration * 100}%`);
    const seconds = Math.floor(time);
    cursor.setAttribute("aria-valuetext", `${Math.floor(seconds / 60)} min ${seconds % 60} s`);
  }
  function draw() {
    if (film.readyState < 2 || film.currentTime === drawnAt) return;
    // La première image est presque noire : à l'arrêt, l'image fixe la remplace.
    if (!wanted && film.currentTime === 0) return;
    drawnAt = film.currentTime;
    paint(film, film.videoWidth, film.videoHeight);
    if (!held && !film.seeking) {
      cursor.value = drawnAt;
      showCursor(drawnAt);
    }
  }
  function loop() {
    draw();
    frame = film.paused ? 0 : requestAnimationFrame(loop);
  }

  function load() {
    if (film.src || failed) return;
    film.preload = "auto";
    film.src = BASE + sources[0];
  }
  async function sync() {
    if (failed) return;
    if (!wanted || !visible || held || document.hidden) return film.pause();
    load();
    try { await film.play(); }
    catch (error) {
      // Refus du navigateur (économie d'énergie) : le bouton prend le relais.
      if (error?.name === "NotAllowedError") { wanted = false; still(); buttons(); }
    }
  }
  function still() {
    const image = new Image();
    image.onload = () => {
      if (drawnAt <= 0) paint(image, image.naturalWidth, image.naturalHeight);
    };
    image.src = BASE + "affiche.jpg";
  }
  function seek(time) {
    target = time;
    load();
    if (film.readyState && !film.seeking) {
      film.currentTime = target;
      target = null;
    }
  }

  film.addEventListener("loadedmetadata", () => {
    cursor.max = film.duration;
    if (target !== null) seek(Math.min(target, film.duration));
  });
  film.addEventListener("loadeddata", draw);
  film.addEventListener("play", () => { if (!frame) frame = requestAnimationFrame(loop); });
  film.addEventListener("seeked", () => {
    if (target !== null) seek(target);
    else draw();
  });
  film.addEventListener("error", () => {
    sources.shift();
    if (sources.length) {
      film.src = BASE + sources[0];
      sync();
      return;
    }
    failed = true;
    box.classList.remove("ready");
    box.innerHTML = '<p class="film-error" role="status">L’aperçu animé est indisponible pour le moment.</p>';
  });

  toggle.addEventListener("click", () => { wanted = !wanted; buttons(); sync(); });
  sound.addEventListener("click", () => { film.muted = !film.muted; buttons(); });
  cursor.addEventListener("pointerdown", () => { held = true; sync(); });
  cursor.addEventListener("input", () => {
    showCursor(Number(cursor.value));
    seek(Number(cursor.value));
  });
  const release = () => { if (held) { held = false; sync(); } };
  for (const name of ["pointerup", "pointercancel", "change", "blur"]) cursor.addEventListener(name, release);

  // Au doigt, toucher l'image affiche le curseur quelques secondes.
  let hide;
  box.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse") return;
    box.classList.add("show");
    clearTimeout(hide);
    hide = setTimeout(() => box.classList.remove("show"), 4000);
  });

  document.addEventListener("visibilitychange", sync);
  // Un onglet masqué compte aussi comme « hors de l'écran ».
  new IntersectionObserver((entries) => {
    visible = entries.at(-1).intersectionRatio >= 0.3;
    if (visible && !wanted && !film.src) { load(); still(); }
    sync();
  }, { threshold: [0, 0.3] }).observe(box);
  buttons();
}

document.querySelectorAll("[data-film]").forEach(mount);
