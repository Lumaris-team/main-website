import { authedFetch } from "/lib/auth.js";
// /pages/luma/ désigne la page publique : le module de l'espace est ici.
import { createLumaGalaxy } from "/account-pages/luma/galaxy.js";
import { hostedSpeech, speakWithBrowser, announcementFor, ANNOUNCE_DELAY, LONG_REQUEST_LINE } from "/lib/luma-voice.js";

const $ = (id) => document.getElementById(id);
const canvas = $("parentLumaGalaxy");
const galaxy = createLumaGalaxy(canvas);
const state = {
  busy: false, muted: false, voiceSession: false, starting: false, recording: false, recorder: null,
  stream: null, chunks: [], audioContext: null, playbackContext: null, analyser: null, meterFrame: 0,
  startedAt: 0, lastVoiceAt: 0, heardVoice: false, audio: null, speechStop: null,
  speechQueue: Promise.resolve(), generation: 0,
};

function setPhase(phase, label) { galaxy.setPhase(phase); $("parentLumaPhase").textContent = label; }
function appendMessage(role, text) {
  const row = document.createElement("div");
  row.className = `parent-luma-message ${role}`;
  row.textContent = text;
  $("parentLumaMessages").append(row);
  $("parentLumaMessages").scrollTop = $("parentLumaMessages").scrollHeight;
}
function setReply(text) {
  const reply = $("parentLumaReply");
  reply.textContent = text;
  reply.hidden = !text;
}
// La galaxie sert de commande vocale : la toucher coupe ou reprend l'écoute.
function updateMic(active) {
  canvas.setAttribute("aria-label", active ? "Mettre le micro en pause" : "Parler à Luma");
}
async function post(path, body) {
  const response = await authedFetch(path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store",
  });
  const payload = await response.json().catch(() => ({}));
  const data = payload?.resp ?? payload;
  if (!response.ok || data?.error) throw new Error(data?.error || `Erreur ${response.status}`);
  return data;
}

function stopSpeech() {
  state.generation++;
  state.speechQueue = Promise.resolve();
  state.speechStop?.(); state.speechStop = null;
  if (state.audio) { try { state.audio.stop(); } catch {} try { state.audio.disconnect(); } catch {} state.audio = null; }
}
function unlockPlayback() {
  const AudioContextType = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextType) return;
  try {
    state.playbackContext ||= new AudioContextType();
    if (state.playbackContext.state === "suspended") state.playbackContext.resume().catch(() => {});
  } catch { /* The voice route will report playback errors if the browser blocks audio. */ }
}
for (const name of ["pointerdown", "keydown", "touchend"]) document.addEventListener(name, unlockPlayback, { capture: true, passive: true });
function speak(text, phase = "speaking", label = "JE TE RÉPONDS") {
  const phrase = String(text || "").trim();
  // Rien n'est lu à voix haute depuis un autre onglet de l'espace parents.
  if (!phrase || state.muted || document.hidden || location.hash !== "#luma") return state.speechQueue;
  const generation = state.generation;
  state.speechQueue = state.speechQueue.then(async () => {
    if (generation !== state.generation || state.muted) return;
    setPhase(phase, label);
    const encoded = await hostedSpeech((body) => post("/api/luma/speak", body), phrase);
    if (generation !== state.generation || state.muted) return;
    if (!encoded) {
      await speakWithBrowser(phrase, (stop) => { state.speechStop = stop; });
      if (generation === state.generation) state.speechStop = null;
      return;
    }
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    unlockPlayback();
    if (!state.playbackContext) throw new Error("La lecture vocale n’est pas disponible dans ce navigateur.");
    if (state.playbackContext.state === "suspended") await state.playbackContext.resume();
    const audioData = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const buffer = await state.playbackContext.decodeAudioData(audioData);
    if (generation !== state.generation || state.muted) return;
    const source = state.playbackContext.createBufferSource();
    source.buffer = buffer;
    source.connect(state.playbackContext.destination);
    state.audio = source;
    await new Promise((resolve, reject) => {
      state.speechStop = resolve;
      source.onended = resolve;
      try { source.start(0); } catch (error) { reject(error); }
    }).finally(() => {
      state.speechStop = null;
      try { source.disconnect(); } catch {}
      state.audio = null;
    });
  }).catch((error) => {
    $("parentLumaStatus").textContent = error?.message || "La voix de Luma est indisponible.";
  });
  return state.speechQueue;
}

