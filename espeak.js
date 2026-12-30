// Expected French sounds, from eSpeak NG running in the browser.
import ESpeakNg from "./vendor/espeak-ng.js";
import {splitWords, cleanWord, needAlone, expectedSounds} from "./pronounce.js";

let compiled;
export async function initEspeak(bytes) { compiled = await WebAssembly.compile(bytes); }

/** Look up several texts; returns one list of IPA words per text. */
export async function ipa(texts) {
  const out = [];
  // eSpeak's command line handles one text per run, but reusing the compiled module keeps it quick.
  for (const text of texts) {
    const e = await ESpeakNg({
      arguments: ["--phonout", "out", "-q", "--ipa", "-v", "fr", " " + text],
      instantiateWasm(imports, done) { WebAssembly.instantiate(compiled, imports).then(i => done(i, compiled)); return {}; },
      print() {}, printErr() {},
    });
    out.push(e.FS.readFile("out", {encoding: "utf8"}).replace(/\([a-z-]+\)/g, "").replace(/[-ˈˌ]/g, "")
      .split(/[\s_]+/).filter(Boolean));
  }
  return out;
}

const memo = new Map();                                       // words alone don't change, so keep them
export async function expectedFor(text) {
  const words = splitWords(text), clean = words.map(cleanWord);
  if (!words.length) return {words, expected: []};
  const [whole] = await ipa([clean.join(" ")]);
  const missing = [...new Set(needAlone(clean, whole))].filter(w => !memo.has(w));
  (await ipa(missing)).forEach((x, i) => memo.set(missing[i], x.join("")));
  return {words, expected: expectedSounds(clean, whole, memo)};
}
