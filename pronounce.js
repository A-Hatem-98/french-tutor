// Pronunciation scoring. A port of the PC version's app/pronounce.py; keep the two in step.
import {TOKENS, BLANK, CLOSE, VOWELS, OPTIONAL, LIAISON, MUST_LINK, TIPS} from "./data.js";

const TILDE = "\u0303", TILDE_ID = TOKENS.indexOf(TILDE);
const vowels = new Set(VOWELS), optional = new Set(OPTIONAL), liaison = new Set(LIAISON), mustLink = new Set(MUST_LINK);
const SWAP = {"ɡ": "g", "ɑ": "a", "ɐ": "a", "ɒ": "a", "ʌ": "a", "ɪ": "i", "ʊ": "u", "ɜ": "œ", "ɨ": "i"};
const base = u => u.replaceAll(TILDE, "");
const near = (a, b) => Math.abs(a - b) < 1e-6;

export function units(text) {
  const out = [];
  for (let ch of text.normalize("NFD").replaceAll("c\u0327", "ç")) {
    ch = SWAP[ch] || ch;
    if (ch === TILDE) { if (out.length && !out.at(-1).endsWith(TILDE)) out[out.length - 1] += TILDE; }
    else if (/\p{L}/u.test(ch) && !"ʲʔː".includes(ch)) out.push(ch);
  }
  return out.map(u => ({["o" + TILDE]: "ɔ" + TILDE, ["e" + TILDE]: "ɛ" + TILDE})[u] || u);
}

const unitIds = {};
TOKENS.forEach((t, i) => { if (t && [...t].length === 1) for (const u of units(t)) (unitIds[u] ||= []).push(i); });

function subCost(a, b) {
  if (a === b) return 0;
  const c = CLOSE[a + " " + b];
  if (c !== undefined) return c;
  if (base(a) === base(b)) return .6;
  return vowels.has(a) === vowels.has(b) ? .9 : 1.3;
}

