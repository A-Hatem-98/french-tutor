// Runs the pronunciation model off the main thread so the screen stays responsive.
import * as ort from "./vendor/ort.wasm.min.mjs";
import {hear, assess} from "./pronounce.js";
import {initEspeak, expectedFor} from "./espeak.js";

const CACHE = "french-tutor-big-v1";                          // change if a big file changes
const BIG = [
  {url: "./model/phonemes-int4.onnx", size: 89637502},
  {url: "./vendor/ort-wasm-simd-threaded.wasm", size: 14848852},
  {url: "./vendor/espeak-ng.wasm", size: 18485010},
];
const TOTAL = BIG.reduce((s, f) => s + f.size, 0);
let session, heard, doneBytes = 0;

async function getBig({url, size}) {
  const href = new URL(url, import.meta.url).href;
  let cache = null;
  try { cache = await caches.open(CACHE); } catch { /* private browsing: just download */ }
  const hit = cache && await cache.match(href);
  if (hit) {
    const b = await hit.arrayBuffer();
    if (b.byteLength === size) { doneBytes += size; return b; }
    await cache.delete(href);
  }
  const r = await fetch(href);
  if (!r.ok) throw Error(`Download failed (${r.status}).`);
  const buf = new Uint8Array(size), reader = r.body.getReader();
  let at = 0, shown = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    if (at + value.length > size) throw Error("The download was not the expected size.");
    buf.set(value, at); at += value.length;
    if (at - shown > 1e6) { shown = at; postMessage({type: "progress", part: (doneBytes + at) / TOTAL}); }
  }
  if (at !== size) throw Error("The download was interrupted.");
  doneBytes += size;
  if (cache) try { await cache.put(href, new Response(buf)); } catch { /* storage full: works, but downloads again next time */ }
  return buf.buffer;
}

async function load() {
  if (session) return;
  doneBytes = 0;
  const [model, ortWasm, espeakWasm] = [await getBig(BIG[0]), await getBig(BIG[1]), await getBig(BIG[2])];
  postMessage({type: "progress", part: 1});
  await initEspeak(espeakWasm);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = ortWasm;
  ort.env.wasm.wasmPaths = new URL("./vendor/", import.meta.url).href;
  session = await ort.InferenceSession.create(model, {executionProviders: ["wasm"]});
}

const jobs = {
  load,
  async listen({audio}) {
    let mean = 0, dev = 0;
    for (const x of audio) mean += x; mean /= audio.length;
    for (const x of audio) dev += (x - mean) ** 2; dev = Math.sqrt(dev / audio.length) + 1e-7;
    const input = new ort.Tensor("float32", audio.map(x => (x - mean) / dev), [1, audio.length]);
    const {logits} = await session.run({audio: input});
    heard = hear(logits.data, logits.dims[2]);
    return heard.toks.length;
  },
  async score({text}) {
    const {words, expected} = await expectedFor(text);
    return assess(words, expected, heard);
  },
  async prepare({text}) { await expectedFor(text); },          // look sounds up before they're needed
};

let queue = Promise.resolve();
onmessage = ({data}) => {
  queue = queue.then(async () => {
    try { postMessage({id: data.id, ok: await jobs[data.type](data)}); }
    catch (e) { postMessage({id: data.id, error: String(e.message || e)}); }
  });
};
