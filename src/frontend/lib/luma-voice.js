// Luma's voice.
//
// One rule: a device hears a single voice. As soon as Luma's own voice has
// worked once, the browser voice is never used again on that device; a reply
// that cannot be spoken is then shown as text. The browser voice only serves
// devices where Luma's voice is not available at all.
import { speakable } from "./speech-text.js";

const hasDocument = typeof document !== "undefined";
const PROVEN_KEY = "lumaris_luma_voice_ready";
const CACHE_NAME = "luma-voice-v2";
const RETRY_DELAY = 60_000;

// ---------- Microphone cue ----------
let micContext = null;
let lastMicState = null;

function unlockMicAudio() {
  const AudioContextType = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextType) return;
  try {
    micContext ||= new AudioContextType();
    if (micContext.state === "suspended") micContext.resume().catch(() => {});
  } catch { /* The voice indicator is optional on browsers without Web Audio. */ }
}

/** A quiet, local two-note cue when Luma starts or pauses microphone capture. */
export function micChime(active) {
  if (lastMicState === active) return;
  lastMicState = active;
  unlockMicAudio();
  if (!micContext || micContext.state !== "running") return;
  const now = micContext.currentTime;
  const notes = active ? [740, 988] : [659, 494];
  for (let index = 0; index < notes.length; index++) {
    const oscillator = micContext.createOscillator();
    const envelope = micContext.createGain();
    const start = now + index * 0.065;
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(notes[index], start);
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.exponentialRampToValueAtTime(0.025, start + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + 0.13);
    oscillator.connect(envelope);
    envelope.connect(micContext.destination);
    oscillator.start(start);
    oscillator.stop(start + 0.14);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
  }
}

// ---------- First sentence ----------
const TOPICS = [
  [/\b(?:notes?|moyennes?|bulletins?|resultats?|evaluations?)\b/, "tes notes", "les notes"],
  [/\b(?:devoirs?|taches?|exercices?|echeances?)\b/, "tes devoirs", "les devoirs"],
  [/\b(?:planning|emploi du temps|agenda|calendrier|horaires?|semaine)\b/, "ton planning", "le planning"],
];
const LONG_REQUEST = /\b(?:compare|analyse|resume|synthese|bilan|fais le point|planifie|organise|prepare|explique[- ]moi en detail)/;
// « Garde ces notes » or « Ajoute un devoir » is an order, not an analysis.
const ORDER = /^(?:garde|ajoute|cree|note|enregistre|rappelle|mets|modifie|supprime|marque|retiens|annule)\b/;
const sentence = (subject) => `Je vais analyser ${subject}, un instant.`;

/** Spoken when a request without announcement takes longer than expected. */
export const WAITING_SENTENCE = sentence("ça");

/** Sentence Luma says at once while she works, or "" when none is useful. */
export function announcementFor(text, role = "student") {
  const plain = String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’‘]/g, "'").trim().toLowerCase();
  if (!plain || ORDER.test(plain)) return "";
  for (const [pattern, mine, theirs] of TOPICS) {
    if (pattern.test(plain)) return sentence(role === "parent" ? theirs : mine);
  }
  return LONG_REQUEST.test(plain) ? WAITING_SENTENCE : "";
}

function announcements(role) {
  return [WAITING_SENTENCE, ...TOPICS.map(([, mine, theirs]) => sentence(role === "parent" ? theirs : mine))];
}

