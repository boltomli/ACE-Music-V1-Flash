// Turns a film into an MP4 file with the browser's own encoders (WebCodecs), faster than it
// plays. No FFmpeg and no recording of the screen: each frame is drawn for its exact time.
import {Mp4Writer, OPUS_HEAD, join} from "/visuals-mp4.js";

const RATE = 48000;
const PIECE = 4 << 20;   // bytes sent to the service at a time

/** Encoders worth asking for, best first. H.264 with AAC plays everywhere. */
const videoCodecs = (fps, pixels, codec) => codec === "hevc" ? [`hvc1.1.6.L${pixels > 2_100_000 ? fps > 30 ? 153 : 150 : fps > 30 ? 123 : 120}.B0`]
  : pixels > 2_100_000 ? ["avc1.640033", "avc1.640034", "vp09.00.51.08"]
  : [fps > 30 ? "avc1.64002a" : "avc1.640028", fps > 30 ? "avc1.42002a" : "avc1.420028", "vp09.00.41.08"];
const AUDIO_CODECS = ["mp4a.40.2", "opus"];

// The AAC encoder starts with silence that is not part of the song.
const AAC_SILENCE = 2112;

export const canExport = () => ["VideoEncoder", "AudioEncoder", "VideoFrame", "AudioData"].every((name) => name in globalThis);

async function choose(Encoder, configs) {
  for (const config of configs) {
    const {supported} = await Encoder.isConfigSupported(config).catch(() => ({}));
    if (supported) return config;
  }
  return null;
}

/** The bits a second a picture of this size is given; `rate` is a part of the usual, and HEVC needs fewer for the same
 *  picture. Fine lines on black need more than a filmed picture does; 4K needs less for each pixel. */
export const bitsFor = ({width, height, fps, rate = 1, codec = "avc"}) => Math.round(width * height * 30 * (width * height > 2_100_000 ? 0.13 : 0.22) * (fps > 30 ? 1.5 : 1) * rate * (codec === "hevc" ? 0.6 : 1));
export const SOUND_BITS = 192000;

/** The encoders this browser would use, or null. `codec` is "avc" or "hevc", for which there is no other. */
export async function encoders({width, height, fps, rate, codec: wanted}) {
  if (!canExport()) return null;
  const bitrate = bitsFor({width, height, fps, rate, codec: wanted});
  const video = await choose(VideoEncoder, videoCodecs(fps, width * height, wanted).map((codec) =>
    ({codec, width, height, framerate: fps, bitrate, latencyMode: "quality", ...(codec.startsWith("avc") ? {avc: {format: "avc"}} : codec.startsWith("hvc") ? {hevc: {format: "hevc"}} : {})})));
  const audio = await choose(AudioEncoder, AUDIO_CODECS.map((codec) => ({codec, sampleRate: RATE, numberOfChannels: 2, bitrate: SOUND_BITS})));
  return video && audio ? {video, audio} : null;
}

/** The samples of a part, with short fades where it cuts into the song. */
export function excerpt(channels, from, to) {
  const start = Math.round(from * RATE), end = Math.min(channels[0].length, Math.round(to * RATE));
  if (start === 0 && end === channels[0].length) return channels;
  return channels.map((channel) => {
    const part = channel.slice(start, end), rise = start ? RATE * 0.02 : 0, fall = end < channel.length ? Math.min(part.length / 2, RATE * 1.2) : 0;
    for (let i = 0; i < rise; i++) part[i] *= i / rise;
    for (let i = 0; i < fall; i++) part[part.length - 1 - i] *= i / fall;
    return part;
  });
}

const bytesOf = (chunk) => { const bytes = new Uint8Array(chunk.byteLength); chunk.copyTo(bytes); return bytes; };
const copyOf = (source) => source ? new Uint8Array(ArrayBuffer.isView(source) ? source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength) : source.slice(0)) : null;
const units = (microseconds, clock) => Math.round(microseconds * clock / 1e6);

/** Wait until an encoder has room, without counting on timers: a page in the background slows them. */
const room = (encoder, limit) => encoder.encodeQueueSize <= limit ? null : new Promise((resolve) => {
  const check = () => { if (encoder.encodeQueueSize <= limit) { encoder.removeEventListener("dequeue", check); clearInterval(timer); resolve(); } };
  const timer = setInterval(check, 200);
  encoder.addEventListener("dequeue", check);
});
/** Let the page answer clicks between frames. */
const breathe = () => new Promise((resolve) => { const {port1, port2} = new MessageChannel(); port1.onmessage = () => { port1.close(); resolve(); }; port2.postMessage(0); });

