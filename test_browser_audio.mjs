import assert from 'node:assert/strict';
import test from 'node:test';
import { presets } from './docs/browser-audio/catalog.mjs';
import { epochNotes } from './docs/browser-audio/sequence.mjs';
import { BLOCK_FRAMES, createSynth, EXPORT_RATE, exportFrames } from './docs/browser-audio/synth.mjs';

const rate = EXPORT_RATE;

function settings(id, overrides = {}) {
  const fields = Object.fromEntries(Object.entries(presets[id])
    .filter(([name]) => name.startsWith('default_'))
    .map(([name, value]) => [name.slice('default_'.length), value]));
  return {
    ...fields,
    preset: id,
    seed_base: 0,
    reverb_room: fields.reverb,
    decay_mult: fields.decay,
    strike_level: fields.strike,
    base_octave_shift: fields.base_octave,
    ...overrides,
  };
}

test('every preset produces finite stereo audio and repeatable notes', () => {
  for (const id of Object.keys(presets)) {
    const params = settings(id);
    assert.deepEqual(epochNotes(params, 0, rate), epochNotes(params, 0, rate), id);
    assert.notDeepEqual(epochNotes(params, 0, rate), epochNotes({ ...params, seed_base: 1 }, 0, rate), id);
    const synth = createSynth(params, rate);
    const block = new Float32Array(BLOCK_FRAMES * 2);
    let triggers = 0;
    let peak = 0;
    let stereo = false;
    for (let frame = 0; frame < 5 * rate; frame += BLOCK_FRAMES) {
      triggers += synth.render(block).length;
      assert(block.every(sample => Number.isFinite(sample) && Math.abs(sample) <= 1), id);
      peak = Math.max(peak, ...block.map(Math.abs));
      for (let i = 0; i < block.length; i += 2) stereo ||= block[i] !== block[i + 1];
    }
    assert(triggers > 0 && peak > 0.05 && stereo, id);
  }
});

test('Cattedrale tolls and Festa carillon retain distinct rhythms', () => {
  const tolls = epochNotes(settings('cattedrale'), 0, rate);
  const carillon = epochNotes(settings('festa'), 0, rate);
  assert(tolls.length >= 3 && tolls.length <= 6);
  assert.equal(carillon.length, 40);
  const frequencyMedian = notes => notes.map(note => note.frequency)
    .sort((a, b) => a - b)[Math.floor(notes.length / 2)];
  assert(frequencyMedian(tolls) < frequencyMedian(carillon));
});

test('playback and exports match up to the cutoff across block and epoch boundaries', () => {
  const params = settings('cristallo', { bpm: 104, time_scatter: 1, beating: 1 });
  const seconds = 10;
  const live = createSynth(params, rate);
  const offline = createSynth(params, rate, seconds);
  const liveBlock = new Float32Array(BLOCK_FRAMES * 2);
  const offlineBlock = new Float32Array(liveBlock.length / 2);
  const joined = new Float32Array(liveBlock.length);
  for (let frame = 0; frame + BLOCK_FRAMES < seconds * rate; frame += BLOCK_FRAMES) {
    const liveNotes = live.render(liveBlock);
    const offlineNotes = offline.render(offlineBlock);
    joined.set(offlineBlock);
    offlineNotes.push(...offline.render(offlineBlock).map(note => ({
      ...note, offset: note.offset + BLOCK_FRAMES / 2,
    })));
    joined.set(offlineBlock, offlineBlock.length);
    assert.deepEqual(joined, liveBlock);
    assert.deepEqual(offlineNotes, liveNotes);
  }
});

test('finite renders add a tail and schedule no new notes after the requested duration', () => {
  const params = settings('festa');
  const seconds = 1.5;
  const synth = createSynth(params, rate, seconds);
  const total = exportFrames(seconds, params);
  const buffer = new Float32Array(BLOCK_FRAMES * 2);
  let tailAudio = false;
  let framesRendered = 0;
  while (framesRendered < total) {
    const frames = Math.min(BLOCK_FRAMES, total - framesRendered);
    const chunk = buffer.subarray(0, frames * 2);
    for (const note of synth.render(chunk)) {
      assert(framesRendered + note.offset < seconds * rate);
    }
    if (framesRendered >= seconds * rate) tailAudio ||= chunk.some(sample => Math.abs(sample) > 0.001);
    framesRendered += frames;
  }
  assert.equal(total, rate * 6);
  assert(tailAudio);
  assert(Math.abs(buffer[((total - 1) % BLOCK_FRAMES) * 2]) === 0);
});
