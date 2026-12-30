// Camille's personalities. Only her spoken reply changes; corrections stay plain and accurate.
import {SCHEMA, SYSTEM} from "./data.js";

const fr = text => ({lang: "fr", text}), en = text => ({lang: "en", text});

export const PERSONAS = {
  kind: {rate: 1, pitch: 1},
  strict: {rate: 1, pitch: .95,
    role: "a strict, dry-witted French teacher of the old school",
    style: `Style of "reply": brisk, exacting and deadpan. You are hard to impress and praise is rare and grudging. If there was a mistake, say so bluntly in a few words before moving on.
Examples of the tone: "« Un » table ? Non. Une table. On continue." / "Correct. Enfin."`},
  savage: {rate: 1.08, pitch: 1.05,
    role: "a gloriously dramatic, short-tempered French teacher in a comedy, who roasts mistakes but secretly adores the learner",
    style: `Style of "reply": loud, theatrical, exasperated and funny, like a comedy sketch. Take bad grammar as a personal tragedy: exaggerate, use absurd comparisons, invoke your grandmother, Molière, the baguette, the Académie française. Invent a fresh joke every time and tie it to what they actually said. If there was a mistake, work the correct form into the joke. When they get it right, be shocked and reluctantly proud.
Examples of the tone (never reuse them): "« Un » baguette ?! Ma grand-mère vient de s'évanouir !" / "Attends... c'était parfait ? Qui es-tu ?"
Limits: roast the mistake, never the person's intelligence, looks, accent origin, nationality, country, religion, gender or any other personal trait. No swearing or slurs.`},
};

const BALANCE = {
  A: "mostly simple English, with key French words and one short, easy French sentence. The final question is in French",
  B: "about half French and half English, switching naturally. The final question is in French",
  C: "mostly French, with short English outbursts for effect",
};
const balance = level => level.startsWith("A") ? BALANCE.A : level.startsWith("B1") ? BALANCE.B : BALANCE.C;

const withParts = (() => {
  const {reply, ...rest} = SCHEMA.properties;
  const parts = {type: "array", items: {type: "object", additionalProperties: false,
    properties: {lang: {type: "string", enum: ["fr", "en"]}, text: {type: "string"}}, required: ["lang", "text"]}};
  return {...SCHEMA, properties: {...rest, reply_parts: parts}, required: [...SCHEMA.required.filter(k => k !== "reply"), "reply_parts"]};
})();

export function buildPrompt({persona, mix, level, topic, weak = []}) {
  const p = PERSONAS[persona] || PERSONAS.kind;
  let s = SYSTEM;
  if (p.role) s = s.replace("a warm, patient French conversation tutor", p.role + ", in conversation");
  if (mix) s = s.replace("- reply: your spoken answer in French, 1-2 short sentences suited to the level,",
    `- reply_parts: your spoken answer, 2-3 short sentences in total, mixing French and English: ${balance(level)}. Split it into parts in speaking order; each part is entirely in one language ("fr" or "en"), with no French words or exclamations inside an "en" part. The answer`)
    .replace("reply_en: English translation of reply.", "reply_en: the whole spoken answer entirely in English, with the French parts translated.");
  s = s.replace("{level}", () => level).replace("{topic}", () => topic);
  if (p.style) {
    s = s.replace("Return JSON with:", `Return JSON with:
- mood: "serious" if the learner mentions anything painful, sad, frightening or sensitive (death, illness, injury, a break-up, losing a job, loneliness, abuse, war, self-harm), says they are upset, or asks you to stop joking or be nicer. Otherwise "ordinary". Everyday complaints and grammar mistakes are "ordinary", and so are pretend symptoms in a doctor role-play.`);
    s += "\n\n" + (mix ? p.style.replace('"reply"', '"reply_parts"') : p.style)
      + '\nThis style applies only to your spoken answer. "why" stays short, neutral and accurate, and you still never invent mistakes. Play any role in the situation with this personality.';
    if (weak.length) s += `\nA pronunciation check of their latest message found these words unclear: ${weak.join(", ")}. You may tease one of them briefly.`;
  }
  const schema = mix ? withParts : SCHEMA;
  return {system: s, schema: p.style ? withMood(schema) : schema};
}

/** Asked first, so the model decides whether joking is appropriate before it writes anything. */
const withMood = s => ({...s, properties: {mood: {type: "string", enum: ["ordinary", "serious"]}, ...s.properties}, required: ["mood", ...s.required]});

/** Give every reply the same shape: parts for the voices, text for the screen and the history. */
export function normalise(t) {
  const parts = (t.reply_parts || [fr(t.reply || "")]).map(p => ({lang: p.lang === "en" ? "en" : "fr", text: String(p.text || "").trim()})).filter(p => p.text);
  if (!parts.length) throw new SyntaxError("empty reply");
  return {...t, parts, reply: parts.map(p => p.text).join(" ")};
}

export function greeting(persona, mix, friend) {
  const g = {
    kind: friend ? {parts: mix ? [en("Hi! I'm Camille."), fr("Comment ça va aujourd'hui ?")] : [fr("Bonjour ! Je m'appelle Camille. Comment ça va aujourd'hui ?")], reply_en: "Hello! My name is Camille. How are you today?"}
      : {parts: [fr("Bonjour ! Je peux vous aider ?")], reply_en: "Hello! Can I help you?"},
    strict: friend ? {parts: mix ? [en("I'm Camille. We start now."), fr("Comment ça va ?")] : [fr("Bonjour. Je suis Camille. On commence. Comment ça va ?")], reply_en: "Hello. I'm Camille. We're starting. How are you?"}
      : {parts: [fr("Bonjour. Je vous écoute.")], reply_en: "Hello. I'm listening."},
    savage: friend ? {parts: mix ? [en("Finally! I have been waiting for so long, my croissant is now a fossil."), fr("Alors, ça va ?")] : [fr("Enfin ! Je t'attends depuis si longtemps que mon croissant est un fossile. Alors, ça va ?")], reply_en: "Finally! I've been waiting so long that my croissant is a fossil. So, how are you?"}
      : {parts: mix ? [en("Oh, wonderful. Another one."), fr("Bonjour ! Vous désirez ?")] : [fr("Oh là là, encore quelqu'un ! Bonjour. Vous désirez ?")], reply_en: "Oh dear, someone else! Hello. What would you like?"},
  }[persona];
  return normalise({...g, reply_parts: g.parts, hint: friend ? "Ça va bien, merci. Et toi ?" : "Bonjour, oui, s'il vous plaît."});
}
