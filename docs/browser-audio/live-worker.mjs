import { createSynth } from './synth.mjs';

self.onmessage = ({ data: { port, settings, rate } }) => {
  const synth = createSynth(settings, rate);
  port.onmessage = ({ data: block }) => {
    const notes = synth.render(block);
    port.postMessage({ block, notes }, [block.buffer]);
  };
};
