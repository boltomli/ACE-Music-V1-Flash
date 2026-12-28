// Runs beside the sound card: hands on what the microphone hears as whole numbers, with the moment
// of its first sample, so that it can be laid under what was playing.
const PIECE = 2048;
class Recorder extends AudioWorkletProcessor {
  constructor() { super(); this.fresh(); }
  fresh() { this.kept = new Int16Array(PIECE); this.count = 0; }
  process([input]) {
    const channel = input[0];
    if (!channel) return true;
    for (let i = 0; i < channel.length; i++) {
      if (!this.count) this.first = currentFrame + i;
      this.kept[this.count++] = Math.max(-1, Math.min(1, channel[i])) * 32767;
      if (this.count === PIECE) { this.port.postMessage({frame: this.first, data: this.kept}, [this.kept.buffer]); this.fresh(); }
    }
    return true;
  }
}
registerProcessor("recorder", Recorder);
