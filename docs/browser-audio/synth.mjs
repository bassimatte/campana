import { textures } from './catalog.mjs';
import { createEffects } from './effects.mjs';
import { clamp, EPOCH_BEATS, epochNotes, randomSource } from './sequence.mjs';

export const BLOCK_FRAMES = 4096;
export const EXPORT_RATE = 48000;
const TAU = 2 * Math.PI;

function oscillators(frequency, rate, settings, velocity, random, octaveUp = false) {
  const partials = textures[settings.texture] ?? textures.tubular;
  const result = [];
  let amplitudeSum = 0;
  for (const [i, [ratio, amplitude, decay]] of partials.entries()) {
    const brightness = 1 + (velocity - 0.5) * 1.4 * i / (partials.length - 1);
    const amp = amplitude * brightness;
    const detune = 1 + (random() * 2 - 1) * 0.0015 * settings.beating;
    const pitch = frequency * ratio * detune * (octaveUp ? 2 : 1);
    const envelope = Math.exp(-(octaveUp ? 2 : 1) / (rate * decay * settings.decay_mult));
    const spread = settings.beating * (0.00012 + i * 0.00008);
    if (pitch * (1 + spread) >= rate * 0.48) continue;
    amplitudeSum += amp;
    for (const factor of spread ? [1 - spread, 1 + spread] : [1]) {
      const phase = TAU * pitch * factor / rate;
      result.push({
        re: spread ? amp / 2 : amp, im: 0,
        cos: envelope * Math.cos(phase), sin: envelope * Math.sin(phase),
      });
    }
  }
  // Estimate the oscillator peak across the strike's first 50 ms.
  // Scale once per strike so a tail keeps the same level across blocks.
  const length = Math.ceil(rate * 0.05);
  const peakBuffer = new Float32Array(length);
  for (const { re: amp, cos, sin } of result) {
    let re = amp, im = 0;
    for (let i = 0; i < length; i++) {
      peakBuffer[i] += im;
      const next = re * cos - im * sin;
      im = im * cos + re * sin;
      re = next;
    }
  }
  let peak = 0;
  for (const sample of peakBuffer) peak = Math.max(peak, Math.abs(sample));
  const scale = velocity / Math.max(peak, amplitudeSum * 0.5, 1e-6);
  for (const oscillator of result) oscillator.re *= scale;
  return result;
}

function strikeNoise(frequency, rate, level, random) {
  const noise = new Float32Array(Math.ceil(rate * 0.032));
  const low = 1 - Math.exp(-TAU * Math.max(frequency * 1.5, 300) / rate);
  const high = 1 - Math.exp(-TAU * Math.min(frequency * 6, 14000, rate * 0.45) / rate);
  let bass = 0, treble = 0;
  for (let i = 0; i < noise.length; i++) {
    const white = random() * 2 - 1;
    bass += low * (white - bass);
    treble += high * (white - treble);
    noise[i] = (treble - bass) * Math.exp(-i / (rate * 0.004)) * level;
  }
  return noise;
}

function createVoice(note, rate, settings) {
  const random = randomSource(note.seed);
  const velocity = clamp(note.velocity ** 0.65, 0.05, 1);
  const { frequency, attack, frames, pan } = note;
  const left = oscillators(frequency * 1.0012, rate, settings, velocity, random);
  const right = oscillators(frequency * 0.9988, rate, settings, velocity, random);
  const shimmer = settings.reverb_wet > 0 && settings.shimmer > 0
    ? oscillators(frequency, rate, settings, velocity, random, true) : [];
  const fade = Math.round(rate * 0.1);
  const leftGain = Math.sqrt((1 - pan) / 2);
  const rightGain = Math.sqrt((1 + pan) / 2);
  const noise = strikeNoise(frequency, rate, (settings.strike_level + velocity * 0.12) * 0.25, random);
  let played = 0;

  function addPartials(partials, buffer, gain, start, end) {
    for (const oscillator of partials) {
      let { re, im } = oscillator;
      const { cos, sin } = oscillator;
      for (let i = start; i < end; i++) {
        buffer[i] += gain * im;
        const next = re * cos - im * sin;
        im = im * cos + re * sin;
        re = next;
      }
      oscillator.re = re;
      oscillator.im = im;
    }
  }

  return (start, end, scratch, [outL, outR, wet]) => {
    end = Math.min(end, start + frames - played);
    for (const channel of scratch) channel.fill(0, start, end);
    const [l, r, sh] = scratch;
    addPartials(left, l, leftGain, start, end);
    addPartials(right, r, rightGain, start, end);
    addPartials(shimmer, sh, settings.shimmer * 0.45, start, end);
    for (let i = start; i < end; i++, played++) {
      const envelope = Math.min(1, played / Math.max(1, attack), (frames - played) / fade);
      const strike = noise[played] || 0;
      outL[i] += l[i] * envelope + strike * leftGain;
      outR[i] += r[i] * envelope + strike * rightGain;
      wet[i] += sh[i] * envelope;
    }
    return played < frames;
  };
}

function softLimit(sample) {
  const magnitude = Math.abs(sample);
  if (magnitude <= 0.8) return sample;
  return Math.sign(sample) * (0.8 + 0.2 * (magnitude - 0.8) / (magnitude - 0.6));
}

export function exportFrames(seconds, settings, rate = EXPORT_RATE) {
  return Math.floor((seconds + 4.5 * Math.max(settings.decay_mult, 1)) * rate);
}

// Playback and all download formats pull from the same stateful renderer.
export function createSynth(settings, rate, seconds = Infinity) {
  const musicEnd = Math.round(seconds * rate);
  const total = exportFrames(seconds, settings, rate);
  const epochFrames = EPOCH_BEATS * 60 * rate / settings.bpm;
  const scratch = Array.from({ length: 3 }, () => new Float32Array(BLOCK_FRAMES));
  const mix = Array.from({ length: 3 }, () => new Float32Array(BLOCK_FRAMES));
  const effects = createEffects(rate, settings, BLOCK_FRAMES);
  let active = [];
  let position = 0;
  let nextEpoch = 0;
  let upcoming = [];
  let nextNote = 0;

  function render(block) {
    const frames = block.length / 2;
    const end = position + frames;
    const notes = [];
    for (const channel of mix) channel.fill(0, 0, frames);
    active = active.filter(voice => voice(0, frames, scratch, mix));

    while (true) {
      if (nextNote === upcoming.length) {
        if (Math.round(nextEpoch * epochFrames) >= Math.min(end, musicEnd)) break;
        upcoming = epochNotes(settings, nextEpoch++, rate);
        nextNote = 0;
        continue;
      }
      const note = upcoming[nextNote];
      if (note.frame >= Math.min(end, musicEnd)) break;
      nextNote++;
      const offset = note.frame - position;
      const voice = createVoice(note, rate, settings);
      if (voice(offset, frames, scratch, mix)) active.push(voice);
      notes.push({ offset, frequency: note.frequency, velocity: note.velocity });
    }

    effects(...mix, frames);
    const [left, right] = mix;
    const fade = rate * 0.05;
    for (let i = 0; i < frames; i++) {
      const gain = Math.min(1, (total - position - i - 1) / fade);
      block[2 * i] = softLimit(left[i] * 0.65) * gain;
      block[2 * i + 1] = softLimit(right[i] * 0.65) * gain;
    }
    position = end;
    return notes;
  }

  return { render };
}
