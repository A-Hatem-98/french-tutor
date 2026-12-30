// The tutor's ears and brain: Groq's free tier, called straight from the phone with your own key.
import {GROQ_MODELS} from "./data.js";
import {buildPrompt, normalise} from "./personas.js";

const API = "https://api.groq.com/openai/v1/";
const EARS = ["whisper-large-v3", "whisper-large-v3-turbo"];  // each has its own daily allowance
const cooldown = {};
export const plain = t => (t.replaceAll("’", "'").toLowerCase().match(/[\p{L}\p{N}_'-]+/gu) || []).join(" ");

async function call(path, key, init, seconds) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), seconds * 1000);
  try {
    const r = await fetch(API + path, {...init, method: "POST", signal: stop.signal, headers: {...init.headers, Authorization: "Bearer " + key}});
    if (r.ok) return await r.json();
    const err = Error("status " + r.status); err.status = r.status; err.wait = +r.headers.get("retry-after") || 60; throw err;
  } finally { clearTimeout(timer); }
}

/** Try each model until one answers. */
async function firstOf(models, attempt) {
  let limited = false, last;
  for (const m of models) {
    if (cooldown[m] > Date.now()) { limited = true; continue; }
    try { return await attempt(m); }
    catch (e) {
      last = e;
      if (e.status === 401 || e.status === 403) throw Error("Groq rejected your key. Check it in Settings.");
      if (e.status === 429) { limited = true; cooldown[m] = Date.now() + Math.min(e.wait, 3600) * 1000; }
      else if (!e.status && !(e instanceof SyntaxError)) break;  // no connection, so other models won't help
    }
  }
  if (last && !last.status && !(last instanceof SyntaxError)) throw Error("Groq couldn't be reached. Check your internet connection.");
  if (limited) throw Error("You've reached Groq's free limit for now. The Pronounce tab still works; try conversation again later.");
  throw Error("Groq had a problem answering. Please try again.");
}

const needKey = key => { if (!key) throw Error("Add your free Groq key in Settings to use conversation."); };

export async function transcribe(blob, key) {
  needKey(key);
  const text = await firstOf(EARS, async model => {
    const f = new FormData();
    f.append("file", blob, "speech.wav"); f.append("model", model); f.append("language", "fr");
    f.append("temperature", "0"); f.append("response_format", "json");
    return (await call("audio/transcriptions", key, {body: f}, 30)).text;
  });
  return (text || "").trim();
}

export async function tutor(turn) {
  const t = await answer(turn);
  // Never joke about something serious: drop that reply and let Kind Camille answer instead.
  return t.mood === "serious" ? {...await answer({...turn, persona: "kind"}), mood: "serious"} : t;
}

async function answer({text, history, key, ...style}) {
  needKey(key);
  const {system, schema} = buildPrompt(style);
  const messages = [
    {role: "system", content: system},
    ...history.slice(-8).map(h => ({role: h.role, content: h.content.slice(0, 600)})),
    {role: "user", content: text.slice(0, 1500)}];
  const t = await firstOf(GROQ_MODELS, async model => {
    const body = {model, messages, temperature: style.persona === "savage" ? .8 : .4, max_completion_tokens: 1500,
      response_format: {type: "json_schema", json_schema: {name: "tutor_turn", strict: true, schema}}};
    if (model.includes("gpt-oss")) body.reasoning_effort = "low";
    const r = await call("chat/completions", key, {body: JSON.stringify(body), headers: {"Content-Type": "application/json"}}, 30);
    return normalise({...JSON.parse(r.choices[0].message.content), engine: model.split("/").pop()});
  });
  t.corrections = (t.corrections || []).filter(c => plain(c.said) !== plain(c.better)).slice(0, 3);
  return t;
}