// ---------- Text to read ----------
function readable(text) {
  const plain = String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "");
  return speakable(plain)
    .replace(/<[^>]+>/g, "")
    .replace(/\\[([\])]/g, "")
    .replace(/^\s*(?:#{1,6}|[-*•]|:::\w*)\s*/gm, "")
    .replace(/[*_`~|]+/g, "")
    .replace(/\p{Extended_Pictographic}\uFE0F?/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 2000);
}

// ---------- Luma's own voice ----------
let proven = readProven();
let voiceOff = false;
let retryAt = 0;
let probe = Promise.resolve();

function readProven() {
  try { return window.localStorage?.getItem(PROVEN_KEY) === "1"; } catch { return false; }
}
function setProven(value) {
  if (proven === value) return;
  proven = value;
  try { window.localStorage?.[value ? "setItem" : "removeItem"](PROVEN_KEY, "1"); } catch { /* private browsing */ }
}

/** The device will have Luma's voice: until then, replies are shown as text. */
export function expectOwnVoice() { setProven(true); }

async function askVoice(request, text) {
  if (voiceOff || Date.now() < retryAt) return "";
  try {
    const result = await request({ text });
    if (result?.reason === "loading") return "";
    if (!result?.audio) {
      // Luma's voice cannot run here: this device may use the browser voice.
      if (result?.reason === "speech_not_configured") setProven(false);
      throw new Error("speech_unavailable");
    }
    setProven(true);
    return `data:${/^audio\/[\w.+-]+$/.test(result.mime) ? result.mime : "audio/wav"};base64,${result.audio}`;
  } catch {
    if (proven) retryAt = Date.now() + RETRY_DELAY;
    else voiceOff = true;
    return "";
  }
}

/** Audio as a data URL, or "" when Luma's voice is not available. */
export function requestedSpeech(request, text) {
  if (proven) return askVoice(request, text);
  // Until the first answer, requests wait for each other: an account without
  // this voice is asked only once.
  const result = probe.then(() => askVoice(request, text));
  probe = result.then(() => {}, () => {});
  return result;
}

const cacheKey = (text) => `${window.location.origin}/__luma-voice/${encodeURIComponent(text)}`;
const isAnnouncement = (text) => announcements("student").includes(text) || announcements("parent").includes(text);

async function announcementAudio(request, text) {
  let cache = null;
  try {
    cache = await window.caches.open(CACHE_NAME);
    const hit = await cache.match(cacheKey(text));
    if (hit) return await hit.blob();
  } catch { /* Cache Storage is optional. */ }
  const audio = await requestedSpeech(request, text);
  if (!audio) return "";
  const blob = await (await fetch(audio)).blob();
  try { await cache?.put(cacheKey(text), new Response(blob)); } catch { /* full or refused storage */ }
  return blob;
}

/** Keeps the short first sentences on the device so that they start at once. */
export async function preloadAnnouncements(request, role, isBusy = () => false) {
  for (const text of announcements(role)) {
    while (isBusy()) await new Promise(resolve => setTimeout(resolve, 1500));
    try { if (!await announcementAudio(request, text)) return; } catch { return; }
  }
}

// ---------- Playback ----------
let player = null;
let playerUnlocked = false;

function silence() {
  const bytes = new Uint8Array(44 + 400);
  const view = new DataView(bytes.buffer);
  const ascii = (offset, value) => { for (let i = 0; i < value.length; i++) bytes[offset + i] = value.charCodeAt(i); };
  ascii(0, "RIFF"); view.setUint32(4, 436, true); ascii(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true); view.setUint32(28, 8000, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true);
  ascii(36, "data"); view.setUint32(40, 400, true);
  bytes.fill(128, 44);
  return URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
}

// Mobile browsers only let a page play sound through an element that was
// started by a touch. The same element then reads every sentence.
function unlockPlayer() {
  if (playerUnlocked || !window.Audio) return;
  player ||= new window.Audio();
  if (!player.paused) return;
  playerUnlocked = true;
  player.src = silence();
  player.play().catch(() => { playerUnlocked = false; });
}

if (hasDocument) {
  for (const name of ["pointerdown", "keydown", "touchstart"]) {
    document.addEventListener(name, () => { unlockMicAudio(); unlockPlayer(); }, { capture: true, passive: true });
  }
}

function readMediaVolume() {
  try {
    const raw = window.localStorage?.getItem("lumaris_media_volume");
    if (raw === null || raw === undefined) return 1;
    const value = Number(raw);
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
  } catch { return 1; }
}

async function playAudio(audio, length, onStop, onStart) {
  if (!window.Audio) return false;
  player ||= new window.Audio();
  // Synchronize with Lumaris's app-accessible volume; browsers cannot read global OS volume.
  player.volume = readMediaVolume();
  const source = typeof audio === "string" ? audio : URL.createObjectURL(audio);
  let timer = 0;
  try {
    return await new Promise(resolve => {
      const finish = (spoken) => { player.onended = player.onerror = null; clearTimeout(timer); resolve(spoken); };
      player.onended = () => finish(true);
      player.onerror = () => finish(false);
      onStop(() => { player.pause(); finish(true); });
      timer = setTimeout(() => { player.pause(); finish(true); }, 15_000 + length * 160);
      player.src = source;
      player.play().then(onStart, () => finish(false));
    });
  } finally {
    if (source !== audio) URL.revokeObjectURL(source);
  }
}

// ---------- Browser voice ----------
function frenchVoice() {
  let voices = [];
  try { voices = window.speechSynthesis.getVoices().filter(voice => /^fr(?:[-_]|$)/i.test(voice.lang)); } catch { /* optional API */ }
  const score = (voice) => {
    const name = voice.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    let value = /^fr[-_]fr$/i.test(voice.lang) ? 30 : 0;
    if (/premium|enhanced|natural|neural|siri/.test(name)) value += 120;
    if (/amelie|audrey|aurelie|hortense|julie|marie|virginie|denise|google/.test(name)) value += 60;
    if (/thomas|henri|paul|male|compact/.test(name)) value -= 100;
    return value;
  };
  return voices.sort((a, b) => score(b) - score(a))[0] || null;
}

// The voice is chosen once: a list completed later must not change it.
let chosenVoice = null;

function chunks(text) {
  const result = [];
  for (const part of String(text).match(/[^.!?…]+[.!?…]*\s*/g) || [String(text)]) {
    const last = result.at(-1);
    if (last && last.length + part.length <= 180) result[result.length - 1] = last + part;
    else result.push(part);
  }
  return result;
}

function utter(text, setStop) {
  const synth = window.speechSynthesis;
  return new Promise(resolve => {
    const utterance = new window.SpeechSynthesisUtterance(text);
    chosenVoice ||= frenchVoice();
    if (chosenVoice) utterance.voice = chosenVoice;
    utterance.lang = chosenVoice?.lang || "fr-FR";
    let timer = 0;
    const finish = () => { clearTimeout(timer); resolve(); };
    utterance.onend = finish;
    utterance.onerror = finish;
    timer = setTimeout(() => { synth.cancel(); finish(); }, 5000 + text.length * 120);
    setStop(() => { synth.cancel(); finish(); });
    synth.speak(utterance);
  });
}

export async function speakWithBrowser(text, onStop = () => {}) {
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return false;
  let stopped = false;
  for (const part of chunks(text)) {
    if (stopped) break;
    await utter(part, stop => onStop(() => { stopped = true; stop(); }));
  }
  return true;
}

// ---------- Used by the page ----------
/** Starts producing the audio; call playSpeech when it is its turn to be heard. */
export function prepareSpeech(request, raw) {
  const text = readable(raw);
  const audio = text ? (isAnnouncement(text) ? announcementAudio : requestedSpeech)(request, text) : Promise.resolve("");
  return { text, audio: audio.catch(() => "") };
}

/**
 * Resolves with true once the text was heard, false when nothing was spoken.
 * `isStale` is checked just before starting: an announcement that arrives
 * after the answer stays silent.
 */
export async function playSpeech(clip, { onStop = () => {}, onStart = () => {}, isStale = () => false } = {}) {
  if (!clip.text) return false;
  const audio = await clip.audio;
  if (isStale()) return false;
  if (audio) return playAudio(audio, clip.text.length, onStop, onStart);
  if (proven) return false;
  onStart();
  return speakWithBrowser(clip.text, onStop);
}
