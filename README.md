# Campana

A browser-based bell synthesizer with additive synthesis, Freeverb reverb, stereo delay, and gapless streaming.

![Campana UI](screenshots/main%20ui.png)

[Play Campana on GitHub Pages](https://bassimatte.github.io/campana/)

## Features

- Eight presets and six additive bell textures
- Preset-specific generative patterns, from sparse bronze tolls to agile carillon arpeggios
- Freeverb, stereo feedback delay, and octave-up shimmer
- Key, scale, octave spread, humanize, density, time scatter, and repeatable browser seeds
- Continuous playback and 30-second to four-minute WAV, FLAC, and MP3 exports in 48 kHz stereo
- Dark and light themes

## Run the web app locally

```sh
python -m http.server 3000 --directory docs
```

Open [Campana on localhost](http://localhost:3000/). Use HTTPS or localhost for the AudioWorklet. The browser loads static assets from `docs/`. A Web Worker renders continuous audio, an AudioWorklet plays it, and a separate worker renders and encodes downloads in blocks. FLAC and MP3 load their WebAssembly encoders on demand.

The web player and exports share a seeded renderer. Seeds reproduce browser takes with the same settings. The Python engine uses a different random generator, so an existing Python seed yields a different take in the browser.

## Python CLI and legacy API

```sh
pip install -r requirements.txt
python main.py --list
python main.py --gui
```

The Python launcher serves the same static app at [127.0.0.1:8081](http://127.0.0.1:8081/). Python rendering remains available through the CLI and the legacy FastAPI endpoints.

## Publish and maintain

GitHub Pages serves the `docs/` folder. Once the browser version is live, the web app can run with the Railway service stopped. Check for direct users of the legacy API before retiring that service. The repository's Dockerfile and Railway configuration still support those clients if needed.

When editing the Python preset defaults, grammars, scales, keys, or bell partials, regenerate `docs/browser-audio/catalog.mjs` with `python sync_browser_catalog.py`. Run `python -m unittest discover` and `node --test test_browser_audio.mjs` to check the port.

The bundled FLAC and MP3 encoders are the same versions used by Mantice. See the [codec notices](docs/browser-audio/codecs/NOTICES.txt) for source and license information.

## Analytics

The canonical GitHub Pages app supports privacy-safe Umami product analytics.
See [ANALYTICS.md](ANALYTICS.md) for the event schema, privacy controls, and
Sentry error reporting setup.

## Proposed software license (under review)

A [draft Bassimat Software License](LICENSE) is proposed for Matteo Bassi's original software code. It would allow free personal and professional use, sharing and modification under the stated conditions, and commercial use of original creative output; commercial redistribution or incorporation of the software into a commercial software product or service would require written permission. This draft is not effective until adopted by the copyright holder. Existing rights and separately licensed components are unaffected.

The bundled audio codecs retain their upstream terms; see [codec notices](docs/browser-audio/codecs/NOTICES.txt).
