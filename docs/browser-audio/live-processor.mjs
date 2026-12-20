// Port ownership keeps the audio buffer pool off the UI thread.
import { BLOCK_FRAMES } from './synth.mjs';

const BUFFER_COUNT = 5;

class CampanaLive extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.offset = 0;
    this.fade = 0;
    this.lastLeft = 0;
    this.lastRight = 0;
    this.ready = false;
    this.started = false;
    this.stopped = false;
    this.port.onmessage = ({ data }) => {
      if (data === 'stop') {
        this.stopped = true;
        this.stream?.close();
      } else {
        this.stream = data;
        this.stream.onmessage = ({ data: packet }) => {
          this.queue.push(packet);
          if (this.queue.length >= BUFFER_COUNT - 1) this.ready = true;
        };
        for (let i = 0; i < BUFFER_COUNT; i++) {
          const block = new Float32Array(BLOCK_FRAMES * 2);
          this.stream.postMessage(block, [block.buffer]);
        }
      }
    };
  }

  process(_inputs, outputs) {
    if (this.stopped) return false;
    if (!this.ready) return true;
    const [left, right] = outputs[0];
    const fadeStep = 1 / (sampleRate * 0.004);

    for (let i = 0; i < left.length; i++) {
      const packet = this.queue[0];
      if (!packet) {
        this.fade = Math.max(0, this.fade - fadeStep);
        left[i] = this.lastLeft * this.fade;
        right[i] = this.lastRight * this.fade;
        continue;
      }
      const { block, notes } = packet;
      if (this.offset === 0 && (!this.started || notes.length)) {
        this.port.postMessage({ time: currentTime + i / sampleRate, notes });
      }
      this.started = true;
      this.fade = Math.min(1, this.fade + fadeStep);
      this.lastLeft = block[this.offset++];
      this.lastRight = block[this.offset++];
      left[i] = this.lastLeft * this.fade;
      right[i] = this.lastRight * this.fade;

      if (this.offset === block.length) {
        this.queue.shift();
        this.offset = 0;
        this.stream.postMessage(block, [block.buffer]);
      }
    }
    return true;
  }
}

registerProcessor('campana-live', CampanaLive);
