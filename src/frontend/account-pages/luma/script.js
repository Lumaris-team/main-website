import { authedFetch } from "/lib/auth.js";
import { createLumaGalaxy, paletteColors } from "./galaxy.js";

const $ = (selector) => document.querySelector(selector);
const app = $("#luma-app"), canvas = $("#luma-galaxy"), messages = $("#luma-messages");
const galaxy = createLumaGalaxy(canvas);
const paletteKeys = ["aurora", "ocean", "rose", "solar", "nebula"];
const paletteLabels = { aurora: "Aurore", ocean: "Océan", rose: "Rose", solar: "Solaire", nebula: "Nébuleuse" };
const state = { palette: "aurora", mode: "voice", recognition: null, recorder: null, stream: null, chunks: [], ignoreEnd: false, pending: null, busy: false, historyLoaded: false };

async function api(path, options = {}) {
  const response = await authedFetch(path, options);
  const payload = await response.json().catch(() => ({}));
  const data = payload?.resp ?? payload;
  if (!response.ok || data?.error) throw new Error(data?.error || `Erreur ${response.status}`);
  return data;
}
function setPhase(value, label) { galaxy.setPhase(value); $("#luma-phase").textContent = label; }
function speak(text, enabled = state.mode === "voice") {
  if (!enabled || !text || !("speechSynthesis" in window)) return;
  const utterance = new SpeechSynthesisUtterance(text);
  const french = speechSynthesis.getVoices().filter(voice => /^fr(?:-|_)/i.test(voice.lang));
  utterance.voice = french.find(voice => /female|am[eé]lie|julie|audrey|marie|samantha|denise|hortense|elo[iï]se|sophie|h[eé]l[eè]ne|catherine|claire|c[eé]line|virginie/i.test(voice.name)) || french.find(voice => /fr-FR/i.test(voice.lang)) || french[0] || null;
  utterance.lang = "fr-FR"; utterance.rate = 0.96; utterance.pitch = 1.08;
  utterance.onstart = () => setPhase("speaking", "JE TE RÉPONDS");
  utterance.onend = () => { if (!speechSynthesis.speaking) setPhase("ready", "PRÊTE QUAND TU VEUX"); };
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
  $("#chat-form").hidden = !isChat; $("#talk-button").hidden = isChat;
  $("#mode-toggle").setAttribute("aria-pressed", String(isChat));
  $("#mode-label").textContent = isChat ? "Revenir à la voix" : "Passer en chat";
  if (isChat) { stopVoice(false); speechSynthesis.cancel(); setPhase("ready", "MODE CHAT"); $("#chat-input").focus(); }
}
function stopVoice(submit = false) {
  state.ignoreEnd = !submit;
  if (state.recognition) { try { state.recognition.stop(); } catch {} state.recognition = null; }
  const button = $("#talk-button"); button.classList.remove("is-listening"); $("#talk-label").textContent = "Parler à Luma";
  if (state.recorder?.state === "recording") state.recorder.stop();
  if (!submit) { state.chunks = []; state.stream?.getTracks().forEach(track => track.stop()); state.stream = null; }
}
function recognitionConstructor() { return window.SpeechRecognition || window.webkitSpeechRecognition || null; }
async function startWhisperCapture() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  state.stream = stream; state.chunks = [];
  const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find(value => MediaRecorder.isTypeSupported?.(value));
  const recorder = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : undefined);
  state.recorder = recorder;
  recorder.ondataavailable = event => { if (event.data.size) state.chunks.push(event.data); };
  recorder.onstop = async () => {
    stream.getTracks().forEach(track => track.stop()); state.stream = null;
    if (state.ignoreEnd || !state.chunks.length) return;
    const blob = new Blob(state.chunks, { type: recorder.mimeType || "audio/webm" }); state.chunks = [];
    setPhase("thinking", "JE TRANSCRIS");
    try {
      const audio = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(",")[1] || ""); reader.onerror = reject; reader.readAsDataURL(blob); });
      const result = await api("/api/luma/transcribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ audio, mime: blob.type || "audio/webm", lang: "fr" }) });
      const text = String(result.text || "").trim(); if (text) await send(text, true);
      else { setPhase("ready", "JE N’AI RIEN ENTENDU"); $("#luma-reply").textContent = "Je n’ai rien entendu. Tu peux réessayer."; }
    } catch (error) { showError(error); }
  };
  recorder.start();
}
async function toggleVoice() {
  if (state.recognition || state.recorder?.state === "recording") { stopVoice(true); $("#talk-label").textContent = "Transcription…"; return; }
  speechSynthesis.cancel(); state.ignoreEnd = false;
  const Ctor = recognitionConstructor();
  if (Ctor) {
    const recognition = new Ctor(); state.recognition = recognition; recognition.lang = "fr-FR"; recognition.interimResults = true; recognition.continuous = false; recognition.maxAlternatives = 3;
    recognition.onstart = () => { $("#talk-button").classList.add("is-listening"); $("#talk-label").textContent = "Je t’écoute · terminer"; setPhase("listening", "JE T’ÉCOUTE"); };
    recognition.onresult = event => {
      const result = event.results[event.results.length - 1];
      if (result.isFinal) { state.recognition = null; $("#talk-button").classList.remove("is-listening"); $("#talk-label").textContent = "Luma réfléchit…"; send(result[0].transcript, true); }
      else { $("#luma-reply").textContent = result[0].transcript; }
    };
    recognition.onerror = event => { if (event.error !== "aborted") showError(new Error("La reconnaissance vocale a été interrompue.")); state.recognition = null; $("#talk-button").classList.remove("is-listening"); };
    recognition.onend = () => { state.recognition = null; $("#talk-button").classList.remove("is-listening"); if (!state.busy) $("#talk-label").textContent = "Parler à Luma"; };
    try { recognition.start(); } catch (error) { showError(error); }
  } else {
    try { await startWhisperCapture(); $("#talk-button").classList.add("is-listening"); $("#talk-label").textContent = "Terminer et envoyer"; setPhase("listening", "JE T’ÉCOUTE · BRUIT FILTRÉ"); }
    catch { showError(new Error("Autorise le micro pour parler à Luma.")); }
  }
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
  finally { state.busy = false; $("#talk-button").disabled = false; if (state.mode === "voice" && !speechSynthesis.speaking) setPhase("ready", "PRÊTE QUAND TU VEUX"); }
}
function showError(error) { const message = error?.message || "Luma est indisponible."; $("#luma-reply").textContent = message; setPhase("ready", "RÉESSAIE QUAND TU VEUX"); state.busy = false; $("#talk-button").disabled = false; }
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
  stopVoice(false); speechSynthesis.cancel(); displayPending(null);
  try { await api("/api/luma/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); messages.replaceChildren(); $("#luma-reply").textContent = "Qu’est-ce que tu veux retrouver ou faire dans Lumaris ?"; }
  catch (error) { showError(error); }
});
$("#pending-confirm").addEventListener("click", () => confirmPending(true));
$("#pending-cancel").addEventListener("click", () => confirmPending(false));
$("#luma-orbit").addEventListener("click", event => { if (event.target.closest("button")) return; const orbit = $("#luma-orbit"); orbit.classList.add("is-bumping"); setTimeout(() => orbit.classList.remove("is-bumping"), 300); });
$("#luma-orbit").addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); $("#luma-orbit").click(); } });
document.addEventListener("keydown", event => {
  if (event.code === "Space" && !event.repeat && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) { event.preventDefault(); setMode("chat"); speechSynthesis.cancel(); }
  if (event.key === "Escape" && $("#luma-settings").open) $("#luma-settings").close();
});
document.addEventListener("visibilitychange", () => { if (document.hidden) { stopVoice(false); speechSynthesis.cancel(); } });
if ("speechSynthesis" in window) speechSynthesis.onvoiceschanged = () => speechSynthesis.getVoices();
loadSettings(); loadHistory();
