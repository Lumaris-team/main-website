// Luma's voice, produced on the device: free, without quota, and the text stays
// here. The voice (about 60 MB) is downloaded once, then kept by the browser.

let worker = null;
let status = "idle"; // idle → loading → ready, or unavailable
let lastId = 0;
let started = null;
let onProgress = () => {};
const waiting = new Map();

function supported() {
  return typeof Worker === "function" && typeof WebAssembly === "object" && !!navigator.storage?.getDirectory
    // A metered connection keeps the voice of the device.
    && !navigator.connection?.saveData;
}

/** False on a device that must keep its own voice. */
export const localVoiceSupported = () => status !== "unavailable" && supported();

/** Downloads and opens the voice. Resolves with true when it can speak. */
export function startLocalVoice(progress) {
  if (progress) onProgress = progress;
  if (started) return started;
  if (!supported()) { status = "unavailable"; return started = Promise.resolve(false); }
  status = "loading";
  return started = new Promise((resolve) => {
    const end = (next) => { status = next; onProgress(next === "ready" ? 100 : null); resolve(next === "ready"); };
    const fail = () => {
      for (const { reject } of waiting.values()) reject(new Error("speech_unavailable"));
      waiting.clear();
      end("unavailable");
    };
    try { worker = new Worker("/lib/voice-worker.js", { type: "module" }); } catch { end("unavailable"); return; }
    worker.onerror = fail;
    worker.onmessage = ({ data }) => {
      if (data.type === "progress") onProgress(data.percent);
      else if (data.type === "ready") end("ready");
      else if (data.type === "failed") fail();
      else {
        const request = waiting.get(data.id);
        waiting.delete(data.id);
        if (data.type === "audio") request?.resolve(data.audio);
        else request?.reject(new Error(data.message));
      }
    };
    worker.postMessage({ type: "load" });
  });
}

function base64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

/** Same answer as the former server route: { audio, mime } or { reason }. */
export async function localSpeech({ text }) {
  startLocalVoice();
  if (status === "unavailable") return { reason: "speech_not_configured" };
  if (status === "loading") return { reason: "loading" };
  const id = ++lastId;
  const audio = await new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker.postMessage({ type: "speak", id, text });
  });
  return { audio: base64(audio), mime: "audio/wav" };
}
