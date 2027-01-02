// Aperçu animé de Lumaris, pour chaque élément [data-film].
// Dans la page, c'est du HTML sans fond (presentation/film/, dans un cadre isolé) :
// ce fichier lui envoie l'instant à dessiner. En plein écran, la vidéo MP4 prend
// le relais au même instant, puis rend la main au HTML à la fermeture.
const BASE = "https://shared-assets.lumaris.fr.eu.org/presentation/";
const NOW_PLAYING_ART = new URL("../assets/media/lumaris-now-playing.png", import.meta.url).href;
const STILL = 2.2; // Image du titre, montrée tant que rien n'est lancé.
const ICONS = {
  pause: '<path d="M8 5v14M16 5v14"/>',
  play: '<path d="M7 4.5v15l12-7.5z"/>',
  sound: '<path d="M4 9v6h4l5 4V5L8 9zM17 9a4 4 0 0 1 0 6M19.5 6.5a8 8 0 0 1 0 11"/>',
  muted: '<path d="M4 9v6h4l5 4V5L8 9zM17 9.5l5 5M22 9.5l-5 5"/>',
  full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
};
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches ||
  document.documentElement.dataset.lumarisReduceMotion === "true";

const VOLUME_KEY = "lumaris_media_volume";
const MUTED_KEY = "lumaris_luma_voice_muted";
const readStoredVolume = () => {
  try {
    const raw = localStorage.getItem(VOLUME_KEY);
    if (raw === null) return 1;
    const value = Number(raw);
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
  } catch { return 1; }
};
const writeStoredVolume = (value) => {
  try { localStorage.setItem(VOLUME_KEY, String(Math.min(1, Math.max(0, value)))); } catch { /* private browsing */ }
};
const readStoredMuted = () => {
  try { return localStorage.getItem(MUTED_KEY) === "true"; } catch { return false; }
};
const writeStoredMuted = (value) => {
  try { localStorage.setItem(MUTED_KEY, String(Boolean(value))); } catch { /* private browsing */ }
};

