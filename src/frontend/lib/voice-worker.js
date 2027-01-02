// Speech synthesis, away from the page so that the galaxy never stutters.
// Engine: Piper (WebAssembly). Voice: « siwis », CC BY 4.0, from the SIWIS
// corpus of the University of Edinburgh. The text never leaves the device.
const PACKAGE = "https://cdn.jsdelivr.net/npm/@mintplex-labs/piper-tts-web@1.0.5/+esm";
const PHONEMES = "https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize";
const VOICE = "fr_FR-siwis-medium";

const MODELS = "lumaris-voice-model-v1";

let loading = null;

// The library keeps the model in the private files of the browser. Older
// versions of Safari cannot write there: without this copy, the 60 MB would be
// downloaded again on every visit.
if (!globalThis.FileSystemFileHandle?.prototype?.createWritable && globalThis.caches) {
  const download = self.fetch.bind(self);
  self.fetch = async (input, init) => {
    const url = String(input?.url || input);
    if (!/^https:\/\/(huggingface\.co|[\w.-]+\.hf\.co)\//.test(url)) return download(input, init);
    const cache = await caches.open(MODELS).catch(() => null);
    const kept = await cache?.match(url);
    if (kept) return kept;
    const response = await download(input, init);
    if (cache && response.status === 200) cache.put(url, response.clone()).catch(() => {});
    return response;
  };
}

async function open() {
  // The package must run with the files of the very version it was linked to.
  const source = await (await fetch(PACKAGE)).text();
  const version = source.match(/onnxruntime-web@(\d+\.\d+\.\d+)/)?.[1];
  const { TtsSession } = await import(PACKAGE);
  const wasmPaths = { ...(TtsSession.WASM_LOCATIONS || { piperData: `${PHONEMES}.data`, piperWasm: `${PHONEMES}.wasm` }) };
  if (version) wasmPaths.onnxWasm = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${version}/dist/`;
  let shown = -1;
  const session = await TtsSession.create({
    voiceId: VOICE,
    ...(wasmPaths.onnxWasm ? { wasmPaths } : {}),
    progress: ({ loaded = 0, total = 0 } = {}) => {
      // The settings of the voice are tiny: only its model is worth a percentage.
      if (total < 1_000_000) return;
      const percent = Math.min(99, Math.floor(loaded / total * 100));
      if (percent !== shown) postMessage({ type: "progress", percent: shown = percent });
    },
  });
  // First sentence is slower than the next ones: spend that time now.
  await session.predict("Bonjour.");
  return session;
}

let queue = Promise.resolve();
addEventListener("message", ({ data }) => {
  queue = queue.then(async () => {
    try {
      loading ||= open();
      const session = await loading;
      if (data.type === "load") postMessage({ type: "ready" });
      else {
        const wav = await session.predict(data.text);
        const audio = await wav.arrayBuffer();
        postMessage({ type: "audio", id: data.id, audio }, [audio]);
      }
    } catch (error) {
      if (data.type === "load") loading = null;
      postMessage({ type: data.type === "load" ? "failed" : "error", id: data.id, message: String(error?.message || error) });
    }
  });
});