/**
 * Encode the whole film. `film` is already at the size of the file; `channels` hold the song at
 * 48 kHz; `range` is the part of the song to take; `send(at, bytes)` stores a piece of the file
 * and may take its time.
 */
export async function exportFilm({film, channels: whole, range, fps, rate, codec, send, progress = () => {}, signal}) {
  const {width, height} = film, {from = 0, to = whole[0].length / RATE} = range || {};
  const channels = excerpt(whole, from, to), seconds = channels[0].length / RATE;
  const config = await encoders({width, height, fps, rate, codec});
  if (!config) throw new Error("WebCodecs");
  let failure = null, pieces = [], waiting = 0, sent = 0;
  const writer = new Mp4Writer((bytes) => { pieces.push(bytes); waiting += bytes.length; });
  const flush = async () => {
    const bytes = join(pieces);
    pieces = []; waiting = 0;
    await send(sent, bytes);
    sent += bytes.length;
  };
  const details = {video: {width, height, codec: config.video.codec}, audio: {rate: RATE, channels: 2, codec: config.audio.codec}};
  const clock = fps * 1000, aac = config.audio.codec !== "opus";
  writer.track("video", {clock});
  writer.track("audio", {clock: RATE, skip: aac ? AAC_SILENCE : 0});
  const encoder = (Kind, name, rate, length) => {
    const made = new Kind({
      error: (error) => { failure ??= error; },
      output: (chunk, meta) => {
        const found = meta?.decoderConfig;
        if (found?.description) details[name].description ??= copyOf(found.description);
        if (found?.colorSpace) details[name].colorSpace ??= found.colorSpace.toJSON?.() || found.colorSpace;
        writer.add(name, bytesOf(chunk), {time: units(chunk.timestamp, rate), length: length || units(chunk.duration, rate), key: chunk.type === "key"});
      },
    });
    made.configure(config[name]);
    return made;
  };
  const video = encoder(VideoEncoder, "video", clock, 1000), audio = encoder(AudioEncoder, "audio", RATE, aac ? 1024 : 0);
  const check = () => {
    signal?.throwIfAborted();
    // Without its graphics context a film goes on in black, and must not replace a good file.
    if (film.gl?.isContextLost()) throw new Error("WebGL context lost");
    if (failure) throw failure;
  };
  try {
    const frames = Math.ceil(seconds * fps), block = RATE / 10;
    let heard = 0;
    for (let i = 0; i < frames; i++) {
      check();
      // Sound a little ahead of the picture, so the two lie next to each other in the file.
      for (; heard < channels[0].length && heard / RATE < (i + 1) / fps + 0.5; heard += block) {
        const count = Math.min(block, channels[0].length - heard), data = new Float32Array(count * 2);
        channels.forEach((channel, c) => data.set(channel.subarray(heard, heard + count), c * count));
        const sound = new AudioData({format: "f32-planar", sampleRate: RATE, numberOfFrames: count, numberOfChannels: 2, timestamp: Math.round(heard / RATE * 1e6), data});
        audio.encode(sound);
        sound.close();
      }
      await film.prepare?.(from + i / fps);
      film.draw(from + i / fps);
      check();
      const frame = new VideoFrame(film.canvas, {timestamp: Math.round(i / fps * 1e6), duration: Math.round(1e6 / fps)});
      video.encode(frame, {keyFrame: i % (fps * 2) === 0});
      frame.close();
      await room(video, 4);
      if (waiting > PIECE) await flush();
      if (i % 4 === 0) { progress(i / frames); await breathe(); }
    }
    await Promise.all([video.flush(), audio.flush()]);
    check();
    if (!aac) {
      // The header says how much of the start Opus uses up. Some browsers leave it out.
      const head = details.audio.description ||= OPUS_HEAD;
      writer.tracks.audio.skip = new DataView(head.buffer, head.byteOffset).getUint16(10, true);
    }
    const patch = writer.finish(details);
    await flush();
    check();
    await send(patch.at, patch.bytes);
    progress(1);
    return {bytes: writer.position, seconds, codec: details.video.codec};
  } finally {
    for (const made of [video, audio]) if (made.state !== "closed") made.close();
  }
}
