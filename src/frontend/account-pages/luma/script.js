import { authedFetch } from "/lib/auth.js";
import { createLumaGalaxy, paletteColors } from "./galaxy.js?v=20270101a";
import { WAITING_SENTENCE, announcementFor, expectOwnVoice, micChime, playSpeech, preloadAnnouncements, prepareSpeech } from "/lib/luma-voice.js?v=20270102a";
import { localSpeech, localVoiceSupported, startLocalVoice } from "/lib/local-voice.js";
import "/lib/select.js"; // Lumaris dropdowns for native <select>

async function loadLumaIcons(selector) {
  try { const module = await import("/lib/icons.js"); await module.loadIcons(selector); } catch { /* The voice surface remains usable if shared icons are offline. */ }
}

const $ = (selector) => document.querySelector(selector);
const app = $("#luma-app"), canvas = $("#luma-galaxy"), messages = $("#luma-messages");
const parentMode = app?.dataset.accountRole === "parent";
const galaxy = createLumaGalaxy(canvas);
const paletteKeys = ["aurora", "ocean", "rose", "solar", "nebula"];
const paletteLabels = { aurora: "Aurore", ocean: "Océan", rose: "Rose", solar: "Solaire", nebula: "Nébuleuse" };
const state = {
  palette: "aurora", mode: "voice", writePolicy: parentMode ? "read_only" : "confirm_written", initiative: "balanced", recognition: null, recorder: null, stream: null, chunks: [],
  ignoreEnd: false, pending: null, busy: false, historyLoaded: false, voiceSession: false,
  voiceDraft: "", voiceSubmitted: false, voiceTranscribing: false, silenceTimer: 0, meterFrame: 0, audioContext: null,
  analyser: null, lastVoiceAt: 0, lastSilenceArm: 0, speechDetected: false, silenceExpired: false, listenOnly: false, lockedDraft: "",
  muted: localStorage.getItem("lumaris_luma_voice_muted") === "true", controller: null,
  responseActive: false, responseSpeechDone: false, speechEpoch: 0, captureStarting: false, captureEpoch: 0, confirmationListening: false,
  speechQueue: Promise.resolve(), speechPending: 0, speechStop: null,
  autoConfirm: false, micPaused: false, recognitionBlocked: false, voicedFrames: 0,
  conversationId: null, conversationName: "Luma", conversations: [],
};

