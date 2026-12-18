// Runs the beat analysis off the main thread: spectrogram, the Beat This! network
// (onnxruntime-web, WebAssembly) and the bar-tracking DBN.
import * as ort from "../vendor/ort.wasm.min.mjs";
import { logMelSpect, predictFrames, trackBeats, tempoOf, N_MELS } from "./beatcore.js";

const root = new URL("../", import.meta.url).href;
const MODEL = {
  url: root + "model/beat_this_final0_w16.onnx",
  bytes: 42640013,
  cache: "beat-model-final0-w16-v1",
};

ort.env.wasm.wasmPaths = root + "vendor/";
// Several cores only work when the page is cross-origin isolated (see sw.js).
ort.env.wasm.numThreads = self.crossOriginIsolated
  ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1))
  : 1;

const post = (m) => self.postMessage(m);
let ready = null;
let melfb = null;

async function download(url, total) {
  let cache = null;
  try {
    for (const k of await caches.keys()) if (k.startsWith("beat-model-") && k !== MODEL.cache) await caches.delete(k);
    cache = await caches.open(MODEL.cache);
    const hit = await cache.match(url);
    if (hit) return new Uint8Array(await hit.arrayBuffer());
  } catch {
    cache = null;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`The beat model could not be downloaded (HTTP ${res.status}).`);
  const reader = res.body.getReader();
  const parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    post({ type: "download", loaded: got, total });
  }
  const bytes = new Uint8Array(got);
  let o = 0;
  for (const p of parts) {
    bytes.set(p, o);
    o += p.length;
  }
  try {
    if (cache) await cache.put(url, new Response(bytes.slice(), { headers: { "Content-Type": "application/octet-stream" } }));
  } catch {
    // no room to keep it: it downloads again next time
  }
  return bytes;
}

function load() {
  if (!ready) {
    ready = (async () => {
      const [fb, bytes] = await Promise.all([
        fetch(root + "model/melfb.bin").then((r) => {
          if (!r.ok) throw new Error(`A model file could not be downloaded (HTTP ${r.status}).`);
          return r.arrayBuffer();
        }),
        download(MODEL.url, MODEL.bytes),
      ]);
      melfb = new Float32Array(fb);
      post({ type: "download", loaded: MODEL.bytes, total: MODEL.bytes });
      const session = await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] });
      post({ type: "loaded", threads: ort.env.wasm.numThreads });
      return session;
    })();
    ready.catch(() => {
      ready = null;
    });
  }
  return ready;
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === "load") {
      await load();
      return;
    }
    if (m.type === "analyze") {
      const session = await load();
      const t0 = performance.now();
      const spect = logMelSpect(m.signal, melfb);
      const run = async (data, L) => {
        const r = await session.run({ spect: new ort.Tensor("float32", data, [1, L, N_MELS]) });
        return { beat: r.beat.data, downbeat: r.downbeat.data };
      };
      const { beat, downbeat } = await predictFrames(spect, run, (p) => post({ type: "model", id: m.id, p }));
      const out = trackBeats(beat, downbeat);
      post({
        type: "result",
        id: m.id,
        beats: out.beats,
        meter: out.meter,
        tempo: tempoOf(out.beats),
        secs: (performance.now() - t0) / 1000,
        threads: ort.env.wasm.numThreads,
      });
    }
  } catch (err) {
    post({ type: "error", id: m.id, message: (err && err.message) || String(err) });
  }
};