function mount(box) {
  box.innerHTML = `<iframe title="Aperçu animé de Lumaris" tabindex="-1" aria-hidden="true" sandbox="allow-scripts"></iframe>
    <video tabindex="-1" aria-hidden="true" preload="none" playsinline loop></video>
    <div class="film-bar">
      <button type="button"></button>
      <input type="range" min="0" max="1" step="0.05" value="0" aria-label="Position dans l’aperçu">
      <button type="button"></button>
      <button type="button" class="film-full"></button>
    </div>`;
  const page = box.querySelector("iframe");
  const video = box.querySelector("video");
  const cursor = box.querySelector("input");
  const [toggle, sound, expand] = box.querySelectorAll("button");
  const audio = new Audio();

  function setMediaMetadata() {
    if (!("mediaSession" in navigator) || typeof MediaMetadata !== "function") return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: "Présentation de Lumaris",
      artist: "Lumaris",
      artwork: [{ src: NOW_PLAYING_ART, sizes: "768x768", type: "image/png" }],
    });
  }

  let time = 0;
  let duration = 0;      // Connue quand la version HTML est prête.
  let wanted = !calm();  // Lecture souhaitée : seul le bouton Pause la retire.
  // Aucune API web ne permet de lire le volume global du système.
  // On synchronise uniquement les réglages audio accessibles à Lumaris (volume média & muet).
  let volume = readStoredVolume();
  let muted = readStoredMuted();
  audio.volume = volume;
  audio.muted = muted;
  video.volume = volume;
  video.muted = muted;
  let blocked = false;   // Le navigateur attend un premier geste avant tout son.
  let visible = false;
  let held = false;      // Le curseur est tenu.
  let full = false;      // La vidéo occupe tout l'écran.
  let placed = false;    // La vidéo est bien calée sur l'instant demandé.
  let failed = false;
  let frame = 0;
  let before = 0;

  function icon(button, name, label) {
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
    button.setAttribute("aria-label", label);
  }
  function buttons() {
    icon(toggle, wanted ? "pause" : "play", wanted ? "Mettre en pause" : "Lancer");
    const silent = muted || blocked;
    icon(sound, silent ? "muted" : "sound", silent ? "Activer le son" : "Couper le son");
    box.classList.toggle("idle", !wanted);
  }

  function show() {
    if (!duration) return;
    page.contentWindow.postMessage({ film: !wanted && !time ? STILL : time }, "*");
    if (!held) cursor.value = time;
    cursor.style.setProperty("--p", `${time / duration * 100}%`);
    const seconds = Math.floor(time);
    cursor.setAttribute("aria-valuetext", `${Math.floor(seconds / 60)} min ${seconds % 60} s`);
  }

  // ---------- Lecture dans la page ----------
  const running = () => duration > 0 && wanted && visible && !held && !full && !document.hidden;

  function loop(now) {
    if (!running()) { frame = 0; return; }
    let step = Math.min(0.1, Math.max(0, (now - before) / 1000));
    before = now;
    if (!muted && !blocked && !audio.paused && !audio.ended) {
      const gap = audio.currentTime - time;
      // Le son charge : l'image l'attend. Sinon elle le suit, sans à-coups.
      if (audio.seeking || audio.readyState < 3) step = 0;
      else if (Math.abs(gap) > 0.3) audio.currentTime = time;
      else step = Math.max(0, step + gap * 0.1);
    }
    time += step;
    if (time >= duration) {
      time = 0;
      playSound();
    }
    show();
    frame = requestAnimationFrame(loop);
  }

  function playSound() {
    audio.volume = volume;
    audio.muted = muted;
    if (muted || blocked) return audio.pause();
    if (!audio.src) audio.src = `${BASE}lumaris.m4a`;
    if (Math.abs(audio.currentTime - time) > 0.3) audio.currentTime = time;
    audio.play().catch((error) => {
      if (error?.name === "NotAllowedError") { blocked = true; buttons(); }
    });
  }

  function sync() {
    if (failed) return;
    if (visible) load();
    if (!running()) return audio.pause();
    playSound();
    if (frame) return;
    before = performance.now();
    frame = requestAnimationFrame(loop);
  }

  function fail() {
    failed = true;
    audio.pause();
    box.classList.remove("ready");
    box.innerHTML = '<p class="film-error" role="status">L’aperçu animé est indisponible pour le moment.</p>';
  }
  function load() {
    if (page.src) return;
    page.addEventListener("load", () => setTimeout(() => { if (!duration) fail(); }, 15000), { once: true });
    page.src = `${BASE}film/`;
  }
  addEventListener("message", (event) => {
    if (failed || duration || event.source !== page.contentWindow || !(event.data?.duration > 0)) return;
    duration = event.data.duration;
    cursor.max = duration;
    box.classList.add("ready");
    loadVideo();
    show();
    sync();
  });

  // ---------- Plein écran ----------
  const sources = ["lumaris.mp4", "lumaris-mobile.mp4"];
  if (matchMedia("(max-width: 760px)").matches) sources.reverse();
  const askFull = video.requestFullscreen || video.webkitRequestFullscreen;

  // Seules la durée et les dimensions sont chargées avant le premier plein écran.
  function loadVideo() {
    video.preload = "metadata";
    video.poster = `${BASE}affiche.jpg`;
    video.src = BASE + sources[0];
  }
  video.addEventListener("play", setMediaMetadata);
  function place() {
    if (!full || !video.readyState) return;
    video.currentTime = Math.min(time, video.duration - 0.05);
    placed = true;
  }
  async function openFull() {
    if (full || !duration) return;
    full = true;
    placed = false;
    sync();
    video.controls = true;
    video.muted = muted;
    video.volume = volume;
    place();
    // La lecture et le plein écran doivent être demandés pendant le clic.
    if (wanted) video.play().catch(() => {});
    try {
      if (askFull) await askFull.call(video);
      else video.webkitEnterFullscreen(); // iPhone
    } catch { closeFull(); }
  }
  function closeFull() {
    if (!full) return;
    if (placed) time = Math.min(video.currentTime, duration - 0.05);
    // L'iPhone met toujours en pause à la fermeture : ce n'est pas un choix du visiteur.
    if (askFull && placed) wanted = !video.paused;
    muted = video.muted;
    volume = Number.isFinite(video.volume) ? Math.min(1, Math.max(0, video.volume)) : volume;
    audio.muted = muted;
    audio.volume = volume;
    writeStoredMuted(muted);
    writeStoredVolume(volume);
    full = false;
    video.pause();
    video.controls = false;
    buttons();
    show();
    sync();
  }
  function fullChanged() {
    if ((document.fullscreenElement || document.webkitFullscreenElement) !== video) closeFull();
  }
  video.addEventListener("loadedmetadata", place);
  video.addEventListener("volumechange", () => {
    if (!full) return;
    volume = Number.isFinite(video.volume) ? Math.min(1, Math.max(0, video.volume)) : volume;
    muted = video.muted;
    audio.volume = volume;
    audio.muted = muted;
    writeStoredVolume(volume);
    writeStoredMuted(muted);
    buttons();
  });
  video.addEventListener("error", () => {
    sources.shift();
    if (sources.length) {
      video.src = BASE + sources[0];
      if (full && wanted) video.play().catch(() => {});
      return;
    }
    // Sans vidéo, l'aperçu HTML continue simplement sans plein écran.
    expand.hidden = true;
    if (document.fullscreenElement === video) document.exitFullscreen();
    closeFull();
  });
  document.addEventListener("fullscreenchange", fullChanged);
  document.addEventListener("webkitfullscreenchange", fullChanged);
  video.addEventListener("webkitendfullscreen", closeFull);

  // ---------- Commandes ----------
  toggle.addEventListener("click", () => { wanted = !wanted; buttons(); show(); sync(); });
  sound.addEventListener("click", () => {
    muted = !(muted || blocked);
    blocked = false;
    audio.muted = muted;
    video.muted = muted;
    writeStoredMuted(muted);
    buttons();
    sync();
  });
  window.addEventListener("storage", (event) => {
    if (event.key === VOLUME_KEY) {
      volume = readStoredVolume();
      audio.volume = volume;
      video.volume = volume;
    } else if (event.key === MUTED_KEY) {
      muted = readStoredMuted();
      audio.muted = muted;
      video.muted = muted;
      buttons();
      sync();
    }
  });
  // Dès le premier geste sur la page, le son bloqué par le navigateur revient.
  const unlock = (event) => {
    if (sound.contains(event.target)) return;
    if (!blocked) return;
    blocked = false;
    buttons();
    sync();
  };
  for (const name of ["click", "keydown"]) document.addEventListener(name, unlock, { capture: true });
  audio.addEventListener("error", () => { muted = true; buttons(); });
  audio.addEventListener("play", setMediaMetadata);
  expand.addEventListener("click", openFull);
  cursor.addEventListener("pointerdown", () => { held = true; sync(); });
  cursor.addEventListener("input", () => {
    time = Math.min(Number(cursor.value), Math.max(0, duration - 0.05));
    show();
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
    sync();
  }, { threshold: [0, 0.3] }).observe(box);
  icon(expand, "full", "Plein écran");
  buttons();
}

document.querySelectorAll("[data-film]").forEach(mount);
