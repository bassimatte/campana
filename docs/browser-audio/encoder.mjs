// The FLAC and MP3 implementations use Mantice's lazy-loaded WASM codecs.
function wavHeader(frames, rate) {
  const header = new DataView(new ArrayBuffer(44));
  for (const [offset, text] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']]) {
    for (let i = 0; i < text.length; i++) header.setUint8(offset + i, text.charCodeAt(i));
  }
  header.setUint32(4, 36 + frames * 4, true);
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 2, true);
  header.setUint32(24, rate, true);
  header.setUint32(28, rate * 4, true);
  header.setUint16(32, 4, true);
  header.setUint16(34, 16, true);
  header.setUint32(40, frames * 4, true);
  return header;
}

export async function createEncoder(format, frames, rate) {
  const type = { wav: 'audio/wav', flac: 'audio/flac', mp3: 'audio/mpeg' }[format];
  if (!type) throw Error('Unknown export format');

  const parts = [];
  let write;
  let finish = () => {};
  if (format === 'wav') {
    parts.push(wavHeader(frames, rate));
    write = pcm => {
      const bytes = new DataView(new ArrayBuffer(pcm.length * 2));
      for (let i = 0; i < pcm.length; i++) bytes.setInt16(i * 2, pcm[i], true);
      parts.push(new Blob([bytes]));
    };
  } else if (format === 'flac') {
    self.FLAC_SCRIPT_LOCATION = new URL('./codecs/', import.meta.url).href;
    await import('./codecs/libflac.min.wasm.js');
    const flac = self.Flac;
    if (!flac.isReady()) await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('FLAC failed to initialize')), 15000);
      flac.onready = () => { clearTimeout(timer); resolve(); };
    });
    const id = flac.create_libflac_encoder(rate, 2, 16, 5, frames, true);
    if (!id || flac.init_encoder_stream(id, data => parts.push(new Blob([data]))) !== 0) {
      throw Error('Cannot initialize FLAC encoder');
    }
    write = pcm => {
      if (!flac.FLAC__stream_encoder_process_interleaved(id, pcm, pcm.length / 2)) {
        throw Error('FLAC block failed');
      }
    };
    finish = () => {
      if (!flac.FLAC__stream_encoder_finish(id)) throw Error('FLAC encoding failed');
      flac.FLAC__stream_encoder_delete(id);
    };
  } else {
    await import('./codecs/WasmMediaEncoder.min.js');
    const url = new URL('./codecs/mp3.wasm', import.meta.url);
    const codec = await self.WasmMediaEncoder.createEncoder(type, url.href);
    codec.configure({ sampleRate: rate, channels: 2, bitrate: 320, outputSampleRate: rate });
    write = pcm => {
      const left = new Float32Array(pcm.length / 2);
      const right = new Float32Array(pcm.length / 2);
      for (let i = 0; i < left.length; i++) {
        left[i] = pcm[2 * i] / 32768;
        right[i] = pcm[2 * i + 1] / 32768;
      }
      parts.push(new Blob([codec.encode([left, right])]));
    };
    finish = () => parts.push(new Blob([codec.finalize()]));
  }

  return {
    write,
    finish() {
      finish();
      const file = new Blob(parts, { type });
      if (!file.size) throw Error('Empty audio file');
      return file;
    },
  };
}
