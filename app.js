import {DRILLS, TIPS} from "./data.js";
import {record, unlock, wav} from "./recorder.js";
import {transcribe, tutor} from "./groq.js";
import {PERSONAS, greeting} from "./personas.js";

const $ = s => document.querySelector(s);
const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { return null; } };
const button = (label, act) => { const b = el("button", "", label); b.onclick = act; return b; };
const status = t => $("#status").textContent = t;
let tab = "talk", chat = [], gen = 0, gentle = 0, target = "", rec = null, busy = false, modelReady = false, voices = [], english = [];

/* ---------- pronunciation model (in a worker) ---------- */
let worker, nextId = 0; const waiting = new Map();
function ask(type, data = {}) {
  if (!worker) {
    worker = new Worker(new URL("./worker.js", import.meta.url), {type: "module"});
    worker.onmessage = ({data: m}) => {
      if (m.type === "progress") { $("#bar").value = m.part; $("#loadtext").textContent = m.part < 1 ? `Downloading… ${Math.round(m.part * 100)}%` : "Starting the pronunciation checker…"; return; }
      const w = waiting.get(m.id); waiting.delete(m.id); if (w) "error" in m ? w.no(Error(m.error)) : w.yes(m.ok);
    };
    worker.onerror = () => { waiting.forEach(w => w.no(Error("The pronunciation checker stopped. Close and reopen the app."))); waiting.clear(); };
  }
  return new Promise((yes, no) => { const id = ++nextId; waiting.set(id, {yes, no}); worker.postMessage({id, type, ...data}); });
}
async function loadModel() {
  $("#setup").hidden = true; $("#loading").hidden = false; $("#bar").hidden = false; $("#loadtext").textContent = "Loading the pronunciation checker…";
  try {
    await ask("load"); modelReady = true; store("installed", "1"); $("#loading").hidden = true; ui(); prepare();
    navigator.storage?.persist?.().catch(() => {});
  } catch (e) {
    $("#bar").hidden = true; $("#loadtext").textContent = e.message + " Check your connection and try again. ";
    $("#loadtext").append(button("Try again", loadModel));
  }
}
const prepare = () => { if (modelReady && tab === "drill") ask("prepare", {text: target}).catch(() => {}); };

