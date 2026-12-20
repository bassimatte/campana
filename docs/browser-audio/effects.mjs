const COMBS_MS = [25.31, 26.94, 28.96, 30.75, 32.25, 33.84, 35.28, 36.68];
const ALLPASS_MS = [12.61, 10, 7.73, 5.10];
const delayFrames = (ms, rate) => Math.max(1, Math.floor(ms * rate / 1000));

function filter(ms, rate, feedback, allpass = false) {
  const ring = new Float32Array(delayFrames(ms, rate));
  let pos = 0;
  return (input, output, frames) => {
    if (allpass) {
      for (let i = 0; i < frames; i++) {
        const sample = input[i];
        const value = ring[pos] - feedback * sample;
        ring[pos] = sample + feedback * value;
        output[i] = value;
        if (++pos === ring.length) pos = 0;
      }
    } else {
      for (let i = 0; i < frames; i++) {
        const value = input[i] + feedback * ring[pos];
        ring[pos] = value;
        output[i] += value;
        if (++pos === ring.length) pos = 0;
      }
    }
  };
}

function reverbChannel(rate, settings, spread) {
  const feedback = 0.70 + settings.reverb_room * 0.28;
  const combs = COMBS_MS.map(ms => filter(ms + spread, rate, feedback));
  const allpasses = ALLPASS_MS.map(ms => filter(ms + spread / 4, rate, 0.5, true));
  const damping = settings.reverb_damping;
  let lowpass = 0;
  return (mono, wet, frames) => {
    wet.fill(0, 0, frames);
    for (const comb of combs) comb(mono, wet, frames);
    for (let i = 0; i < frames; i++) {
      lowpass = (1 - damping) * wet[i] / combs.length + damping * lowpass;
      wet[i] = lowpass;
    }
    for (const allpass of allpasses) allpass(wet, wet, frames);
  };
}

function echo(rate, settings) {
  const taps = [];
  const time = settings.delay_time;
  const delays = [delayFrames(time, rate), delayFrames(time * 0.97, rate)];
  let offset = 0;
  let level = settings.delay_feedback * settings.delay_wet;
  for (let tap = 0; tap < 16 && level >= 0.0005; tap++) {
    offset += delays[tap % 2];
    taps.push([offset, level]);
    level *= settings.delay_feedback;
  }
  if (!taps.length) return () => {};

  const ring = new Float32Array((offset + 1) * 2);
  let pos = 0;
  return (left, right, frames) => {
    for (let i = 0; i < frames; i++) {
      ring[pos] = left[i];
      ring[pos + 1] = right[i];
      for (const [delay, gain] of taps) {
        let read = pos - delay * 2;
        if (read < 0) read += ring.length;
        left[i] += ring[read] * gain;
        right[i] += ring[read + 1] * gain;
      }
      pos += 2;
      if (pos === ring.length) pos = 0;
    }
  };
}

export function createEffects(rate, settings, blockFrames) {
  const wet = settings.reverb_wet;
  const dry = 1 - wet;
  const main = (0.5 + settings.reverb_width / 2) * wet;
  const cross = wet - main;
  const reverbL = reverbChannel(rate, settings, 0);
  const reverbR = reverbChannel(rate, settings, 0.52);
  const delay = echo(rate, settings);
  const mono = new Float32Array(blockFrames);
  const wetL = new Float32Array(blockFrames);
  const wetR = new Float32Array(blockFrames);

  return (left, right, shimmer, frames) => {
    if (wet > 0) {
      for (let i = 0; i < frames; i++) mono[i] = (left[i] + right[i]) * 0.5 + shimmer[i];
      reverbL(mono, wetL, frames);
      reverbR(mono, wetR, frames);
      for (let i = 0; i < frames; i++) {
        left[i] = left[i] * dry + wetL[i] * main + wetR[i] * cross;
        right[i] = right[i] * dry + wetR[i] * main + wetL[i] * cross;
      }
    }
    delay(left, right, frames);
  };
}
