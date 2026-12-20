import { createEncoder } from './encoder.mjs';
import { BLOCK_FRAMES, createSynth, exportFrames, EXPORT_RATE } from './synth.mjs';

self.onmessage = async ({ data: { settings, minutes, format } }) => {
  try {
    const rate = EXPORT_RATE;
    const seconds = minutes * 60;
    const total = exportFrames(seconds, settings, rate);
    const encoder = await createEncoder(format, total, rate);
    const synth = createSynth(settings, rate, seconds);
    const block = new Float32Array(BLOCK_FRAMES * 2);
    const pcm = new Int32Array(block.length);
    let lastProgress = 0;
    for (let offset = 0; offset < total; offset += BLOCK_FRAMES) {
      const frames = Math.min(BLOCK_FRAMES, total - offset);
      const samples = block.subarray(0, frames * 2);
      synth.render(samples);
      for (let i = 0; i < samples.length; i++) pcm[i] = Math.round(samples[i] * 32767);
      encoder.write(pcm.subarray(0, samples.length));
      const progress = Math.floor((offset + frames) * 100 / total);
      if (progress - lastProgress >= 5) {
        self.postMessage({ progress });
        lastProgress = progress;
      }
    }
    self.postMessage({ file: encoder.finish() });
  } catch (error) {
    self.postMessage({
      error: error?.message || 'The export failed.',
      name: error?.name,
      stack: error?.stack,
    });
  }
};
