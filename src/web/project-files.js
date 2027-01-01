// The files a project takes in, by their endings.
import {LINES} from "/project-lines.js";

export const ENDINGS = {jpeg: "jpg", m4v: "mp4", oga: "ogg"};
export const KIND = {png: "image", jpg: "image", webp: "image", gif: "image", avif: "image", mp4: "video", webm: "video", mov: "video", mkv: "video", wav: "audio", mp3: "audio", m4a: "audio", aac: "audio", ogg: "audio", opus: "audio", flac: "audio"};
export const ACCEPTED = [...Object.keys(KIND), ...LINES].map((ending) => `.${ending}`).join();