export const splitWords = text => text.replaceAll("’", "'").split(/\s+/).filter(w => /[\p{L}\p{N}_]/u.test(w));
export const cleanWord = w => w.replace(/[^\p{L}\p{N}_'\-]/gu, "");

const mayLink = (word, link) => liaison.has(link.at(-1)) && !mustLink.has(word.toLowerCase());

/** Which words must also be looked up on their own (to spot optional liaisons). */
export function needAlone(clean, whole) {
  return whole.length !== clean.length ? clean : clean.filter((w, i) => mayLink(w, units(whole[i])));
}

/** whole: eSpeak's words for the full sentence; alone: Map of word -> its sounds by itself. */
export function expectedSounds(clean, whole, alone) {
  if (whole.length !== clean.length) whole = clean.map(w => alone.get(w));   // eSpeak merged or split words
  return clean.map((word, i) => {
    const link = units(whole[i]);
    return [link, mayLink(word, link) && link.length === units(alone.get(word)).length + 1];
  });
}

/** Turn the model's output (T frames of V values; V can exceed the token list) into the sounds that were made. */
export function hear(logits, V) {
  const T = logits.length / V, probs = new Float32Array(logits.length), toks = [];
  let prev = BLANK;
  for (let t = 0; t < T; t++) {
    const o = t * V; let best = 0, sum = 0;
    for (let v = 1; v < V; v++) if (logits[o + v] > logits[o + best]) best = v;
    for (let v = 0; v < V; v++) sum += probs[o + v] = Math.exp(logits[o + v] - logits[o + best]);
    for (let v = 0; v < V; v++) probs[o + v] /= sum;
    if (best !== BLANK && best !== prev) {
      const tok = TOKENS[best] || "[UNK]";
      if (tok === TILDE && toks.length) {
        const l = toks.at(-1); if (!l[0].endsWith(TILDE)) l[0] += TILDE; l[2] = t;
      } else if ([...tok].length === 1) { const u = units(tok); if (u.length) toks.push([u[0], t, t]); }
    } else if (best !== BLANK && best === prev && toks.length) toks.at(-1)[2] = t;
    prev = best;
  }
  for (const k of toks) k[0] = units(k[0])[0] || k[0];
  return {toks, probs, T, V};
}

/** How strongly the model also considered `unit` around these frames. */
function belief(unit, {probs, T, V}, lo, hi) {
  const ids = unitIds[base(unit)]; lo = Math.max(0, lo);
  if (!ids || hi < lo) return 0;
  let p = 0, nasal = 0;
  for (let t = lo; t < Math.min(T, hi + 1); t++) p = Math.max(p, ids.reduce((s, i) => s + probs[t * V + i], 0));
  if ("aɛɔœ".includes(base(unit))) {                           // nasal or not is decided by the tilde
    for (let t = lo; t < Math.min(T, hi + 3); t++) nasal = Math.max(nasal, probs[t * V + TILDE_ID]);
    p *= unit.endsWith(TILDE) ? nasal : 1 - nasal;
  }
  return p;
}

export function assess(words, expected, heard) {
  const {toks} = heard;
  if (!words.length) return {score: 0, words: [], heard: ""};
  const exp = [], dele = [];
  expected.forEach(([us, linked], w) => us.forEach((u, k) => {
    exp.push([u, w]); dele.push(optional.has(u) || (linked && k === us.length - 1) ? .1 : 1);
  }));
  const got = toks.map(t => t[0]), n = exp.length, m = got.length;
  if (!n) return {score: 0, words: [], heard: got.join("")};
  const edge = i => i === 0 || i === n || exp[i][1] !== exp[i - 1][1];
  const ins = (i, j) => optional.has(got[j]) || (edge(i) && liaison.has(got[j])) ? .15 : .8;

  const D = Array.from({length: n + 1}, () => new Float64Array(m + 1));
  for (let i = 1; i <= n; i++) D[i][0] = D[i - 1][0] + dele[i - 1];
  for (let j = 1; j <= m; j++) D[0][j] = D[0][j - 1] + ins(0, j - 1);
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++)
    D[i][j] = Math.min(D[i - 1][j - 1] + subCost(exp[i - 1][0], got[j - 1]), D[i - 1][j] + dele[i - 1], D[i][j - 1] + ins(i, j - 1));

  const ops = [];
  for (let i = n, j = m; i || j;) {
    if (i && j && near(D[i][j], D[i - 1][j - 1] + subCost(exp[i - 1][0], got[j - 1]))) {
      i--; j--; ops.push({i, j, cost: subCost(exp[i][0], got[j])});
    } else if (i && near(D[i][j], D[i - 1][j] + dele[i - 1])) { i--; ops.push({i, j: null, cost: dele[i]}); }
    else { const cost = ins(i, j - 1); j--; if (cost > .5) ops.push({i: null, j, at: Math.min(i, n - 1)}); }
  }
  ops.reverse();

  const result = words.map(word => ({word, sounds: [], extra: 0}));
  let last = 0;
  ops.forEach((op, x) => {
    if (op.i === null) { result[exp[op.at][1]].extra += .3; return; }
    const [unit, w] = exp[op.i]; let h = null, lo, hi;
    if (op.j !== null) { [h, lo, hi] = toks[op.j]; last = hi; }
    else { lo = last; const next = ops.slice(x + 1).find(o => o.j !== null); hi = next ? toks[next.j][1] : heard.T - 1; }
    let penalty = Math.min(1, op.cost);
    if (penalty > .3) penalty *= 1 - Math.min(1, 1.6 * belief(unit, heard, lo - 1, hi + 1));  // soften when unsure
    result[w].sounds.push({expected: unit, heard: h, ok: penalty <= .35, penalty});
  });

  let total = 0, weight = 0;
  for (const r of result) {
    const k = Math.max(1, r.sounds.length);
    r.score = Math.round(100 * Math.max(0, 1 - (r.sounds.reduce((s, x) => s + x.penalty, 0) + r.extra) / k));
    delete r.extra;
    r.ipa = r.sounds.map(s => s.expected).join("");
    r.tips = r.sounds.filter(s => !s.ok && TIPS[s.expected]).slice(0, 2)
      .map(s => ({sound: s.expected, heard: s.heard, name: TIPS[s.expected][0], how: TIPS[s.expected][1]}));
    total += r.score * k; weight += k;
  }
  return {score: Math.round(total / weight), words: result, heard: got.join("")};
}