async function send(raw, fromVoice = false) {
  const text = String(raw || "").trim();
  if (!text || state.busy) return;
  state.busy = true;
  $("parentLumaInput").disabled = true;
  // Une question écrite pendant l'écoute remplace l'enregistrement en cours.
  discardRecording();
  $("parentLumaStatus").textContent = "Luma consulte les données autorisées en lecture seule…";
  appendMessage("user", text);
  setReply("");
  setPhase("thinking", "LUMA RÉFLÉCHIT");
  // Luma prévient seulement quand la demande s'annonce longue, ou dure déjà.
  const announce = (line) => { speak(line, "thinking", "J’ANALYSE"); };
  const announcement = announcementFor(text, "parent");
  let slowTimer = 0;
  if (announcement) announce(announcement);
  else slowTimer = setTimeout(() => announce(LONG_REQUEST_LINE), ANNOUNCE_DELAY);
  try {
    const result = await post("/api/luma/turn", { text });
    clearTimeout(slowTimer);
    const reply = String(result.text || "Je n’ai pas pu répondre pour le moment.");
    if (result.show !== false) {
      appendMessage("assistant", reply);
      setReply(reply);
    }
    if (result.show !== false) await speak(reply);
    await state.speechQueue;
  } catch (error) {
    const message = error?.message || "Luma est indisponible.";
    appendMessage("assistant", message);
    setReply(message);
    $("parentLumaStatus").textContent = message;
  } finally {
    clearTimeout(slowTimer);
    state.busy = false;
    $("parentLumaInput").disabled = false;
    if (!state.recording) setPhase("ready", "TOUCHE LA GALAXIE POUR PARLER");
    if (state.voiceSession) startRecording();
  }
  if (!fromVoice) $("parentLumaInput").focus();
}

