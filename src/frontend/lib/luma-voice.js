// Luma speaks with a French voice already installed on the user's device.
// Keeping synthesis in the browser avoids sending every reply to a TTS API.

let currentUtterance = null;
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
for (const name of ["pointerdown", "keydown", "touchstart"]) {
  document.addEventListener(name, unlockMicAudio, { capture: true, passive: true });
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

function localFrenchVoices() {
  try {
    return (window.speechSynthesis?.getVoices?.() || []).filter(voice =>
      /^fr(?:[-_]|$)/i.test(voice.lang) && voice.localService !== false,
    );
  } catch {
    return [];
  }
}

function frenchFemaleVoice() {
  const voices = localFrenchVoices();
  const score = (voice) => {
    const name = voice.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    let value = /^fr[-_]fr$/i.test(voice.lang) ? 30 : 0;
    if (/amelie|audrey|aurelie|hortense|julie|marie|virginie|denise/.test(name)) value += 100;
    if (/premium|enhanced|natural|siri/.test(name)) value += 25;
    if (/thomas|henri|paul|male/.test(name)) value -= 100;
    return value;
  };
  return voices.sort((a, b) => score(b) - score(a))[0] || null;
}

function chunks(text) {
  const result = [];
  for (const sentence of String(text).match(/[^.!?…]+[.!?…]*\s*/g) || [String(text)]) {
    const last = result.at(-1);
    if (last && last.length + sentence.length <= 180) result[result.length - 1] = last + sentence;
    else result.push(sentence);
  }
  return result;
}

function utter(text, setStop) {
  const synth = window.speechSynthesis;
  return new Promise(resolve => {
    const utterance = new SpeechSynthesisUtterance(text);
    const voice = frenchFemaleVoice();
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang || "fr-FR";
    utterance.rate = 0.96;
    utterance.pitch = 1.06;
    let timer = 0;
    const finish = () => {
      clearTimeout(timer);
      if (currentUtterance === utterance) currentUtterance = null;
      resolve();
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    timer = setTimeout(() => { synth.cancel(); finish(); }, 5000 + text.length * 120);
    setStop(() => { synth.cancel(); finish(); });
    currentUtterance = utterance;
    synth.speak(utterance);
  });
}

export async function speakWithBrowser(text, onStop = () => {}) {
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
  // Prime the device's voice list; some browsers populate it asynchronously.
  try { window.speechSynthesis.getVoices(); } catch { /* Optional browser API. */ }
  let stopped = false;
  for (const part of chunks(text)) {
    if (stopped) return;
    await utter(part, stop => onStop(() => { stopped = true; stop(); }));
  }
}