async function api(path, options = {}) {
  const response = await authedFetch(path, options);
  const payload = await response.json().catch(() => ({}));
  const data = payload?.resp ?? payload;
  if (!response.ok || data?.error) throw new Error(data?.error || `Erreur ${response.status}`);
  return data;
}
let activePhase = "ready";
function setPhase(value, label) { activePhase = value; galaxy.setPhase(value); $("#luma-phase").textContent = label; }
function setVoiceLevel(level) { galaxy.setVoiceLevel(level); }
function renderVoiceControls() {
  const lock = $("#lock-toggle"), mute = $("#mute-toggle");
  lock.setAttribute("aria-pressed", String(state.listenOnly));
  lock.setAttribute("aria-label", state.listenOnly ? "Désactiver l’écoute seule" : "Activer l’écoute seule");
  lock.title = state.listenOnly ? "Désactiver l’écoute seule" : "Écoute seule";
  $("#luma-orbit").setAttribute("aria-pressed", String(state.listenOnly));
  mute.setAttribute("aria-pressed", String(state.muted));
  mute.setAttribute("aria-label", state.muted ? "Rétablir la voix de Luma" : "Couper la voix de Luma");
  mute.title = state.muted ? "Rétablir la voix" : "Couper la voix";
  app.dataset.listenOnly = String(state.listenOnly);
  const preview = $("#luma-listen-preview");
  const text = [state.lockedDraft, state.voiceDraft].filter(Boolean).join(" ").trim();
  preview.hidden = !state.listenOnly || !text;
  preview.textContent = text;
  if (state.listenOnly) setPhase("listening", "ÉCOUTE SEULE · JE GARDE LE SILENCE");
}
function finishVoiceResponse() {
  state.responseSpeechDone = true;
  if (state.busy) return;
  state.responseActive = false;
  if (state.pending?.confirmation_mode === "direct") {
    state.autoConfirm = false;
    confirmPending(true);
    return;
  }
  if (state.pending?.confirmation_mode === "confirm_voice" && state.mode === "voice" && !state.listenOnly) {
    requestVoiceConfirmation();
    return;
  }
  if (state.mode === "voice" && state.voiceSession) setTimeout(() => {
    // La réponse reste lisible jusqu'à la question suivante.
    if (state.mode === "voice" && state.voiceSession && !state.busy && !speechIsActive()) beginVoiceCapture({ keepReply: true }).catch(showError);
  }, 220);
  else setPhase("ready", state.mode === "voice" ? "TOUCHE LA GALAXIE POUR PARLER" : "PRÊTE QUAND TU VEUX");
}
function cancelSpeech(finishResponse = true) {
  state.speechEpoch++;
  state.speechPending = 0;
  state.speechQueue = Promise.resolve();
  state.speechStop?.(); state.speechStop = null;
  if (finishResponse && state.responseActive) finishVoiceResponse();
}
function speechIsActive() { return state.speechPending > 0; }
// La voix est fabriquée sur l'appareil : gratuite, sans quota, et le texte n'en sort pas.
const requestSpeech = localSpeech;
if (localVoiceSupported()) expectOwnVoice();
function openVoice() {
  return startLocalVoice(percent => {
    const events = $("#luma-events");
    if (percent === null || percent === 100) { if (events.dataset.voice) { events.textContent = ""; delete events.dataset.voice; } return; }
    events.dataset.voice = "loading";
    events.textContent = `J’installe ma voix sur cet appareil, une seule fois : ${percent} %`;
  });
}
// Sans voix, laisser le temps de lire avant de rouvrir le micro.
function readingPause(text) {
  return new Promise(resolve => {
    const timer = setTimeout(resolve, Math.min(9000, 1500 + text.length * 45));
    state.speechStop = () => { clearTimeout(timer); resolve(); };
  });
}
function speak(text, enabled = state.mode === "voice", { final = false, isStale } = {}) {
  if (!enabled || !text || state.muted || state.listenOnly) {
    if (final) finishVoiceResponse();
    return false;
  }
  const phrase = String(text).trim();
  if (!phrase) return false;
  const epoch = state.speechEpoch;
  state.speechPending++;
  // L'audio se prépare tout de suite, même si une autre phrase est en cours.
  const clip = prepareSpeech(requestSpeech, phrase);
  state.speechQueue = state.speechQueue.then(async () => {
    if (epoch !== state.speechEpoch || state.muted) return;
    const heard = await playSpeech(clip, {
      onStop: stop => { state.speechStop = stop; },
      onStart: () => { if (final && epoch === state.speechEpoch) setPhase("speaking", "JE TE RÉPONDS"); },
      isStale: () => epoch !== state.speechEpoch || state.muted || !!isStale?.(),
    });
    if (final && !heard && epoch === state.speechEpoch && !state.muted) {
      setPhase("speaking", "LIS MA RÉPONSE");
      await readingPause(phrase);
    }
    if (epoch === state.speechEpoch) state.speechStop = null;
  }).catch((error) => {
    if (epoch === state.speechEpoch && error?.name !== "AbortError") showError(error);
  }).finally(() => {
    if (epoch === state.speechEpoch) state.speechPending = Math.max(0, state.speechPending - 1);
    if (final && epoch === state.speechEpoch) finishVoiceResponse();
  });
  return true;
}
function appendMessage(role, text) {
  const message = document.createElement("div"); message.className = `luma-message ${role}`; message.textContent = text;
  messages.append(message); messages.scrollTop = messages.scrollHeight;
}
let replyFadeTimer = 0;
function showReply(text) {
  const reply = $("#luma-reply");
  if (!reply) return;
  clearTimeout(replyFadeTimer);
  reply.textContent = String(text || "");
  reply.classList.remove("is-fading");
  reply.classList.add("is-visible");
}
function fadeReply() {
  const reply = $("#luma-reply");
  if (!reply?.classList.contains("is-visible")) return;
  clearTimeout(replyFadeTimer);
  reply.classList.remove("is-visible");
  reply.classList.add("is-fading");
  replyFadeTimer = window.setTimeout(() => {
    reply.classList.remove("is-fading");
    reply.textContent = "";
  }, 380);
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
  $("#chat-form").hidden = !isChat;
  $("#mode-toggle").setAttribute("aria-pressed", String(isChat));
  $("#mode-label").textContent = isChat ? "Revenir à la voix" : "Passer en chat";
  if (isChat) {
    const heard = [state.lockedDraft, state.voiceDraft].filter(Boolean).join(" ").trim();
    if (heard) { $("#chat-input").value = heard; fitChatInput(); }
    state.listenOnly = false; state.lockedDraft = ""; state.responseActive = false;
    state.controller?.abort(); state.controller = null;
    stopVoice(false); cancelSpeech(false); renderVoiceControls(); setPhase("ready", "MODE CHAT"); $("#chat-input").focus();
    fadeReply();
  } else { renderVoiceControls(); fadeReply(); state.micPaused = false; resumeListening(); }
}
// La galaxie sert de commande vocale : seul son libellé accessible change.
function updateVoiceButton(label, accessibleLabel) {
  $("#luma-orbit").setAttribute("aria-label", accessibleLabel || label);
}
function clearSilenceTimer() {
  if (state.silenceTimer) clearTimeout(state.silenceTimer);
  state.silenceTimer = 0;
}
function stopVoiceMeter() {
  const wasListening = !!state.analyser || !!state.stream;
  if (state.meterFrame) cancelAnimationFrame(state.meterFrame);
  state.meterFrame = 0; state.analyser = null;
  if (state.audioContext && state.audioContext.state !== "closed") state.audioContext.close().catch(() => {});
  state.audioContext = null;
  state.stream?.getTracks().forEach(track => track.stop()); state.stream = null;
  if (wasListening) micChime(false);
  setVoiceLevel(0);
}
function startVoiceMeter(stream, recorder = null) {
  const AudioContextType = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextType) return;
  const audioContext = new AudioContextType();
  if (audioContext.state === "suspended") audioContext.resume().catch(() => {});
  const analyser = audioContext.createAnalyser(); analyser.fftSize = 512;
  audioContext.createMediaStreamSource(stream).connect(analyser);
  state.audioContext = audioContext; state.analyser = analyser; state.voicedFrames = 0;
  micChime(true);
  const ignoreChimeUntil = performance.now() + 220;
  const samples = new Uint8Array(analyser.fftSize);
  const meter = () => {
    if (state.analyser !== analyser) return;
    analyser.getByteTimeDomainData(samples);
    let sum = 0;
    for (const sample of samples) { const normalized = (sample - 128) / 128; sum += normalized * normalized; }
    const rms = Math.sqrt(sum / samples.length);
    setVoiceLevel(Math.min(1, rms * 11));
    const now = performance.now();
    if (now >= ignoreChimeUntil && rms > 0.018) {
      state.lastVoiceAt = now;
      // Un bruit bref ne compte pas comme une phrase.
      if (++state.voicedFrames >= 12) state.speechDetected = true;
      if (now - state.lastSilenceArm >= 250) {
        state.lastSilenceArm = now;
        armSilenceTimer(20000);
      }
    }
    if (recorder?.state === "recording") {
      // Sans reconnaissance vocale du navigateur, un court silence termine la phrase.
      if (state.speechDetected && !state.listenOnly && now - state.lastVoiceAt >= 1500) { clearSilenceTimer(); recorder.stop(); return; }
      if (now - state.lastVoiceAt >= 20000) expireVoiceSilence();
    }
    state.meterFrame = requestAnimationFrame(meter);
  };
  meter();
}
function noSpeechNotice() {
  if (state.listenOnly) {
    state.voiceDraft = ""; state.voiceSubmitted = false;
    updateVoiceButton("Je t’écoute", "Écoute seule, Luma ne répond pas");
    renderVoiceControls();
    if (state.voiceSession) setTimeout(() => beginVoiceCapture().catch(showError), 0);
    return;
  }
  if (parentMode && state.voiceSession) {
    stopVoice(false);
    state.voiceSession = true;
    state.voiceSubmitted = false;
    setPhase("listening", "JE T’ÉCOUTE · DÉTECTION DE FIN DE PHRASE");
    setTimeout(() => { if (state.voiceSession) beginVoiceCapture({ keepReply: true }).catch(showError); }, 220);
    return;
  }
  stopVoice(false); state.voiceSubmitted = true;
  setPhase("ready", "MICRO EN PAUSE · TOUCHE LA GALAXIE");
  showReply("Je n’ai rien entendu. Touche la galaxie pour réessayer.");
}
function expireVoiceSilence() {
  if (!state.voiceSession || state.silenceExpired) return;
  state.silenceExpired = true;
  clearSilenceTimer();
  if (state.recorder?.state === "recording") {
    if (!state.speechDetected) {
      if (parentMode) {
        state.recorder.stop();
        return;
      }
      stopVoice(false);
      updateVoiceButton("Micro en pause", "Réactiver le micro");
      renderVoiceControls();
      setPhase("ready", "MICRO EN PAUSE · TOUCHE LA GALAXIE");
      return;
    }
    if (!parentMode) state.voiceSession = false;
    updateVoiceButton("Transcription…", "Transcription avant la mise en pause du micro");
    state.recorder.stop();
    return;
  }
  const text = state.voiceDraft.trim();
  if (state.listenOnly) {
    if (text) state.lockedDraft = [state.lockedDraft, text].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
    state.voiceDraft = "";
    state.voiceSubmitted = true;
    state.voiceSession = false;
    stopVoice(false);
    updateVoiceButton("Micro en pause", "Réactiver le micro");
    renderVoiceControls();
    setPhase("ready", "MICRO EN PAUSE · TOUCHE LA GALAXIE");
    return;
  }
  if (text) {
    state.voiceSession = false;
    submitRecognizedVoice(text);
    return;
  }
  state.voiceSession = false;
  stopVoice(false);
  state.voiceSubmitted = true;
  updateVoiceButton("Parler à Luma", "Réactiver le micro");
  setPhase("ready", "MICRO EN PAUSE · TOUCHE LA GALAXIE");
  showReply("Le micro s’est mis en pause après 20 secondes sans parole. Touche la galaxie pour reprendre.");
}
function stopVoice(submit = false) {
  if (submit) { finishVoiceNow(); return; }
  state.captureEpoch++; state.captureStarting = false;
  state.voiceSession = false; state.ignoreEnd = true; clearSilenceTimer();
  if (state.recognition) { try { state.recognition.abort?.(); } catch { try { state.recognition.stop(); } catch {} } state.recognition = null; }
  if (state.recorder?.state === "recording") { try { state.recorder.stop(); } catch {} }
  state.recorder = null; state.chunks = []; stopVoiceMeter();
  updateVoiceButton("Parler à Luma", "Parler à Luma");
}
function pauseVoiceInput() {
  if (state.listenOnly && state.voiceDraft.trim()) {
    state.lockedDraft = [state.lockedDraft, state.voiceDraft.trim()].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  }
  state.captureEpoch++; state.captureStarting = false;
  state.voiceSubmitted = true; clearSilenceTimer();
  const recognition = state.recognition; state.recognition = null;
  if (recognition) { try { recognition.abort?.(); } catch { try { recognition.stop(); } catch {} } }
  if (state.recorder?.state === "recording") { state.ignoreEnd = true; try { state.recorder.stop(); } catch {} }
  state.recorder = null; state.chunks = []; state.voiceDraft = "";
  stopVoiceMeter();
}
function finishVoiceNow() {
  if (state.recorder?.state === "recording") { clearSilenceTimer(); state.recorder.stop(); updateVoiceButton("Transcription…", "Transcription en cours"); return; }
  const text = state.voiceDraft.trim();
  if (text) submitRecognizedVoice(text);
  else noSpeechNotice();
}
function submitRecognizedVoice(text) {
  if (state.confirmationListening && state.pending) {
    const cleanAnswer = String(text || "").trim().toLocaleLowerCase("fr-FR");
    state.confirmationListening = false;
    state.voiceSubmitted = true;
    stopVoice(false);
    if (/^(oui|ouais|ok|d'accord|confirme|enregistre|valide)/i.test(cleanAnswer)) confirmPending(true);
    else if (/^(non|annule|annuler|stop|pas maintenant)/i.test(cleanAnswer)) confirmPending(false);
    else {
      state.voiceSession = false;
      showReply("Je n’ai pas compris. Dis oui pour enregistrer ou non pour annuler.");
      setPhase("ready", "DIS OUI OU NON");
    }
    return;
  }
  if (state.voiceSubmitted) return;
  const clean = String(text || "").trim();
  if (!clean) { noSpeechNotice(); return; }
  state.voiceSubmitted = true; clearSilenceTimer();
  const recognition = state.recognition; state.recognition = null;
  if (recognition) { try { recognition.abort?.(); } catch { try { recognition.stop(); } catch {} } }
  stopVoiceMeter();
  if (state.listenOnly) {
    state.lockedDraft = [state.lockedDraft, clean].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
    state.voiceDraft = ""; state.voiceSubmitted = false; state.voiceSession = true;
    updateVoiceButton("Je t’écoute", "Écoute seule, Luma ne répond pas");
    renderVoiceControls();
    setTimeout(() => beginVoiceCapture().catch(showError), 0);
    return;
  }
  updateVoiceButton("Luma réfléchit…", "Luma réfléchit");
  send(clean, true);
}
function requestVoiceConfirmation() {
  if (!state.pending || state.mode !== "voice" || state.listenOnly || state.busy) return;
  state.confirmationListening = true;
  state.voiceSession = true;
  state.voiceDraft = "";
  setPhase("thinking", "CONFIRMATION VOCALE");
  speak("Dis oui pour enregistrer, ou non pour annuler.", true);
  const wait = () => {
    if (!state.confirmationListening || state.busy || speechIsActive()) { if (state.confirmationListening) setTimeout(wait, 60); return; }
    beginVoiceCapture().catch(showError);
  };
  setTimeout(wait, 80);
}
function armSilenceTimer(delay = 20000) {
  clearSilenceTimer();
  if (parentMode && !state.recorder) return;
  state.silenceTimer = setTimeout(() => { state.silenceTimer = 0; expireVoiceSilence(); }, delay);
}
function recognitionConstructor() { return window.SpeechRecognition || window.webkitSpeechRecognition || null; }
async function transcribeRecorder(blob) {
  state.voiceTranscribing = true;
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
    if (state.silenceExpired && state.listenOnly) {
      if (text) state.lockedDraft = [state.lockedDraft, text].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
      state.voiceDraft = ""; state.voiceSubmitted = true; state.voiceSession = false;
      updateVoiceButton("Micro en pause", "Réactiver le micro");
      renderVoiceControls();
      setPhase("ready", "MICRO EN PAUSE · TOUCHE LA GALAXIE");
    } else if (text) {
      if (state.listenOnly) submitRecognizedVoice(text);
      else if (!state.voiceSubmitted) { state.voiceSubmitted = true; await send(text, true); }
    }
    else noSpeechNotice();
  } catch (error) { state.voiceSession = false; showError(error); }
  finally {
    state.voiceTranscribing = false;
    // Sans effet si Luma parle encore : l'écoute reprendra à la fin de sa réponse.
    if (state.voiceSession) beginVoiceCapture({ keepReply: !state.listenOnly }).catch(showError);
  }
}
async function openMicrophone() {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  } catch {
    const error = new Error("Autorise le micro pour ce site, puis touche la galaxie pour parler à Luma.");
    error.name = "MicrophoneError";
    throw error;
  }
}
async function startWhisperCapture(epoch) {
  if (!window.MediaRecorder) throw new Error("La voix n’est pas disponible dans ce navigateur. Tu peux écrire à Luma en mode chat.");
  const stream = await openMicrophone();
  if (epoch !== state.captureEpoch || state.mode !== "voice" || state.busy || state.responseActive) {
    stream.getTracks().forEach(track => track.stop());
    return false;
  }
  state.stream = stream; state.chunks = [];
  const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find(value => MediaRecorder.isTypeSupported?.(value));
  const recorder = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : undefined);
  state.recorder = recorder;
  recorder.ondataavailable = event => { if (event.data.size) state.chunks.push(event.data); };
  recorder.onstop = async () => {
    const ignored = state.ignoreEnd || state.recorder !== recorder;
    const chunks = state.chunks.splice(0);
    state.recorder = null; stopVoiceMeter();
    if (ignored || !chunks.length) return;
    updateVoiceButton("Transcription…", "Transcription en cours");
    await transcribeRecorder(new Blob(chunks, { type: recorder.mimeType || "audio/webm" }));
  };
  startVoiceMeter(stream, recorder);
  recorder.start(250);
  armSilenceTimer(20000);
  return true;
}
async function beginVoiceCapture({ preserveSilenceDeadline = false, keepReply = false } = {}) {
  if (state.mode !== "voice" || state.busy || state.responseActive || speechIsActive() || state.voiceTranscribing || state.captureStarting || state.recognition || state.recorder?.state === "recording") return;
  if (!keepReply) fadeReply();
  const epoch = ++state.captureEpoch;
  state.captureStarting = true;
  state.voiceSession = true; state.voiceDraft = ""; state.voiceSubmitted = false; state.ignoreEnd = false;
  if (!preserveSilenceDeadline) {
    state.silenceExpired = false;
    state.speechDetected = false;
    state.lastVoiceAt = performance.now();
    state.lastSilenceArm = state.lastVoiceAt;
  }
  cancelSpeech(false);
  const Ctor = state.recognitionBlocked ? null : recognitionConstructor();
  if (Ctor) {
    try {
      const stream = await openMicrophone();
      if (epoch !== state.captureEpoch || state.mode !== "voice" || state.busy || state.responseActive) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      state.stream = stream; startVoiceMeter(stream);
      armSilenceTimer(Math.max(0, 20000 - (performance.now() - state.lastVoiceAt)));
      const recognition = new Ctor(); state.recognition = recognition;
      recognition.lang = "fr-FR"; recognition.interimResults = true; recognition.continuous = true; recognition.maxAlternatives = 3;
      recognition.onstart = () => {
        updateVoiceButton("Je t’écoute", "Terminer et envoyer à Luma");
        setPhase("listening", state.listenOnly ? "ÉCOUTE SEULE · JE GARDE LE SILENCE" : "JE T’ÉCOUTE · DÉTECTION DE FIN DE PHRASE");
        renderVoiceControls();
        const remaining = Math.max(0, 20000 - (performance.now() - state.lastVoiceAt));
        armSilenceTimer(remaining);
      };
      recognition.onresult = event => {
        if (state.voiceSubmitted) return;
        const transcript = Array.from(event.results).map(result => result[0]?.transcript || "").join(" ").replace(/\s+/g, " ").trim();
        if (!transcript) return;
        const finalResult = Array.from(event.results).some((result, index) => index >= (event.resultIndex || 0) && result.isFinal);
        if (transcript !== state.voiceDraft) {
          state.voiceDraft = transcript;
          updateVoiceButton("Je t’écoute", state.listenOnly ? "Écoute seule, Luma ne répond pas" : "Je t’écoute, Luma détectera la fin de ta phrase");
          renderVoiceControls();
        }
        if (finalResult) submitRecognizedVoice(transcript);
      };
      recognition.onerror = event => {
        if (event.error === "aborted" || state.voiceSubmitted) return;
        if (["not-allowed", "service-not-allowed", "audio-capture", "network", "language-not-supported"].includes(event.error)) {
          // Le micro est ouvert mais la reconnaissance du navigateur est
          // refusée : l'enregistrement transcrit par Lumaris prend le relais.
          state.recognitionBlocked = true; state.recognition = null; stopVoiceMeter();
          setTimeout(() => { if (state.voiceSession) beginVoiceCapture({ keepReply: true }).catch(showError); }, 0);
          return;
        }
        state.recognition = null; stopVoiceMeter();
        if (state.voiceDraft.trim()) submitRecognizedVoice(state.voiceDraft);
        else setTimeout(() => beginVoiceCapture({ preserveSilenceDeadline: true }).catch(showError), 0);
      };
      recognition.onend = () => {
        if (state.recognition !== recognition || state.voiceSubmitted || !state.voiceSession) return;
        state.recognition = null;
        if (state.voiceDraft.trim()) {
          submitRecognizedVoice(state.voiceDraft);
        } else {
          stopVoiceMeter();
          setTimeout(() => { if (state.voiceSession && !state.voiceSubmitted) beginVoiceCapture({ preserveSilenceDeadline: true }).catch(showError); }, 0);
        }
      };
      recognition.start();
      if (epoch === state.captureEpoch) state.captureStarting = false;
      return;
    } catch (error) {
      if (epoch !== state.captureEpoch) return;
      state.captureStarting = false;
      state.recognition = null; stopVoiceMeter();
      if (error?.name === "MicrophoneError" || !window.MediaRecorder) { state.voiceSession = false; throw error; }
    }
  }
  try {
    const started = await startWhisperCapture(epoch);
    if (!started) { if (epoch === state.captureEpoch) state.captureStarting = false; return; }
    updateVoiceButton("Je t’écoute", "Je t’écoute, Luma détectera la fin de ta phrase");
    setPhase("listening", state.listenOnly ? "ÉCOUTE SEULE · JE GARDE LE SILENCE" : "JE T’ÉCOUTE · DÉTECTION DE FIN DE PHRASE");
    renderVoiceControls();
  } catch (error) {
    if (epoch !== state.captureEpoch) return;
    state.captureStarting = false; state.voiceSession = false; stopVoiceMeter(); throw error;
  }
  if (epoch === state.captureEpoch) state.captureStarting = false;
}
async function resumeListening({ keepReply = false } = {}) {
  if (!state.historyLoaded || state.mode !== "voice" || state.micPaused || document.hidden || (parentMode && location.hash !== "#luma")) return;
  try { await beginVoiceCapture({ keepReply }); }
  catch (error) { showError(error); }
}
// Toucher la galaxie : interrompt Luma, envoie la phrase, ou met le micro en pause.
function toggleVoice() {
  if (state.mode !== "voice" || state.busy || state.voiceTranscribing) return;
  // Le cadenas et la galaxie commandent le même état : en écoute seule, toucher
  // la galaxie ouvre le cadenas et envoie ce qui a été dit.
  if (state.listenOnly) { toggleListenOnly(); return; }
  if (speechIsActive()) {
    state.voiceSession = true; state.micPaused = false;
    cancelSpeech();
    if (!state.pending) resumeListening();
    return;
  }
  if (state.recognition || state.recorder?.state === "recording") {
    if (state.voiceDraft.trim() || (state.recorder && state.speechDetected)) { finishVoiceNow(); return; }
    state.micPaused = true;
    stopVoice(false);
    setPhase("ready", "MICRO EN PAUSE · TOUCHE LA GALAXIE");
    return;
  }
  state.micPaused = false;
  resumeListening();
}
async function toggleListenOnly() {
  if (state.mode !== "voice") setMode("voice");
  // Dans les deux sens, le cadenas réveille un micro mis en pause par la galaxie.
  state.micPaused = false;
  if (!state.listenOnly) {
    const wasResponding = state.responseActive;
    state.listenOnly = true; state.lockedDraft = ""; state.voiceSession = true;
    renderVoiceControls();
    if (state.controller) state.controller.abort();
    cancelSpeech();
    if (!wasResponding && !state.busy && !state.voiceTranscribing) {
      try { await beginVoiceCapture(); } catch (error) { showError(error); }
    }
    return;
  }

  const current = state.voiceDraft.trim();
  const combined = [state.lockedDraft, current].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  state.listenOnly = false; state.lockedDraft = "";
  renderVoiceControls();
  if (combined) {
    state.voiceSubmitted = true;
    stopVoice(false); state.voiceSession = true; state.voiceDraft = "";
    send(combined, true);
  } else if (!state.recognition && state.recorder?.state !== "recording" && !state.busy) {
    try { await beginVoiceCapture(); } catch (error) { showError(error); }
  } else if (state.recognition || state.recorder?.state === "recording") {
    setPhase("listening", "JE T’ÉCOUTE · DÉTECTION DE FIN DE PHRASE");
    updateVoiceButton("Je t’écoute", "Je t’écoute, Luma détectera la fin de ta phrase");
  }
}
function toggleMute() {
  const wasResponding = state.responseActive;
  state.muted = !state.muted;
  const muted = state.muted;
  localStorage.setItem("lumaris_luma_voice_muted", String(state.muted));
  renderVoiceControls();
  if (state.muted) {
    cancelSpeech();
    if (!wasResponding && state.mode === "voice" && state.voiceSession && !state.busy && !state.listenOnly) {
      beginVoiceCapture().catch(showError);
    }
  }
  if (!parentMode) api("/api/settings/workspace", {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ setting: "luma.voice.muted", value: muted }),
  }).catch(() => {});
}
async function send(raw, fromVoice = false) {
  const text = String(raw || "").trim(); if (!text || state.busy || !state.historyLoaded || state.listenOnly) return;
  // Lumaris ne garde aucune copie : la page envoie elle-même les derniers échanges.
  const recent = parentMode ? undefined : [...messages.querySelectorAll(".luma-message")].slice(-8)
    .map(node => ({ role: node.classList.contains("user") ? "user" : "assistant", text: (node.textContent || "").slice(0, 600) }));
  appendMessage("user", text); fadeReply();
  $("#chat-input").value = ""; fitChatInput(); state.busy = true;
  state.responseActive = state.mode === "voice"; state.responseSpeechDone = !state.responseActive;
  const controller = new AbortController(); state.controller = controller;
  setPhase("thinking", "LUMA RÉFLÉCHIT");
  // Première phrase : dite pendant que la demande part, jamais avant ni après.
  let answered = false, announced = false;
  const announce = phrase => {
    if (!phrase || announced || answered || controller.signal.aborted) return;
    announced = speak(phrase, state.mode === "voice", { isStale: () => answered });
  };
  announce(announcementFor(text, parentMode ? "parent" : "student"));
  const waiting = setTimeout(() => announce(WAITING_SENTENCE), 2500);
  try {
    let result = await api("/api/luma/turn", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, write_policy: state.writePolicy, initiative: state.initiative, conversation_id: state.conversationId, conversation_name: state.conversationName, recent }), signal: controller.signal });
    if (result.type === "research") {
      setPhase("thinking", parentMode ? "JE REGARDE LES DONNÉES" : "JE REGARDE TES DONNÉES");
      announce(WAITING_SENTENCE);
      if (controller.signal.aborted || state.controller !== controller || state.listenOnly) return;
      result = await api("/api/luma/turn", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parentMode ? { text, execute_plan: result.plan }
          : { text, write_policy: state.writePolicy, initiative: state.initiative, execute_turn_id: result.turn_id, databases: result.databases, conversation_id: result.conversation_id, conversation_name: result.conversation_name, recent }),
        signal: controller.signal,
      });
    }
    answered = true;
    state.conversationId = result.conversation_id || state.conversationId;
    state.conversationName = result.conversation_name || state.conversationName;
    if (state.listenOnly) return;
    const events = Array.isArray(result.events) ? result.events : [];
    $("#luma-events").textContent = "";
    // Ces étapes sont déjà finies : les dire maintenant retarderait la réponse.
    for (const event of events) $("#luma-events").textContent = event.text || "Je vérifie tes données.";
    const reply = result.text || "Je n’ai pas pu répondre pour le moment.";
    const show = result.show !== false;
    if (show) {
      appendMessage("assistant", reply);
      if (state.mode === "voice") showReply(reply);
    }
    else fadeReply();
    if (state.mode === "chat") setPhase("speaking", "RÉPONSE PRÊTE");
    if (result.pending) {
      displayPending(result.pending);
      state.autoConfirm = result.pending.confirmation_mode === "direct";
    } else { displayPending(null); state.autoConfirm = false; }
    const voiceConfirmation = result.pending?.confirmation_mode === "confirm_voice" && state.mode === "voice";
    speak(reply, state.mode === "voice", { final: state.mode === "voice" && !voiceConfirmation });
    if (voiceConfirmation) state.responseSpeechDone = true;
  } catch (error) {
    if (error?.name !== "AbortError" && !state.listenOnly) showError(error);
    else state.responseSpeechDone = true;
  }
  finally {
    answered = true; clearTimeout(waiting);
    if (state.controller === controller) state.controller = null;
    state.busy = false;
    if (state.autoConfirm && state.mode === "chat") { state.autoConfirm = false; confirmPending(true); }
    if (state.mode === "voice" && state.responseSpeechDone) finishVoiceResponse();
  }
}
function showError(error) { const message = error?.message || "Luma est indisponible."; stopVoice(false); cancelSpeech(); showReply(message); setPhase("ready", state.mode === "voice" ? "TOUCHE LA GALAXIE POUR PARLER" : "RÉESSAIE QUAND TU VEUX"); state.busy = false; }
async function confirmPending(confirm) {
  if (!state.pending || state.busy) return;
  state.busy = true;
  state.responseActive = state.mode === "voice" && !state.listenOnly;
  state.responseSpeechDone = !state.responseActive;
  if (state.mode === "voice") pauseVoiceInput();
  try {
    const data = await api("/api/luma/confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: state.pending.id, confirm }) });
    const line = confirm && data.confirmed ? "C’est fait." : "D’accord, je n’ai rien changé.";
    if (data.show !== false) {
      appendMessage("assistant", line);
      if (state.mode === "voice") showReply(line);
    } else fadeReply();
    displayPending(null);
    if (state.mode === "chat") setPhase("speaking", "RÉPONSE PRÊTE");
    if (state.mode === "voice" && !state.listenOnly) {
      state.responseActive = true; state.responseSpeechDone = false;
      speak(line, true, { final: true });
    }
  } catch (error) {
    if (error?.name !== "AbortError" && !state.listenOnly) showError(error);
    else state.responseSpeechDone = true;
  } finally {
    state.busy = false;
    if (state.mode === "voice" && state.responseSpeechDone) finishVoiceResponse();
  }
}
function conversationDate(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" }) : "Date inconnue";
}
function renderConversationList() {
  const list = $("#luma-conversation-list");
  if (!list) return;
  list.replaceChildren();
  if (!state.conversations.length) {
    const empty = document.createElement("p"); empty.className = "luma-conversation-empty";
    empty.textContent = "Aucune discussion Luma enregistrée pour le moment."; list.append(empty); return;
  }
  for (const conversation of state.conversations.slice(0, 10)) {
    const button = document.createElement("button"); button.type = "button"; button.className = "luma-conversation-item";
    button.dataset.id = conversation.id; button.setAttribute("aria-current", String(conversation.id === state.conversationId));
    const title = document.createElement("strong"); title.textContent = conversation.name || "Luma";
    const date = document.createElement("small"); date.textContent = conversationDate(conversation.lastMessageAt);
    const count = document.createElement("small"); count.textContent = `${Number(conversation.messageCount || 0)} message${Number(conversation.messageCount || 0) > 1 ? "s" : ""}`;
    button.append(title, date, count);
    button.addEventListener("click", () => openConversation(conversation.id));
    list.append(button);
  }
}
async function openConversation(id, closeDialog = true) {
  try {
    const data = await api(`/api/luma/conversations/${encodeURIComponent(id)}`, { method: "GET" });
    state.conversationId = data.conversation_id || id;
    state.conversationName = state.conversations.find(item => item.id === id)?.name || "Luma";
    messages.replaceChildren();
    const visible = (data.messages || []).filter(message => message.show !== false && ["user", "assistant"].includes(message.role));
    for (const message of visible) appendMessage(message.role, message.text || "");
    const lastReply = [...visible].reverse().find(message => message.role === "assistant");
    if (lastReply?.text) showReply(lastReply.text);
    renderConversationList();
    if (closeDialog) $("#luma-conversations")?.close();
  } catch (error) { showError(error); }
}
async function loadConversations({ autoOpen = false } = {}) {
  const data = await api("/api/luma/conversations?limit=10", { method: "GET" });
  state.conversations = Array.isArray(data.conversations) ? data.conversations.slice(0, 10) : [];
  renderConversationList();
  // Restore the last Gateway conversation only during the five-hour window.
  const latest = state.conversations[0];
  const latestTime = latest?.lastMessageAt ? new Date(latest.lastMessageAt).getTime() : 0;
  const age = Date.now() - latestTime;
  if (autoOpen && latest && Number.isFinite(latestTime) && age >= 0 && age <= 5 * 60 * 60 * 1000) {
    await openConversation(latest.id, false);
  }
}
async function loadHistory() {
  if (parentMode) {
    state.historyLoaded = true;
    $("#chat-input").disabled = false;
    return;
  }
  try {
    await loadConversations({ autoOpen: true });
  } catch { /* Luma reste utilisable ; l'erreur s'affiche en ouvrant les discussions. */ }
  finally { state.historyLoaded = true; $("#chat-input").disabled = false; }
}
async function savePalette(key) {
  state.palette = key; galaxy.setPalette(key); document.documentElement.style.setProperty("--luma-glow", paletteColors(key)[0]);
  document.querySelectorAll(".palette-option").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.palette === key)));
  if (parentMode) return;
  try { await api("/api/settings/workspace", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ setting: "luma.appearance", value: key }) }); }
  catch (error) { showError(error); }
}
async function saveLumaPreference(setting, value) {
  if (parentMode) return;
  try {
    await api("/api/settings/workspace", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ setting, value }) });
  } catch (error) { showError(error); }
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
  if (parentMode) {
    state.writePolicy = "read_only";
    state.muted = localStorage.getItem("lumaris_luma_voice_muted") === "true";
  } else try {
    const data = await api("/api/settings/workspace", { method: "GET" });
    const value = data?.prefs?.["luma.appearance"]?.value;
    if (paletteKeys.includes(value)) state.palette = value;
    const muted = data?.prefs?.["luma.voice.muted"]?.value;
    if (typeof muted === "boolean") {
      state.muted = muted;
      localStorage.setItem("lumaris_luma_voice_muted", String(muted));
    }
    const policy = data?.prefs?.["luma.write.policy"]?.value;
    if (["read_only", "confirm_written", "confirm_voice", "direct"].includes(policy)) state.writePolicy = policy;
    const initiative = data?.prefs?.["luma.initiative"]?.value;
    if (["guided", "balanced", "autonomous"].includes(initiative)) state.initiative = initiative;
  } catch {}
  galaxy.setPalette(state.palette); document.documentElement.style.setProperty("--luma-glow", paletteColors(state.palette)[0]);
  $("#luma-write-policy").value = state.writePolicy;
  $("#luma-write-policy").disabled = parentMode;
  $("#luma-initiative").value = state.initiative;
  renderVoiceControls(); buildPalettes();
}