/* ---------- voice ---------- */
const quality = v => /premium|natural/i.test(v.name + v.voiceURI) ? 2 : /enhanced|améliorée/i.test(v.name + v.voiceURI) ? 1 : 0;
function loadVoices() {
  if (!window.speechSynthesis) return;
  voices = speechSynthesis.getVoices().filter(v => /^fr/i.test(v.lang))
    .sort((a, b) => quality(b) - quality(a) || /fr.FR/.test(b.lang) - /fr.FR/.test(a.lang) || /thomas|audrey/i.test(b.name) - /thomas|audrey/i.test(a.name));
  // iPhones list joke voices as English, so prefer the known good ones.
  const good = v => /samantha|ava|zoe|allison|susan|nicky|evan|nathan|daniel|kate|serena|karen|moira/i.test(v.name);
  english = speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang))
    .sort((a, b) => quality(b) - quality(a) || good(b) - good(a) || /en.(US|GB)/.test(b.lang) - /en.(US|GB)/.test(a.lang));
  for (const [id, list] of [["voice", voices], ["voice2", english]]) {
    $("#" + id).replaceChildren(...list.map(v => { const o = el("option", "", `${v.name} (${v.lang})`); o.value = v.voiceURI; return o; }));
    if (list.some(v => v.voiceURI === store(id))) $("#" + id).value = store(id);
  }
  $("#voicenote").textContent = voices.length ? "For a more natural voice on iPhone, open Settings, search for Spoken Content, then Voices, French, and download an Enhanced or Premium voice."
    : "No French voice was found. On iPhone, open Settings, search for Spoken Content, then Voices, and add a French one.";
}
if (window.speechSynthesis) { speechSynthesis.onvoiceschanged = loadVoices; loadVoices(); setTimeout(loadVoices, 1000); }
let voiceUnlocked = false, current = [];
function unlockVoice() {                                       // iPhones only speak later if a tap started speech once
  if (voiceUnlocked || !window.speechSynthesis) return; voiceUnlocked = true;
  const u = new SpeechSynthesisUtterance(" "); u.volume = 0; speechSynthesis.speak(u);
}
const hush = () => { if (window.speechSynthesis && (speechSynthesis.speaking || speechSynthesis.pending)) speechSynthesis.cancel(); };
/** Speak French text, or a list of {lang, text} parts with a voice for each language. */
function say(what, slow, tone = PERSONAS.kind) {
  const parts = typeof what === "string" ? [{lang: "fr", text: what}] : what, size = parts.reduce((n, p) => n + p.text.length, 0);
  if (!window.speechSynthesis) return Promise.resolve();
  return new Promise(done => {
    hush(); voiceUnlocked = true;
    current = parts.map(({lang, text}) => {                    // kept in a variable so Safari doesn't drop them
      const u = new SpeechSynthesisUtterance(text), isEn = lang === "en";
      const v = (isEn ? english : voices).find(v => v.voiceURI === $(isEn ? "#voice2" : "#voice").value);
      if (v) u.voice = v; u.lang = v?.lang || (isEn ? "en-US" : "fr-FR");
      u.rate = slow ? (isEn ? .8 : .55) : $("#rate").value * tone.rate; u.pitch = tone.pitch; return u;
    });
    current.forEach(u => u.onerror = () => done()); current.at(-1).onend = () => done();
    current.forEach(u => speechSynthesis.speak(u));
    setTimeout(done, 3000 + size * (slow ? 200 : 110));  // Safari sometimes never reports the end
  });
}

/* ---------- recording ---------- */
function ui() {
  const m = $("#mic"); m.classList.toggle("on", !!rec); m.disabled = busy || !modelReady;
  m.textContent = rec ? "Stop" : busy ? "Working…" : modelReady ? "Start speaking" : "Not ready yet";
}
async function start() {
  if (rec || busy || !modelReady || !["talk", "drill"].includes(tab)) return;
  const mode = tab, goal = target, mine = gen;
  if (mode === "talk" && !store("key")) { status("Add your free Groq key in Settings to use conversation."); return; }
  hush(); busy = true; ui(); let audio = null;
  try {
    const r = await record({pause: mode === "drill" ? 1.1 : 1.7, onLevel: x => $("#meter progress").value = Math.min(100, x * 600)});
    rec = r; busy = false; ui(); status("Listening… I stop when you pause.");
    audio = await r.result;
  } catch (e) {
    rec = null; busy = false; ui();
    return status(e.name === "NotAllowedError" ? "The microphone is blocked. Allow it for this app in Settings, then try again." : "The microphone couldn't start. Close other apps using it and try again.");
  }
  rec = null;
  if (!audio) { ui(); return status("I didn't hear anything. Tap the button to try again."); }
  if (mine !== gen || (tab !== mode)) { ui(); return status("Tap the button, then speak French."); }
  busy = true; ui(); let ok = false;
  try { ok = mode === "drill" ? await drillTurn(audio, goal) : await talkTurn(audio); }
  catch (e) { status(e.message); }
  busy = false; ui();
  if (ok && mode === "talk" && tab === "talk" && mine === gen && $("#free").checked && !document.hidden) start();
}
$("#mic").onclick = () => { unlockVoice(); try { unlock(); } catch { /* start() reports it */ } rec ? rec.stop() : start(); };
document.addEventListener("visibilitychange", () => { if (document.hidden) { rec?.stop(); hush(); } });

