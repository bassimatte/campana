import { keys, presets, scales } from './catalog.mjs';

export const EPOCH_BEATS = 16;
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// The same small seeded generator Glorb uses for its browser takes.
export function randomSource(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let x = Math.imul(state ^ (state >>> 15), 1 | state);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function tolls(degrees, params, between, random) {
  const events = [];
  const { toll_pattern, melody_octaves, velocity_base, response_probability } = params;
  const positions = [0, 4, 2];
  const [low, high = low] = melody_octaves;
  toll_pattern.forEach((nominalBeat, i) => {
    const beat = Math.max(0, nominalBeat + between(-0.16, 0.16));
    const degree = positions[i % positions.length];
    const midi = 12 * ((i === 1 ? high : low) + 1) + degrees[degree % degrees.length];
    const duration = between(4.5, 7.5);
    const velocity = clamp(velocity_base + (i === 0 ? 0.08 : 0) + between(-0.05, 0.05), 0.45, 1);
    events.push({ beat, midi, duration, velocity });
    if (random() < response_probability) {
      const response = beat + between(1.35, 2.15);
      if (response < EPOCH_BEATS) {
        events.push({
          beat: response,
          midi: 12 * (high + 1) + degrees[(degree + 2) % degrees.length],
          duration: 2.5,
          velocity: clamp(velocity * 0.58, 0.25, 0.65),
        });
      }
    }
  });
  return events;
}

function carillon(degrees, params, between, random) {
  const events = [];
  const progression = [0, 3, 4, 0];
  const { melody_octaves, bass_octaves, velocity_base, bass_velocity_base, variation_probability } = params;
  function scaleMidi(position, octave) {
    return clamp(12 * (octave + 1 + Math.floor(position / degrees.length)) +
      degrees[position % degrees.length], 12, 107);
  }
  for (const [bar, root] of progression.entries()) {
    const chord = [root, root + 2, root + 4, root + degrees.length];
    let pattern = [0, 1, 2, 3, 2, 1, 2, 3];
    if (random() < variation_probability) {
      pattern = random() < 0.5
        ? [...pattern.slice(0, 4), ...pattern.slice(4).reverse()]
        : [...pattern.slice(2), ...pattern.slice(0, 2)];
    }
    const octave = melody_octaves[Math.min(bar % 2, melody_octaves.length - 1)];
    pattern.forEach((position, step) => {
      events.push({
        beat: bar * 4 + step * 0.5,
        midi: scaleMidi(chord[position], octave),
        duration: 0.42,
        velocity: clamp(velocity_base + ([0, 6].includes(step) ? 0.14 : 0) + between(-0.04, 0.04), 0.35, 1),
      });
    });
    if (params.bass_enabled) {
      const bassOctave = bass_octaves[bar % bass_octaves.length];
      for (const [offset, degree] of [[0, 0], [2, 4]]) {
        events.push({
          beat: bar * 4 + offset,
          midi: scaleMidi(root + degree, bassOctave),
          duration: 1.4,
          velocity: clamp(bass_velocity_base + between(-0.03, 0.03), 0.25, 0.75),
        });
      }
    }
  }
  return events;
}

function walk(degrees, params, between, random) {
  const events = [];
  const {
    melody_octaves, bass_octaves, note_spacing_range, bass_spacing_range,
    velocity_base, bass_velocity_base, walk_bias, bass_enabled,
  } = params;
  const melodyWeights = walk_bias > 0 ? [1, 2, 3, 4, 3, 2] :
    walk_bias < 0 ? [2, 3, 4, 3, 2, 1] : [2, 3, 4, 4, 3, 2];
  function addVoice(octaves, spacing, baseVelocity, steps, weights, durations, bass) {
    const pool = octaves.flatMap(octave => degrees.map(degree => 12 * (octave + 1) + degree));
    const n = pool.length;
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    let pos = Math.floor(random() * n);
    for (let beat = between(0, bass ? spacing[0] : spacing[0] * 0.5);
      beat < EPOCH_BEATS; beat += between(...spacing)) {
      if (random() < (bass ? 0.08 : 0.12)) {
        pos = Math.floor(random() * n);
      } else {
        let target = random() * totalWeight;
        const step = weights.findIndex(weight => (target -= weight) < 0);
        pos += steps[step];
        if (pos < 0) pos = -pos;
        if (pos >= n) pos = 2 * n - pos - 2;
        pos = clamp(pos, 0, n - 1);
      }
      const jitter = bass ? 0.05 : 0.08;
      const velocity = baseVelocity + (bass ? 0.2 : 0.3) * pos / (n - 1) + between(-jitter, jitter);
      events.push({
        beat,
        midi: pool[pos],
        duration: durations[Math.floor(random() * durations.length)],
        velocity: clamp(velocity, bass ? 0.10 : 0.15, bass ? 0.80 : 1),
      });
    }
  }
  addVoice(melody_octaves, note_spacing_range, velocity_base,
    [-3, -2, -1, 1, 2, 3], melodyWeights, [0.5, 0.5, 1, 1, 2], false);
  if (bass_enabled) {
    addVoice(bass_octaves, bass_spacing_range, bass_velocity_base,
      [-2, -1, 1, 2], [1, 2, 2, 1], [1, 2, 2, 4], true);
  }
  return events;
}

export function epochNotes(settings, epoch, sampleRate) {
  const id = settings.preset === 'giardino' ? 'festa' : settings.preset;
  const { gen_params: params } = presets[id] ?? presets.sera;
  const degrees = scales[settings.scale_mode] ?? scales.minor;
  const random = randomSource(settings.seed_base + epoch * 997);
  const between = (lo, hi) => lo + (hi - lo) * random();
  const grammar = { tolling: tolls, carillon, walk }[params.style ?? 'walk'];
  const events = grammar(degrees, params, between, random);
  const beatFrames = 60 * sampleRate / settings.bpm;
  const start = Math.round(epoch * EPOCH_BEATS * beatFrames);
  const end = Math.round((epoch + 1) * EPOCH_BEATS * beatFrames);
  const shift = (keys[settings.key] ?? 0) + settings.base_octave_shift * 12;
  const maxOctave = Math.ceil(settings.octave_spread);
  const notes = [];

  for (const { beat, midi, duration, velocity } of events) {
    if (random() >= settings.density) continue;
    let pitch = midi + shift;
    if (random() < Math.min(0.9, settings.octave_spread / 3)) {
      const octave = Math.floor(between(1, maxOctave + 1));
      pitch += (random() < 0.5 ? -12 : 12) * octave;
      while (pitch < 36) pitch += 12;
      while (pitch >= 96) pitch -= 12;
    }
    // Scatter inside the musical epoch so moving a note never depends on
    // how the same stream is divided into playback or export blocks.
    const scattered = beat * (1 - settings.time_scatter) + between(0, EPOCH_BEATS) * settings.time_scatter;
    const jitter = between(-0.025, 0.025) * settings.humanize * sampleRate;
    const frequency = 440 * 2 ** ((pitch - 69) / 12);
    notes.push({
      frame: clamp(Math.round(start + scattered * beatFrames + jitter), start, end - 1),
      frequency,
      velocity: clamp(velocity * between(1 - 0.25 * settings.humanize, 1 + 0.1 * settings.humanize), 0.05, 1),
      frames: Math.round(duration * beatFrames + 3 * settings.decay_mult * sampleRate),
      attack: Math.round(settings.attack_ms * sampleRate / 1000 *
        (settings.humanize > 0 ? between(0.5, 1.5) : 1)),
      pan: clamp((frequency - 400) / 1200 * 0.4, -0.5, 0.5) + between(-0.05, 0.05),
      seed: Math.floor(random() * 2 ** 32),
    });
  }
  return notes.sort((a, b) => a.frame - b.frame);
}