function stopMeter() {
  cancelAnimationFrame(state.meterFrame);
  state.meterFrame = 0;
  if (state.audioContext) { state.audioContext.close().catch(() => {}); state.audioContext = null; }
  state.analyser = null;
}
function closeRecorder() {
  stopMeter();
  for (const track of state.stream?.getTracks?.() || []) track.stop();
  state.stream = null;
  state.recorder = null;
  state.recording = false;
  updateMic(false);
}
function discardRecording() {
  if (state.recorder?.state === "recording") { state.recording = false; state.recorder.stop(); }
  if (state.stream) closeRecorder();
}
async function startRecording() {
  if (state.busy || state.recording || state.starting || !state.voiceSession) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    state.voiceSession = false;
    updateMic(false);
    $("parentLumaStatus").textContent = "La capture vocale n’est pas disponible dans ce navigateur. Tu peux écrire ta question.";
    return;
  }
  state.starting = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    // L'onglet a pu être quitté pendant la demande d'autorisation.
    if (!state.voiceSession || state.busy) { for (const track of stream.getTracks()) track.stop(); return; }
    state.stream = stream;
    state.chunks = [];
    const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((item) => MediaRecorder.isTypeSupported?.(item));
    state.recorder = mime ? new MediaRecorder(state.stream, { mimeType: mime }) : new MediaRecorder(state.stream);
    state.recorder.addEventListener("dataavailable", (event) => { if (event.data?.size) state.chunks.push(event.data); });
    state.recorder.start(250);
    state.audioContext = new AudioContext();
    if (state.audioContext.state === "suspended") state.audioContext.resume().catch(() => {});
    const source = state.audioContext.createMediaStreamSource(state.stream);
    state.analyser = state.audioContext.createAnalyser();
    state.analyser.fftSize = 512;
    source.connect(state.analyser);
    state.startedAt = performance.now();
    state.lastVoiceAt = state.startedAt;
    state.heardVoice = false;
    state.recording = true;
    updateMic(true);
    setPhase("listening", "JE T’ÉCOUTE");
    $("parentLumaStatus").textContent = "Parle naturellement. Luma attend la fin de ta phrase et coupe le micro après 20 secondes sans parole.";
    const values = new Uint8Array(state.analyser.frequencyBinCount);
    const meter = () => {
      if (!state.recording || !state.analyser) return;
      state.analyser.getByteTimeDomainData(values);
      let sum = 0;
      for (const value of values) { const sample = (value - 128) / 128; sum += sample * sample; }
      if (Math.sqrt(sum / values.length) > 0.045) { state.heardVoice = true; state.lastVoiceAt = performance.now(); }
      const now = performance.now();
      if (state.heardVoice && now - state.lastVoiceAt >= 3000) { stopAndTranscribe(); return; }
      if (!state.heardVoice && now - state.startedAt >= 20_000) {
        state.voiceSession = false;
        closeRecorder();
        setPhase("ready", "MICRO EN PAUSE");
        $("parentLumaStatus").textContent = "Micro en pause après 20 secondes sans parole. Touchez la galaxie pour reprendre.";
        return;
      }
      state.meterFrame = requestAnimationFrame(meter);
    };
    meter();
  } catch (error) {
    state.voiceSession = false;
    closeRecorder();
    setPhase("ready", "MICRO EN PAUSE");
    $("parentLumaStatus").textContent = "Autorisez le micro pour ce site, puis touchez la galaxie. Vous pouvez aussi écrire votre question.";
  } finally {
    state.starting = false;
  }
}
function stopAndTranscribe() {
  const recorder = state.recorder;
  if (!recorder || !state.recording) return;
  state.recording = false;
  stopMeter();
  updateMic(false);
  setPhase("thinking", "JE PRÉPARE TA QUESTION");
  recorder.addEventListener("stop", async () => {
    const blob = new Blob(state.chunks, { type: recorder.mimeType || "audio/webm" });
    closeRecorder();
    try {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
      const result = await post("/api/luma/transcribe", { audio: btoa(binary), mime: blob.type || "audio/webm", lang: "fr" });
      const text = String(result.text || result.transcription || "").trim();
      if (text) await send(text, true);
      else {
        state.voiceSession = false;
        $("parentLumaStatus").textContent = "Je n’ai pas entendu de phrase. Touchez la galaxie pour réessayer, ou écrivez votre question.";
        setPhase("ready", "MICRO EN PAUSE");
      }
    } catch (error) {
      state.voiceSession = false;
      $("parentLumaStatus").textContent = error?.message || "La transcription est indisponible.";
      setPhase("ready", "TOUCHE LA GALAXIE POUR PARLER");
    }
  }, { once: true });
  recorder.stop();
}

$("parentLumaForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = $("parentLumaInput");
  const text = input.value.trim();
  if (!text || state.busy) return;
  input.value = "";
  send(text).catch(() => {});
});
function stopListening() {
  state.voiceSession = false;
  discardRecording();
}
function toggleListening() {
  if (state.busy) { stopSpeech(); return; } // Toucher pendant une réponse l'interrompt.
  if (state.recording) {
    stopListening();
    setPhase("ready", "MICRO EN PAUSE");
    $("parentLumaStatus").textContent = "Micro en pause. Touchez la galaxie pour reprendre.";
    return;
  }
  state.voiceSession = true;
  startRecording();
}
canvas.addEventListener("click", toggleListening);
canvas.addEventListener("keydown", (event) => {
  if ((event.key !== "Enter" && event.key !== " ") || event.repeat) return;
  event.preventDefault();
  toggleListening();
});
// Luma écoute dès l'ouverture de son onglet, et s'arrête quand on le quitte.
function syncListening() {
  if (location.hash === "#luma" && !document.hidden) {
    state.voiceSession = true;
    startRecording();
  } else {
    stopListening();
    stopSpeech();
  }
}
$("parentLumaMute").addEventListener("click", () => {
  state.muted = !state.muted;
  const button = $("parentLumaMute");
  button.setAttribute("aria-pressed", String(state.muted));
  button.setAttribute("aria-label", state.muted ? "Rétablir la voix de Luma" : "Couper la voix de Luma");
  button.title = state.muted ? "Rétablir la voix" : "Couper la voix";
  if (state.muted) stopSpeech();
  $("parentLumaStatus").textContent = state.muted ? "Voix coupée. Luma continue de répondre dans cette page." : "Voix de Luma rétablie.";
});
document.addEventListener("visibilitychange", syncListening);
window.addEventListener("hashchange", syncListening);
syncListening();