async function drillTurn(audio, goal) {
  status("Checking your pronunciation…");
  if (!await ask("listen", {audio})) throw Error("I couldn't make out any speech. Try again, a little louder.");
  const r = await ask("score", {text: goal}); recordSounds(r);
  $("#drillout").replaceChildren(scoreCard(r, "Your attempt", audio)); $("#drillout").scrollIntoView({block: "nearest", behavior: "smooth"});
  status("Tap the button to try again."); return true;
}
async function talkTurn(audio) {
  const mine = gen; status("Listening back…");
  const sounds = ask("listen", {audio}), words = transcribe(wav(audio), store("key"));
  sounds.catch(() => {}); const text = await words, n = await sounds;
  if (mine !== gen) return false;
  if (!text || !n) throw Error("I couldn't make out any speech. Try again, a little louder.");
  const r = await ask("score", {text}); recordSounds(r); return converse(text, r, audio);
}

/* ---------- conversation ---------- */
async function converse(text, r, audio) {
  const mine = gen, card = r ? scoreCard(r, "You", audio) : el("div", "card you");
  if (!r) card.append(el("div", "who", "You (edited)"), el("p", "fr", text));
  const fixes = el("div"); fixes.append(el("p", "soft", "Checking your grammar…")); card.append(fixes);
  $("#log").append(card); card.scrollIntoView({block: "start", behavior: "smooth"}); status("The tutor is thinking…");
  let t;
  const weak = r ? r.words.filter(w => w.score < 55).sort((a, b) => a.score - b.score).slice(0, 2).map(w => w.word) : [];
  const persona = gentle > 0 ? "kind" : $("#persona").value;
  try { t = await tutor({text, history: chat, level: $("#level").value, topic: $("#topic").value, persona, mix: $("#mix").checked, weak, key: store("key")}); }
  catch (e) {
    if (mine !== gen) return false;
    fixes.replaceChildren(el("p", "", e.message), button("Try again", () => { if (!busy) { card.remove(); again(text); } })); status(""); return false;
  }
  if (mine !== gen) return false;
  fixes.replaceChildren();
  if (t.corrections.length) {
    t.corrections.forEach(c => fixes.append(fixRow(c))); fixes.append(el("p", "", "Say: " + t.corrected));
    const p = progress(); p.mistakes = [...t.corrections, ...p.mistakes].slice(0, 100); store("progress", JSON.stringify(p));
  } else fixes.append(el("p", "soft", "No grammar mistakes found."));
  const a = el("div", "acts");
  a.append(button("Listen", () => say(t.corrected)), button("Practise this", () => { setTarget(t.corrected); show("drill"); }), button("Not what I said", () => editTurn(text)));
  fixes.append(a); chat.push({role: "user", content: text}, {role: "assistant", content: t.reply}); gentle = t.mood === "serious" ? 2 : Math.max(0, gentle - 1);   // stay kind for two more turns
  const tone = t.mood === "serious" ? "kind" : persona; tutorCard(t, tone);
  status("Speaking…"); await say(t.parts, false, PERSONAS[tone]); status("Your turn."); return true;
}
async function again(text) { busy = true; ui(); try { await converse(text); } finally { busy = false; ui(); } }
function editTurn(text) {
  if (busy) return; const box = el("div", "card you"), i = el("input"), a = el("div", "acts");
  i.type = "text"; i.value = text; i.lang = "fr"; i.setAttribute("aria-label", "What you said");
  const send = () => { const v = i.value.trim(); if (!v || busy) return; unlockVoice(); box.remove(); again(v); };
  i.onkeydown = e => { if (e.key === "Enter") send(); };
  a.append(button("Send", send), button("Cancel", () => box.remove())); box.append(el("div", "who", "Type what you actually said"), i, a); $("#log").append(box); i.focus();
}
const fixRow = c => { const d = el("div", "fix"); d.append(el("s", "", c.said), " → ", el("b", "", c.better), el("div", "", c.why)); return d; };
function tutorCard(t, persona) {
  const c = el("div", "card"), p = el("p", "fr"), a = el("div", "acts"), more = el("p", "soft"); more.hidden = true;
  t.parts.forEach((x, i) => { const s = el("span", "", x.text); s.lang = x.lang; p.append(i ? " " : "", s); });
  const reveal = x => { more.hidden = false; more.textContent = x; };
  a.append(button("Listen", () => say(t.parts, false, PERSONAS[persona])), button("Slowly", () => say(t.parts, true)));
  if (t.reply_en) a.append(button("Translate", () => reveal(t.reply_en)));
  if (t.hint) a.append(button("What can I say?", () => reveal("Try: " + t.hint)));
  c.append(el("div", "who", "Camille"), p, a, more); $("#log").append(c); c.scrollIntoView({block: "end", behavior: "smooth"});
}
function fresh() {
  gen++; gentle = 0; rec?.stop(); hush(); $("#log").replaceChildren();
  const i = $("#topic").selectedIndex, persona = $("#persona").value, t = greeting(persona, $("#mix").checked, i === 0 || i === 7);
  tutorCard(t, persona); chat = [{role: "assistant", content: t.reply}];
}

