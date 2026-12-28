import { authedFetch } from "/lib/auth.js";
import { createLumaGalaxy, paletteColors } from "./galaxy.js";

const $ = (selector) => document.querySelector(selector);
const app = $("#luma-app"), canvas = $("#luma-galaxy"), messages = $("#luma-messages");
const galaxy = createLumaGalaxy(canvas);
const paletteKeys = ["aurora", "ocean", "rose", "solar", "nebula"];
const paletteLabels = { aurora: "Aurore", ocean: "Océan", rose: "Rose", solar: "Solaire", nebula: "Nébuleuse" };
const state = {
  palette: "aurora", mode: "voice", recognition: null, recorder: null, stream: null, chunks: [],
  ignoreEnd: false, pending: null, busy: false, historyLoaded: false, voiceSession: false,
  voiceDraft: "", voiceSubmitted: false, voiceTranscribing: false, silenceTimer: 0, meterFrame: 0, audioContext: null,
  analyser: null, lastVoiceAt: 0,
};

async function api(path, options = {}) {
  const response = await authedFetch(path, options);
  const payload = await response.json().catch(() => ({}));
  const data = payload?.resp ?? payload;
  if (!response.ok || data?.error) throw new Error(data?.error || `Erreur ${response.status}`);
  return data;
}
function setPhase(value, label) { galaxy.setPhase(value); $("#luma-phase").textContent = label; }
function setVoiceLevel(level) { galaxy.setVoiceLevel(level); }
function cancelSpeech() { if ("speechSynthesis" in window) speechSynthesis.cancel(); }
function speechIsActive() { return "speechSynthesis" in window && speechSynthesis.speaking; }
function speak(text, enabled = state.mode === "voice") {
  if (!enabled || !text || !("speechSynthesis" in window)) return;
  const utterance = new SpeechSynthesisUtterance(text);
  const french = speechSynthesis.getVoices().filter(voice => /^fr(?:-|_)/i.test(voice.lang));
  utterance.voice = french.find(voice => /female|am[eé]lie|julie|audrey|marie|samantha|denise|hortense|elo[iï]se|sophie|h[eé]l[eè]ne|catherine|claire|c[eé]line|virginie/i.test(voice.name)) || french.find(voice => /fr-FR/i.test(voice.lang)) || french[0] || null;
  utterance.lang = "fr-FR"; utterance.rate = 0.96; utterance.pitch = 1.08;
  utterance.onstart = () => setPhase("speaking", "JE TE RÉPONDS");
  utterance.onend = () => {
    if (speechSynthesis.speaking) return;
    if (state.voiceSession && state.mode === "voice" && !state.busy) {
      beginVoiceCapture().catch(showError);
    } else setPhase("ready", "PRÊTE QUAND TU VEUX");
  };
  speechSynthesis.speak(utterance);
}
function appendMessage(role, text) {
  const message = document.createElement("div"); message.className = `luma-message ${role}`; message.textContent = text;
  messages.append(message); messages.scrollTop = messages.scrollHeight;
}
function displayPending(pending) {
  state.pending = pending || null; $("#luma-pending").hidden = !pending;
  if (pending) {
    $("#pending-summary").textContent = pending.summary || "Confirmer cette modification";
    const diff = $("#pending-diff"); diff.replaceChildren();
    for (const [key, value] of Object.entries(pending.changes || {})) {
      const line = document.createElement("div"), label = document.createElement("dt"), content = document.createElement("dd");
      label.textContent = key.replaceAll("_", " ");
      const old = pending.before?.[key]; content.textContent = `${old === undefined ? "—" : String(old)}  →  ${String(value)}`;
      line.append(label, content); diff.append(line);
    }
  }
}
function setMode(mode) {
  state.mode = mode;
  const isChat = mode === "chat";
  app.dataset.mode = mode;
  $("#chat-form").hidden = !isChat; $("#talk-button").hidden = isChat;
  $("#mode-toggle").setAttribute("aria-pressed", String(isChat));
  $("#mode-label").textContent = isChat ? "Revenir à la voix" : "Passer en chat";
  if (isChat) { stopVoice(false); cancelSpeech(); setPhase("ready", "MODE CHAT"); $("#chat-input").focus(); }
}
function updateVoiceButton(label, accessibleLabel) {
  $("#talk-label").textContent = label;
  $("#talk-button").setAttribute("aria-label", accessibleLabel);
}
function clearSilenceTimer() {
  if (state.silenceTimer) clearTimeout(state.silenceTimer);
  state.silenceTimer = 0;
}
function stopVoiceMeter() {
  if (state.meterFrame) cancelAnimationFrame(state.meterFrame);
  state.meterFrame = 0; state.analyser = null;
  if (state.audioContext && state.audioContext.state !== "closed") state.audioContext.close().catch(() => {});
  state.audioContext = null;
  state.stream?.getTracks().forEach(track => track.stop()); state.stream = null;
  setVoiceLevel(0);
}
function startVoiceMeter(stream, recorder = null) {
  const AudioContextType = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextType) return;
  const audioContext = new AudioContextType();
  const analyser = audioContext.createAnalyser(); analyser.fftSize = 512;
  audioContext.createMediaStreamSource(stream).connect(analyser);
  state.audioContext = audioContext; state.analyser = analyser; state.lastVoiceAt = performance.now();
  const samples = new Uint8Array(analyser.fftSize);
  const meter = () => {
    if (state.analyser !== analyser) return;
    analyser.getByteTimeDomainData(samples);
    let sum = 0;
    for (const sample of samples) { const normalized = (sample - 128) / 128; sum += normalized * normalized; }
    const rms = Math.sqrt(sum / samples.length);
    setVoiceLevel(Math.min(1, rms * 11));
    const now = performance.now();
    if (rms > 0.018) {
      state.lastVoiceAt = now;
    }
    if (recorder?.state === "recording") {
      if (now - state.lastVoiceAt >= 3000) recorder.stop();
    }
    state.meterFrame = requestAnimationFrame(meter);
  };
  meter();
}
function noSpeechNotice() {
  stopVoice(false); state.voiceSubmitted = true;
  setPhase("ready", "JE N’AI RIEN ENTENDU");
  $("#luma-reply").textContent = "Je ne t’ai pas entendue. Recommence quand tu veux.";
}
function stopVoice(submit = false) {
  if (submit) { finishVoiceNow(); return; }
  state.voiceSession = false; state.ignoreEnd = true; clearSilenceTimer();
  if (state.recognition) { try { state.recognition.abort?.(); } catch { try { state.recognition.stop(); } catch {} } state.recognition = null; }
  if (state.recorder?.state === "recording") { try { state.recorder.stop(); } catch {} }
  state.recorder = null; state.chunks = []; stopVoiceMeter();
  $("#talk-button").classList.remove("is-listening");
  updateVoiceButton("Parler à Luma", "Parler à Luma");
}
function finishVoiceNow() {
  if (state.recorder?.state === "recording") { clearSilenceTimer(); state.recorder.stop(); updateVoiceButton("Transcription…", "Transcription en cours"); return; }
  const text = state.voiceDraft.trim();
  if (text) submitRecognizedVoice(text);
  else noSpeechNotice();
}
function submitRecognizedVoice(text) {
  if (state.voiceSubmitted) return;
  const clean = String(text || "").trim();
  if (!clean) { noSpeechNotice(); return; }
  state.voiceSubmitted = true; clearSilenceTimer();
  const recognition = state.recognition; state.recognition = null;
  if (recognition) { try { recognition.abort?.(); } catch { try { recognition.stop(); } catch {} } }
  stopVoiceMeter(); $("#talk-button").classList.remove("is-listening");
  updateVoiceButton("Luma réfléchit…", "Luma réfléchit");
  send(clean, true);
}
function armSilenceTimer(delay = 3000) {
  clearSilenceTimer();
  state.silenceTimer = setTimeout(() => {
    state.silenceTimer = 0;
    if (state.voiceDraft.trim()) submitRecognizedVoice(state.voiceDraft);
    else noSpeechNotice();
  }, delay);
}
function recognitionConstructor() { return window.SpeechRecognition || window.webkitSpeechRecognition || null; }
async function transcribeRecorder(blob) {
  state.voiceTranscribing = true; $("#talk-button").disabled = true;
  setPhase("thinking", "JE TRANSCRIS");
  try {
    const audio = await new Promise((resolve, reject) => {
      const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
      reader.onerror = reject; reader.readAsDataURL(blob);
    });
    const result = await api("/api/luma/transcribe", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ audio, mime: blob.type || "audio/webm", lang: "fr" }),
    });
    const text = String(result.text || "").trim();
    if (text) { state.voiceSubmitted = true; await send(text, true); }
    else noSpeechNotice();
  } catch (error) { state.voiceSession = false; showError(error); }
  finally { state.voiceTranscribing = false; if (!state.busy) $("#talk-button").disabled = false; }
}
async function startWhisperCapture() {
  if (!window.MediaRecorder || !navigator.mediaDevices?.getUserMedia) throw new Error("Autorise le micro pour parler à Luma.");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  state.stream = stream; state.chunks = [];
  const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find(value => MediaRecorder.isTypeSupported?.(value));
  const recorder = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : undefined);
  state.recorder = recorder;
  recorder.ondataavailable = event => { if (event.data.size) state.chunks.push(event.data); };
  recorder.onstop = async () => {
    const ignored = state.ignoreEnd || state.recorder !== recorder;
    const chunks = state.chunks.splice(0);
    state.recorder = null; stopVoiceMeter(); $("#talk-button").classList.remove("is-listening");
    if (ignored || !chunks.length) return;
    updateVoiceButton("Transcription…", "Transcription en cours");
    await transcribeRecorder(new Blob(chunks, { type: recorder.mimeType || "audio/webm" }));
  };
  startVoiceMeter(stream, recorder);
  recorder.start(250);
}
async function beginVoiceCapture() {
  if (state.mode !== "voice" || state.busy || state.voiceTranscribing || state.recognition || state.recorder?.state === "recording") return;
  state.voiceSession = true; state.voiceDraft = ""; state.voiceSubmitted = false; state.ignoreEnd = false;
  cancelSpeech();
  const Ctor = recognitionConstructor();
  if (Ctor) {
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Autorise le micro pour parler à Luma.");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      state.stream = stream; startVoiceMeter(stream);
      const recognition = new Ctor(); state.recognition = recognition;
      recognition.lang = "fr-FR"; recognition.interimResults = true; recognition.continuous = true; recognition.maxAlternatives = 3;
      recognition.onstart = () => {
        $("#talk-button").classList.add("is-listening"); updateVoiceButton("Je t’écoute", "Terminer et envoyer à Luma");
        setPhase("listening", "JE T’ÉCOUTE · ENVOI APRÈS 3 S DE SILENCE");
        armSilenceTimer(3000);
      };
      recognition.onresult = event => {
        if (state.voiceSubmitted) return;
        const transcript = Array.from(event.results).map(result => result[0]?.transcript || "").join(" ").replace(/\s+/g, " ").trim();
        if (!transcript || transcript === state.voiceDraft) return;
        state.voiceDraft = transcript;
        updateVoiceButton("Je t’écoute · envoi auto", "Je t’écoute, envoi automatique après trois secondes de silence");
        armSilenceTimer();
      };
      recognition.onerror = event => {
        if (event.error === "aborted" || state.voiceSubmitted) return;
        state.voiceSession = false; stopVoiceMeter();
        showError(new Error("La reconnaissance vocale a été interrompue. Vérifie l’autorisation du micro."));
      };
      recognition.onend = () => {
        if (state.voiceSubmitted || !state.voiceSession) return;
        state.recognition = null;
        armSilenceTimer();
      };
      recognition.start();
      return;
    } catch (error) {
      state.recognition = null; stopVoiceMeter();
      if (!window.MediaRecorder) { state.voiceSession = false; throw error; }
    }
  }
  try {
    await startWhisperCapture(); $("#talk-button").classList.add("is-listening");
    updateVoiceButton("Je t’écoute · envoi auto", "Je t’écoute, envoi automatique après trois secondes de silence");
    setPhase("listening", "JE T’ÉCOUTE · ENVOI APRÈS 3 S DE SILENCE");
  } catch (error) { state.voiceSession = false; stopVoiceMeter(); throw error; }
}
async function toggleVoice() {
  if (state.recognition || state.recorder?.state === "recording") { finishVoiceNow(); return; }
  try { await beginVoiceCapture(); }
  catch (error) { showError(error); }
}
async function send(raw, fromVoice = false) {
  const text = String(raw || "").trim(); if (!text || state.busy || !state.historyLoaded) return;
  appendMessage("user", text);
  $("#luma-reply").textContent = text; $("#chat-input").value = ""; state.busy = true;
  setPhase("thinking", "LUMA RÉFLÉCHIT"); $("#talk-button").disabled = true;
  if (state.mode === "voice") speak("Je réfléchis.");
  try {
    const result = await api("/api/luma/turn", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
    const events = Array.isArray(result.events) ? result.events : [];
    $("#luma-events").textContent = "";
    for (const event of events) {
      $("#luma-events").textContent = event.text || "Je vérifie tes données.";
      speak(event.text || "Je regarde tes informations.");
    }
    const reply = result.text || "Je n’ai pas pu répondre pour le moment.";
    $("#luma-reply").textContent = reply; appendMessage("assistant", reply);
    if (result.pending) displayPending(result.pending); else displayPending(null);
    speak(reply);
  } catch (error) { showError(error); }
  finally {
    state.busy = false; $("#talk-button").disabled = state.voiceTranscribing;
    if (state.mode === "voice" && !speechIsActive()) {
      setPhase("ready", "PRÊTE QUAND TU VEUX");
      if (!("speechSynthesis" in window) && state.voiceSession) beginVoiceCapture().catch(showError);
    }
  }
}
function showError(error) { const message = error?.message || "Luma est indisponible."; stopVoice(false); cancelSpeech(); $("#luma-reply").textContent = message; setPhase("ready", "RÉESSAIE QUAND TU VEUX"); state.busy = false; $("#talk-button").disabled = false; }
async function confirmPending(confirm) {
  if (!state.pending) return;
  try {
    const data = await api("/api/luma/confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: state.pending.id, confirm }) });
    const line = confirm && data.confirmed ? "C’est fait." : "D’accord, je n’ai rien changé.";
    appendMessage("assistant", line); $("#luma-reply").textContent = line; speak(line); displayPending(null);
  } catch (error) { showError(error); }
}
async function loadHistory() {
  try {
    const history = await api("/api/luma/history", { method: "GET" });
    for (const message of history.messages || []) if (["user", "assistant"].includes(message.role)) appendMessage(message.role, message.text || "");
    if (history.messages?.length) $("#luma-reply").textContent = history.messages.at(-1)?.text || $("#luma-reply").textContent;
  } catch (error) { showError(error); }
  finally { state.historyLoaded = true; $("#talk-button").disabled = false; $("#chat-input").disabled = false; }
}
async function savePalette(key) {
  state.palette = key; galaxy.setPalette(key); document.documentElement.style.setProperty("--luma-glow", paletteColors(key)[0]);
  document.querySelectorAll(".palette-option").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.palette === key)));
  try { await api("/api/settings/workspace", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ setting: "luma.appearance", value: key }) }); }
  catch (error) { showError(error); }
}
function buildPalettes() {
  const grid = $("#palette-grid");
  for (const key of paletteKeys) {
    const button = document.createElement("button"); button.type = "button"; button.className = "palette-option"; button.dataset.palette = key;
    button.setAttribute("aria-pressed", String(key === state.palette));
    const dot = document.createElement("span"); dot.className = "palette-preview"; dot.style.setProperty("--swatch", paletteColors(key)[0]);
    const label = document.createElement("span"); label.textContent = paletteLabels[key]; button.append(dot, label); button.addEventListener("click", () => savePalette(key)); grid.append(button);
  }
}
async function loadSettings() {
  try {
    const data = await api("/api/settings/workspace", { method: "GET" });
    const value = data?.prefs?.["luma.appearance"]?.value;
    if (paletteKeys.includes(value)) state.palette = value;
  } catch {}
  galaxy.setPalette(state.palette); document.documentElement.style.setProperty("--luma-glow", paletteColors(state.palette)[0]);
  buildPalettes();
}