$("#chat-input").disabled = true;
$("#mode-toggle").addEventListener("click", () => setMode(state.mode === "voice" ? "chat" : "voice"));
$("#lock-toggle").addEventListener("click", toggleListenOnly);
$("#mute-toggle").addEventListener("click", toggleMute);
$("#luma-write-policy").addEventListener("change", event => {
  if (parentMode) { event.target.value = "read_only"; state.writePolicy = "read_only"; return; }
  state.writePolicy = event.target.value; renderVoiceControls(); saveLumaPreference("luma.write.policy", state.writePolicy);
});
$("#luma-initiative").addEventListener("change", event => {
  state.initiative = event.target.value; saveLumaPreference("luma.initiative", state.initiative);
});
// Le textarea grandit avec son contenu (jusqu'à 120px) au lieu de défiler.
function fitChatInput() {
  const input = $("#chat-input");
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 120) + "px";
}
$("#chat-input").addEventListener("input", fitChatInput);
// Entrée envoie le prompt, Maj+Entrée saute une ligne — comme les grandes IA.
$("#chat-input").addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $("#chat-form").requestSubmit();
  }
});
// Le prompt s'envole vers la galaxie puis disparaît dedans.
function flyPromptToGalaxy(text) {
  const input = $("#chat-input"), orbit = $("#luma-orbit");
  if (!input || !orbit || !text.trim()) return;
  const from = input.getBoundingClientRect(), to = orbit.getBoundingClientRect();
  const fly = document.createElement("div");
  fly.className = "luma-prompt-fly";
  fly.textContent = text.length > 90 ? text.slice(0, 90) + "…" : text;
  fly.style.left = from.left + "px";
  fly.style.top = (from.top + from.height / 2 - 18) + "px";
  fly.style.width = Math.min(from.width, 340) + "px";
  document.body.append(fly);
  const dx = to.left + to.width / 2 - (from.left + from.width / 2);
  const dy = to.top + to.height * 0.4 - (from.top + from.height / 2);
  const anim = fly.animate([
    { transform: "translate(0, 0) scale(1)", opacity: 1 },
    { transform: `translate(${dx}px, ${dy}px) scale(0.12)`, opacity: 0 },
  ], { duration: 520, easing: "cubic-bezier(.45,.05,.7,.4)" });
  anim.onfinish = () => fly.remove();
}
$("#chat-form").addEventListener("submit", event => {
  event.preventDefault();
  const text = $("#chat-input").value;
  flyPromptToGalaxy(text);
  send(text);
});
$("#settings-open").addEventListener("click", () => $("#luma-settings").showModal());
$("#conversations-open")?.addEventListener("click", async () => {
  try { await loadConversations(); $("#luma-conversations").showModal(); }
  catch (error) { showError(error); }
});
$("#last-message").addEventListener("click", async () => {
  try {
    let visible = [...messages.querySelectorAll(".luma-message.assistant")].map(node => node.textContent || "").filter(Boolean);
    if (parentMode && !visible.length) { showReply("Aucun message de Luma n’est encore disponible."); return; }
    if (!visible.length && state.conversationId) {
      const data = await api(`/api/luma/conversations/${encodeURIComponent(state.conversationId)}`, { method: "GET" });
      visible = (data.messages || []).filter(message => message.role === "assistant" && message.show !== false).map(message => message.text || "").filter(Boolean);
    }
    if (!visible.length && !state.conversationId) {
      await loadConversations();
      const latest = state.conversations[0];
      if (latest?.id) {
        const data = await api(`/api/luma/conversations/${encodeURIComponent(latest.id)}`, { method: "GET" });
        visible = (data.messages || []).filter(message => message.role === "assistant" && message.show !== false).map(message => message.text || "").filter(Boolean);
      }
    }
    const last = visible.at(-1);
    if (!last) { showReply("Aucun message de Luma n’est encore disponible."); return; }
    showReply(last);
    if (state.mode === "voice" && !state.muted) speak(last);
  } catch (error) { showError(error); }
});
$("#new-conversation")?.addEventListener("click", () => {
  state.conversationId = null; state.conversationName = "Luma"; state.pending = null;
  messages.replaceChildren(); displayPending(null); fadeReply(); $("#luma-conversations")?.close();
  setPhase("ready", "NOUVELLE DISCUSSION");
});
$("#reset-chat").addEventListener("click", async () => {
  if (!confirm("Effacer toute la conversation Luma ?")) return;
  state.listenOnly = false; state.lockedDraft = ""; state.responseActive = false;
  state.controller?.abort(); state.controller = null;
  stopVoice(false); cancelSpeech(false); renderVoiceControls(); displayPending(null);
  if (parentMode) { messages.replaceChildren(); state.conversationId = null; state.conversationName = "Luma"; fadeReply(); return; }
  try { await api("/api/luma/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ conversation_id: state.conversationId }) }); messages.replaceChildren(); state.conversationId = null; state.conversationName = "Luma"; fadeReply(); await loadConversations(); }
  catch (error) { showError(error); }
});
$("#pending-confirm").addEventListener("click", () => confirmPending(true));
$("#pending-cancel").addEventListener("click", () => confirmPending(false));
const orbit = $("#luma-orbit");
const setOrbitPressed = pressed => orbit.classList.toggle("is-pressed", pressed);
let orbitDrag = null, orbitStart = null;
orbit.addEventListener("pointerdown", event => {
  if (event.target.closest("button") || (event.pointerType === "mouse" && event.button !== 0)) return;
  try { orbit.setPointerCapture?.(event.pointerId); } catch { /* Some browsers reject capture on a canvas child. */ }
  setOrbitPressed(true);
  orbitStart = { x: event.clientX, y: event.clientY };
  // Drag de la galaxie : désactivé en « réflexion » (mouvement aléatoire).
  orbitDrag = activePhase === "thinking" ? null : { x: event.clientX, y: event.clientY };
});
orbit.addEventListener("pointermove", event => {
  if (!orbitDrag) return;
  if (activePhase === "thinking") { orbitDrag = null; galaxy.endDrag(); return; }
  galaxy.dragBy(event.clientX - orbitDrag.x, event.clientY - orbitDrag.y);
  orbitDrag = { x: event.clientX, y: event.clientY };
});
// Un appui sans déplacement commande le micro ; un glissement fait tourner la galaxie.
orbit.addEventListener("pointerup", event => {
  const tapped = orbitStart && Math.hypot(event.clientX - orbitStart.x, event.clientY - orbitStart.y) < 8;
  orbitStart = null;
  if (tapped) toggleVoice();
});
orbit.addEventListener("pointercancel", () => { orbitStart = null; });
for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) {
  orbit.addEventListener(name, () => { setOrbitPressed(false); orbitDrag = null; galaxy.endDrag(); });
}
orbit.addEventListener("keydown", event => {
  if ((event.key === "Enter" || event.key === " ") && !event.repeat) {
    event.preventDefault();
    setOrbitPressed(true);
    if (event.key === "Enter") toggleVoice();
  }
});
orbit.addEventListener("keyup", event => {
  if (event.key === "Enter" || event.key === " ") setOrbitPressed(false);
});
orbit.addEventListener("blur", () => setOrbitPressed(false));
document.addEventListener("keydown", event => {
  if (event.code === "Space" && !event.repeat && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) { event.preventDefault(); setMode("chat"); cancelSpeech(); }
  if (event.key === "Escape" && $("#luma-settings").open) $("#luma-settings").close();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    state.listenOnly = false; state.lockedDraft = ""; state.responseActive = false;
    state.controller?.abort(); state.controller = null;
    stopVoice(false); cancelSpeech(false); renderVoiceControls();
  } else resumeListening({ keepReply: true });
});
if (parentMode) window.addEventListener("hashchange", () => {
  if (location.hash === "#luma") resumeListening({ keepReply: true });
  else { stopVoice(false); cancelSpeech(false); }
});
loadLumaIcons("#mode-toggle [data-icon]");
setMode("voice");
// Luma écoute dès que ses réglages et la conversation sont prêts.
Promise.allSettled([loadSettings(), loadHistory()]).then(() => {
  resumeListening({ keepReply: true });
  // Les premières phrases sont gardées sur l'appareil : elles partent sans délai.
  const prepare = () => {
    if (state.muted || (parentMode && location.hash !== "#luma")) return;
    window.removeEventListener("hashchange", prepare);
    openVoice().then(ready => {
      if (ready) preloadAnnouncements(requestSpeech, parentMode ? "parent" : "student", () => state.busy || speechIsActive());
    });
  };
  window.addEventListener("hashchange", prepare);
  prepare();
});
