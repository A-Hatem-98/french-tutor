// Microphone recording that stops by itself when you pause. Gives 16 kHz mono samples.
let ctx, ready;
const session = type => { try { navigator.audioSession.type = type; } catch { /* only Safari has this */ } };

/** Call from a tap: iPhones only allow sound to start from one. */
export function unlock() {
  ctx ||= new (window.AudioContext || window.webkitAudioContext)();
  ready ||= ctx.audioWorklet.addModule(new URL("./mic.js", import.meta.url));
  if (ctx.state !== "running") ctx.resume();
}

export async function record({pause, onLevel}) {
  unlock();
  session("play-and-record");
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true, noiseSuppression: false, autoGainControl: true}});
  } catch (e) { session("playback"); throw e; }
  await ready; await ctx.resume();
  const source = ctx.createMediaStreamSource(stream), node = new AudioWorkletNode(ctx, "mic"), chunks = [];
  source.connect(node); node.connect(ctx.destination);         // the worklet outputs silence
  const rate = ctx.sampleRate;
  let finish, time = 0, spoke = 0, quiet = 0, floor = .01;
  const ended = new Promise(r => finish = r);
  const track = stream.getAudioTracks()[0]; track.onended = () => finish();
  const watchdog = setTimeout(() => finish(), 32000);
  node.port.onmessage = ({data}) => {
    chunks.push(data);
    const dt = data.length / rate, level = Math.sqrt(data.reduce((s, x) => s + x * x, 0) / data.length);
    time += dt; onLevel(level);
    if (time < .25) floor = Math.min(.03, Math.max(.004, level));
    if (level > Math.max(.012, floor * 2.5)) { spoke += dt; quiet = 0; } else quiet += dt;
    if ((spoke > .25 && quiet > pause) || time > 29 || (spoke <= .25 && time > 9)) finish();
  };
  const result = ended.then(async () => {
    clearTimeout(watchdog); node.port.onmessage = null; source.disconnect(); node.disconnect();
    stream.getTracks().forEach(t => t.stop()); onLevel(0); session("playback");
    if (spoke < .15) return null;
    const all = new Float32Array(chunks.reduce((s, c) => s + c.length, 0)); let at = 0;
    for (const c of chunks) { all.set(c, at); at += c.length; }
    return resample(all, rate);
  });
  return {stop: finish, result};
}

export async function resample(samples, rate, to = 16000) {
  if (rate === to) return samples;
  const off = new OfflineAudioContext(1, Math.ceil(samples.length * to / rate), to);
  const buf = off.createBuffer(1, samples.length, rate); buf.copyToChannel(samples, 0);
  const src = off.createBufferSource(); src.buffer = buf; src.connect(off.destination); src.start();
  return (await off.startRendering()).getChannelData(0);
}

export function wav(samples, rate = 16000) {
  const v = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); str(8, "WAVEfmt "); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, samples.length * 2, true);
  samples.forEach((x, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 32767, true));
  return new Blob([v.buffer], {type: "audio/wav"});
}
