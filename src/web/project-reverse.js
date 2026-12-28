// A video played backwards. Its pictures are stored so that they can only be read forward, so the
// part of it that a clip shows is written once more, from its end to its beginning, as a new file.
import {RATE} from "/project-edit.js";
import {exportFilm} from "/visuals-export.js";

const PART = 0.5;            // seconds of pictures held at a time

/** Write the part of `clip`'s video that it shows, backwards. `send(at, bytes)` takes the file as it grows. Gives its length in bytes. */
export async function writeReversed({clip, files, sounds, fps, send, progress, signal}) {
  const {source, from = 0, length, speed = 1} = clip, facts = await files.video(source.url), sink = facts.sink?.();
  if (!sink) throw new Error("WebCodecs");
  const count = Math.min(Math.round(length * speed), source.length - from), begin = from / RATE, seconds = count / RATE, even = (value) => Math.max(2, Math.round(value / 2) * 2);
  const canvas = new OffscreenCanvas(even(facts.width), even(facts.height)), page = canvas.getContext("2d", {alpha: false});
  let held = {from: Infinity, frames: []};
  const drop = () => held.frames.forEach(({picture}) => picture.close());
  const load = async (at) => {
    drop();
    const start = Math.max(begin, at - PART + 1 / fps), frames = [];
    for await (const sample of sink.samples(start, at + 1e-4)) {
      const sheet = new OffscreenCanvas(canvas.width, canvas.height);
      sample.draw(sheet.getContext("2d"), 0, 0, canvas.width, canvas.height);
      // A picture that no other one of the film falls between is all that is needed of its moment.
      if (frames.length && Math.floor(sample.timestamp * fps + 0.01) === Math.floor(frames.at(-1).time * fps + 0.01)) frames.pop().picture.close();
      frames.push({time: sample.timestamp, picture: sheet.transferToImageBitmap()});
      sample.close();
    }
    held = {from: start, frames};
  };
  const prepare = async (time) => {
    const at = Math.max(begin, begin + seconds - 1e-3 - time);
    if (at < held.from - 1e-6 || !held.frames.length) await load(at);
    const found = held.frames.findLast((one) => one.time <= at + 1e-4) || held.frames[0];
    if (found) page.drawImage(found.picture, 0, 0);
  };
  const channels = facts.sound ? await sounds.read({...source, kind: "audio"}, from, count) : [new Float32Array(count), new Float32Array(count)];
  for (const data of channels) data.reverse();
  try { return (await exportFilm({film: {canvas, width: canvas.width, height: canvas.height, prepare, draw() {}, close() {}}, channels, fps, signal, send, progress})).bytes; } finally { drop(); }
}
