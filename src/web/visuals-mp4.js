// Writes an MP4 file from encoded pictures and sound as they arrive, so that a whole film never
// has to fit in memory: the media goes out first, and the index of it (moov) at the end.

const text = (value) => Uint8Array.from(value, (c) => c.charCodeAt(0));
const number = (value, bytes) => Uint8Array.from({length: bytes}, (_, i) => Math.floor(value / 256 ** (bytes - 1 - i)) % 256);
const u8 = (value) => number(value, 1), u16 = (value) => number(value, 2), u32 = (value) => number(value, 4), u64 = (value) => number(value, 8);
const zeros = (count) => new Uint8Array(count);

export function join(parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

const box = (type, ...parts) => { const body = join(parts); return join([u32(body.length + 8), text(type), body]); };
const full = (type, version, flags, ...parts) => box(type, u8(version), number(flags, 3), ...parts);
const table = (entries, bytes) => {
  // Entries of equal width, written in one pass: a film has thousands.
  const out = new Uint8Array(4 + entries.length * bytes), view = new DataView(out.buffer);
  view.setUint32(0, entries.length / (entries.width || 1));
  entries.forEach((value, i) => bytes === 8 ? view.setBigUint64(4 + i * 8, BigInt(value)) : view.setInt32(4 + i * 4, value | 0));
  return out;
};
const pairs = (list) => Object.assign(list.flat(), {width: list[0]?.length || 1});
const MATRIX = join([0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].map(u32));
const CLOCK = 1000;   // units per second of the whole film

/** Runs of equal values as [count, value], the form MP4 stores durations in. */
export function runs(values) {
  const out = [];
  for (const value of values) {
    if (out.length && out.at(-1)[1] === value) out.at(-1)[0]++;
    else out.push([1, value]);
  }
  return out;
}

/** How long each picture stays: until the next one. An encoder may leave a picture out. */
export function pictureLengths({times, lengths}) {
  const order = [...times].sort((a, b) => a - b);
  return order.map((time, i) => i + 1 < order.length ? order[i + 1] - time : lengths.at(-1));
}

/** An MPEG-4 descriptor: a tag, a length and its content. */
const descriptor = (tag, ...parts) => { const body = join(parts); return join([u8(tag), Uint8Array.of(0x80, 0x80, 0x80, body.length), body]); };
function esds(config) {
  // Some encoders hand over the finished descriptor instead of the two or five bytes in it.
  if (config[0] === 3 && config.length > 12) return full("esds", 0, 0, config);
  return full("esds", 0, 0, descriptor(3, u16(0), u8(0),
    descriptor(4, u8(0x40), u8(0x15), number(0, 3), u32(0), u32(0), descriptor(5, config)), descriptor(6, u8(2))));
}

/** The Opus header a browser did not hand over: stereo from 48 kHz, with libopus's own start of 312 samples. */
export const OPUS_HEAD = Uint8Array.of(...text("OpusHead"), 1, 2, 312 & 255, 312 >> 8, 0x80, 0xbb, 0, 0, 0, 0, 0);

/** The Opus header of an Ogg stream as MP4 stores it: big-endian and without its name. */
function dOps(head = OPUS_HEAD) {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  return box("dOps", u8(0), u8(view.getUint8(9)), u16(view.getUint16(10, true)), u32(view.getUint32(12, true)), u16(view.getUint16(16, true)), u8(0));
}

/** What the numbers of a picture mean. Encoders write them in the narrow range of video; WebKit names the full range of
 *  the canvas it was given instead, with which every player that believes it shows black as gray. */
const COLOR = {bt709: 1, bt470bg: 5, smpte170m: 6, "iec61966-2-1": 13, rgb: 0};
function colr(space) {
  const codes = [space?.primaries, space?.transfer, space?.matrix].map((name) => COLOR[name]);
  return codes.includes(undefined) ? zeros(0) : box("colr", text("nclx"), ...codes.map(u16), u8(0));
}

function videoEntry({codec, width, height, description, colorSpace}) {
  const avc = codec.startsWith("avc"), hevc = codec.startsWith("hvc");
  const [, profile, level, depth] = codec.split(".").map(Number);
  const config = avc ? box("avcC", description) : hevc ? box("hvcC", description)
    : full("vpcC", 1, 0, u8(profile), u8(level), u8(depth << 4 | 2), u8(1), u8(1), u8(1), u16(0));
  return box(avc ? "avc1" : hevc ? "hvc1" : "vp09", zeros(6), u16(1), zeros(16), u16(width), u16(height), u32(0x480000), u32(0x480000), u32(0),
    u16(1), zeros(32), u16(24), u16(0xffff), config, colr(colorSpace));
}

function audioEntry({codec, rate, channels, description}) {
  const opus = codec === "opus";
  return box(opus ? "Opus" : "mp4a", zeros(6), u16(1), zeros(8), u16(channels), u16(16), u32(0), u32(rate * 65536),
    opus ? dOps(description) : esds(description));
}

export class Mp4Writer {
  /** `write` receives the bytes of the file in order. */
  constructor(write) {
    this.write = write;
    this.position = 0;
    this.tracks = {};
    const head = join([box("ftyp", text("isom"), u32(0x200), text("isomiso2mp41")), u32(1), text("mdat"), u64(0)]);
    this.sizeAt = head.length - 8;
    this.put(head);
  }

  put(bytes) { this.write(bytes); this.position += bytes.length; }

  /** `clock` counts units per second; `skip` units at the start of the track are not played. */
  track(name, {clock, skip = 0}) { this.tracks[name] = {clock, skip, sizes: [], times: [], lengths: [], keys: [], chunks: []}; }

  /** One encoded picture or sound packet. `time` and `length` are in the track's units. */
  add(name, bytes, {time, length, key = true}) {
    const track = this.tracks[name];
    if (this.last === track) track.chunks.at(-1).count++;
    else track.chunks.push({at: this.position, count: 1});
    this.last = track;
    track.sizes.push(bytes.length); track.times.push(time); track.lengths.push(length);
    if (key) track.keys.push(track.sizes.length);
    this.put(bytes);
  }

  /** Write the index. Returns the bytes to put back at `at`: the size of the media, known only now. */
  finish({video, audio}) {
    if (this.tracks.video) this.tracks.video.lengths = pictureLengths(this.tracks.video);
    const patch = {at: this.sizeAt, bytes: u64(this.position - this.sizeAt + 8)};
    const entries = {video: video && videoEntry(video), audio: audio && audioEntry(audio)};
    const names = Object.keys(this.tracks).filter((name) => this.tracks[name].sizes.length);
    const seconds = Math.max(...names.map((name) => this.played(this.tracks[name])));
    const parts = names.map((name, i) => this.trackBox(this.tracks[name], i + 1, name === "video", entries[name], video));
    this.put(box("moov", full("mvhd", 0, 0, u32(0), u32(0), u32(CLOCK), u32(Math.round(seconds * CLOCK)), u32(0x10000), u16(0x100),
      zeros(10), MATRIX, zeros(24), u32(names.length + 1)), ...parts));
    return patch;
  }

  played(track) { return (track.lengths.reduce((sum, length) => sum + length, 0) - track.skip) / track.clock; }

  trackBox(track, id, picture, entry, {width, height}) {
    const {clock, skip, sizes, times, lengths, keys, chunks} = track, length = lengths.reduce((sum, value) => sum + value, 0);
    let due = 0;
    // An encoder may send pictures out of order; how far each is from its place is stored apart.
    const shifts = times.map((time, i) => { const shift = time - due; due += lengths[i]; return shift; });
    const reordered = picture && shifts.some(Boolean);
    const large = chunks.at(-1).at > 0xffffffff;
    const perChunk = [];
    chunks.forEach(({count}, i) => { if (!perChunk.length || perChunk.at(-1)[1] !== count) perChunk.push([i + 1, count, 1]); });
    return box("trak",
      full("tkhd", 0, 3, u32(0), u32(0), u32(id), u32(0), u32(Math.round(this.played(track) * CLOCK)), zeros(8), u16(0), u16(0),
        u16(picture ? 0 : 0x100), u16(0), MATRIX, u32(picture ? width * 65536 : 0), u32(picture ? height * 65536 : 0)),
      skip ? box("edts", full("elst", 0, 0, u32(1), u32(Math.round(this.played(track) * CLOCK)), u32(skip), u32(0x10000))) : zeros(0),
      box("mdia",
        full("mdhd", 0, 0, u32(0), u32(0), u32(clock), u32(length), u16(0x55c4), u16(0)),
        full("hdlr", 0, 0, u32(0), text(picture ? "vide" : "soun"), zeros(12), text("ACE Music\0")),
        box("minf",
          picture ? full("vmhd", 0, 1, zeros(8)) : full("smhd", 0, 0, zeros(4)),
          box("dinf", full("dref", 0, 0, u32(1), full("url ", 0, 1))),
          box("stbl",
            full("stsd", 0, 0, u32(1), entry),
            full("stts", 0, 0, table(pairs(runs(lengths)), 4)),
            reordered ? full("ctts", 1, 0, table(pairs(runs(shifts)), 4)) : zeros(0),
            keys.length < sizes.length ? full("stss", 0, 0, table(keys, 4)) : zeros(0),
            full("stsc", 0, 0, table(pairs(perChunk), 4)),
            full("stsz", 0, 0, u32(0), table(sizes, 4)),
            full(large ? "co64" : "stco", 0, 0, table(chunks.map((chunk) => chunk.at), large ? 8 : 4))))));
  }
}