$("#talk-button").addEventListener("click", toggleVoice);
$("#talk-button").disabled = true;
$("#chat-input").disabled = true;
$("#mode-toggle").addEventListener("click", () => setMode(state.mode === "voice" ? "chat" : "voice"));
$("#chat-form").addEventListener("submit", event => { event.preventDefault(); send($("#chat-input").value); });
$("#settings-open").addEventListener("click", () => $("#luma-settings").showModal());
$("#reset-chat").addEventListener("click", async () => {
  if (!confirm("Effacer toute la conversation Luma ?")) return;
  stopVoice(false); cancelSpeech(); displayPending(null);
  try { await api("/api/luma/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); messages.replaceChildren(); $("#luma-reply").textContent = "Qu’est-ce que tu veux retrouver ou faire dans Lumaris ?"; }
  catch (error) { showError(error); }
});
$("#pending-confirm").addEventListener("click", () => confirmPending(true));
$("#pending-cancel").addEventListener("click", () => confirmPending(false));
$("#luma-orbit").addEventListener("click", event => { if (event.target.closest("button")) return; const orbit = $("#luma-orbit"); orbit.classList.add("is-bumping"); setTimeout(() => orbit.classList.remove("is-bumping"), 300); });
$("#luma-orbit").addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); $("#luma-orbit").click(); } });
document.addEventListener("keydown", event => {
  if (event.code === "Space" && !event.repeat && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) { event.preventDefault(); setMode("chat"); cancelSpeech(); }
  if (event.key === "Escape" && $("#luma-settings").open) $("#luma-settings").close();
});
document.addEventListener("visibilitychange", () => { if (document.hidden) { stopVoice(false); cancelSpeech(); } });
if ("speechSynthesis" in window) speechSynthesis.onvoiceschanged = () => speechSynthesis.getVoices();
setMode("voice");
loadSettings(); loadHistory();
