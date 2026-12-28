/** Gives the page the sound of the microphone while it arrives, a fiftieth of a second at a time. */
class Microphone extends AudioWorkletProcessor {
  piece = new Float32Array(Math.round(sampleRate / 50));
  filled = 0;

  process([[sound] = []]) {
    let rest = sound ?? [];
    while (rest.length > 0) {
      const part = rest.subarray(0, this.piece.length - this.filled);
      this.piece.set(part, this.filled);
      this.filled += part.length;
      rest = rest.subarray(part.length);
      if (this.filled === this.piece.length) {
        this.port.postMessage(this.piece);
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor('microphone', Microphone);