/* ---------- score card ---------- */
let playing;
function scoreCard(r, who, audio) {
  const c = el("div", "card you"), w = el("div", "who"), row = el("div", "words"), d = el("div", "detail"), a = el("div", "acts");
  w.append(el("span", "", who), el("span", "", `Pronunciation ${r.score}/100`)); d.hidden = true; row.lang = "fr";
  const open = x => {
    const h = el("p"); h.append(el("b", "", x.word), `  /${x.ipa}/  ${x.score}/100`); d.hidden = false; d.replaceChildren(h);
    x.tips.forEach(t => d.append(el("p", "", `${t.name}: ${t.heard ? `I heard /${t.heard}/. ` : "I didn't hear it. "}${t.how}`)));
    if (!x.tips.length) d.append(el("p", "soft", x.score >= 80 ? "This sounded good." : "Close. Listen and compare."));
    d.append(button("Listen to this word", () => say(x.word, true)));
  };
  r.words.forEach(x => { const b = button(x.word, () => open(x)); b.className = "w " + (x.score >= 80 ? "good" : x.score >= 55 ? "mid" : "bad"); b.setAttribute("aria-label", `${x.word}, ${x.score} out of 100`); row.append(b); });
  const worst = [...r.words].sort((a, b) => a.score - b.score)[0]; if (worst?.score < 80) open(worst);
  a.append(button("Hear yourself", () => {
    hush(); playing?.pause(); const url = URL.createObjectURL(wav(audio)); playing = new Audio(url);
    playing.onended = () => URL.revokeObjectURL(url); playing.play().catch(() => status("Playback was blocked. Tap again."));
  }));
  c.append(w, row, d, a); return c;
}

/* ---------- progress ---------- */
function progress() { try { const p = JSON.parse(store("progress")); if (p?.sounds && p.mistakes) return p; } catch { /* start afresh */ } return {sounds: {}, mistakes: []}; }
function recordSounds(r) {
  const p = progress();
  for (const w of r.words) for (const s of w.sounds) { const c = p.sounds[s.expected] ||= [0, 0]; c[0]++; c[1] += s.ok ? 0 : 1; }
  store("progress", JSON.stringify(p));
}
function stats() {
  const p = progress(), s = $("#stats"); s.replaceChildren(el("h2", "", "Your sounds, hardest first"));
  const rows = Object.entries(p.sounds).filter(([k, c]) => TIPS[k] && c[0] >= 5).map(([k, [n, bad]]) => ({k, acc: Math.round(100 * (1 - bad / n))})).sort((a, b) => a.acc - b.acc);
  if (!rows.length) s.append(el("p", "soft", "Speak a few sentences and your results will appear here."));
  rows.forEach(r => { const d = el("div", "sound"), h = el("div"); h.append(el("b", "", TIPS[r.k][0]), el("span", "", r.acc + "%")); d.append(h, el("span", "soft", TIPS[r.k][1])); s.append(d); });
  s.append(el("h2", "", "Recent grammar corrections")); if (!p.mistakes.length) s.append(el("p", "soft", "None yet."));
  p.mistakes.slice(0, 30).forEach(c => s.append(fixRow(c)));
}

/* ---------- screens and settings ---------- */
function show(t) {
  if (t !== tab) rec?.stop(); tab = t;
  document.querySelectorAll("nav button").forEach(b => b.setAttribute("aria-current", b.dataset.tab === t));
  for (const x of ["talk", "drill", "stats", "set"]) $("#" + x).hidden = x !== t;
  $("#foot").hidden = !["talk", "drill"].includes(t); $("main").scrollTop = 0;
  if (t === "stats") stats(); if (t === "set") keyState(); if (!busy) status("Tap the button, then speak French."); prepare();
}
document.querySelectorAll("nav button").forEach(b => b.onclick = () => show(b.dataset.tab));
function setTarget(t) { target = t; $("#target").textContent = t; $("#drillout").replaceChildren(); document.querySelectorAll("#phrases button").forEach(b => b.setAttribute("aria-current", b.textContent === t)); prepare(); }
$("#sound").append(...Object.keys(DRILLS).map(k => el("option", "", k)));
$("#sound").onchange = () => { const l = DRILLS[$("#sound").value]; $("#phrases").replaceChildren(...l.map(p => { const b = button(p, () => { setTarget(p); $("main").scrollTop = 0; }); b.lang = "fr"; return b; })); setTarget(l[0]); };
$("#sound").onchange();
$("#hear").onclick = () => say(target); $("#slow").onclick = () => say(target, true);
$("#useown").onclick = () => { const v = $("#own").value.trim(); if (/\p{L}/u.test(v)) { setTarget(v); $("#own").value = ""; $("#own").blur(); $("main").scrollTop = 0; } };
$("#own").onkeydown = e => { if (e.key === "Enter") $("#useown").click(); };
const keyState = () => $("#keystate").textContent = store("key") ? "A key is saved on this phone." : "No key saved yet.";
$("#savekey").onclick = () => { const v = $("#key").value.trim(); if (v) { store("key", v); $("#key").value = ""; } keyState(); };
$("#delkey").onclick = () => { store("key", null); keyState(); };
$("#wipe").onclick = () => { if (confirm("Erase your saved sounds and corrections from this phone?")) store("progress", null); };
$("#testvoice").onclick = () => say([{lang: "fr", text: "Bonjour ! Je m'appelle Camille."}, {lang: "en", text: "And this is my English voice."}]);
for (const id of ["voice", "voice2"]) $("#" + id).onchange = e => store(id, e.target.value);
$("#rate").value = store("rate") || .95; $("#rate").onchange = e => store("rate", e.target.value);
for (const id of ["level", "topic", "persona"]) { const s = $("#" + id), v = store(id); if ([...s.options].some(o => o.value === v)) s.value = v; s.onchange = () => { store(id, s.value); if (id !== "level") fresh(); }; }
for (const id of ["free", "mix"]) { $("#" + id).checked = store(id) === "1"; $("#" + id).onchange = e => { store(id, e.target.checked ? "1" : "0"); if (id === "mix" && chat.length < 2) fresh(); }; }
$("#fresh").onclick = fresh;

/* ---------- start ---------- */
fresh(); ui();
const iphone = /iPhone|iPad/.test(navigator.userAgent), standalone = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
if (store("installed")) loadModel();
else {
  const ask = iphone && !standalone; $("#setup").hidden = false; $("#homestep").hidden = !ask; $("#loadstep").hidden = ask;
  $("#skiphome").onclick = () => { $("#homestep").hidden = true; $("#loadstep").hidden = false; };
  $("#download").onclick = loadModel;
}
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
