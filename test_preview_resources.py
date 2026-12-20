import asyncio
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

from fastapi.responses import Response

from engine import synth, web_server


ROOT = Path(__file__).parent


class _JsonRequest:
    def __init__(self, seed):
        self.seed = seed

    async def json(self):
        return {
            "preset": "festa",
            "bpm": 104,
            "seed_base": self.seed,
            "chunk_beats": 6,
        }


class _InvalidBpmRequest:
    async def json(self):
        return {"preset": "festa", "bpm": None, "chunk_beats": 6}


class PreviewResourceTests(unittest.TestCase):
    def test_invalid_preview_parameters_return_422(self):
        response = asyncio.run(web_server.preview_audio(_InvalidBpmRequest()))
        self.assertEqual(response.status_code, 422)
        self.assertIn(b"invalid preview parameters", response.body)

    def test_preview_audio_workspaces_use_float32(self):
        tone = synth.bell_tone(
            220.0,
            0.1,
            texture="handbell",
            strike_level=0.42,
            variation_seed=1,
        )
        self.assertEqual(tone.dtype.name, "float32")

        audio = synth.render_chunk(
            [(0.0, "C4", 0.1, 0.8)],
            beat_offset=0,
            chunk_beats=0.1,
            total_beats=16,
            bpm=120,
            texture="handbell",
            delay_wet=0.06,
        )
        self.assertEqual(audio.dtype.name, "float32")
        self.assertTrue(synth.stereo_to_wav_bytes(audio).startswith(b"RIFF"))

    def test_preview_synthesis_is_serialized(self):
        active = 0
        max_active = 0
        state_lock = threading.Lock()

        def observed_render(_params, _body, _beats):
            nonlocal active, max_active
            with state_lock:
                active += 1
                max_active = max(max_active, active)
            try:
                time.sleep(0.03)
                return Response(content=b"RIFF-test", media_type="audio/wav")
            finally:
                with state_lock:
                    active -= 1

        async def run_two_previews():
            return await asyncio.gather(
                web_server.preview_audio(_JsonRequest(1)),
                web_server.preview_audio(_JsonRequest(2)),
            )

        with mock.patch.object(
            web_server, "_preview_slots", threading.BoundedSemaphore(1)
        ), mock.patch.object(
            web_server, "_do_preview_with_cleanup", side_effect=observed_render
        ):
            responses = asyncio.run(run_two_previews())

        self.assertEqual(max_active, 1)
        self.assertEqual([response.status_code for response in responses], [200, 200])

    def test_allocator_cleanup_runs_when_preview_fails(self):
        with mock.patch.object(
            web_server, "_do_preview", side_effect=RuntimeError("render failed")
        ), mock.patch.object(web_server, "_trim_allocator_memory") as trim:
            with self.assertRaisesRegex(RuntimeError, "render failed"):
                web_server._do_preview_with_cleanup({}, {}, 6)

        trim.assert_called_once_with()

    def test_local_gui_serves_the_static_browser_app(self):
        page = ROOT / "docs" / "index.html"
        self.assertEqual(Path(web_server.index().path), page)
        self.assertEqual(Path(web_server.favicon().path), page.with_name("favicon.png"))
        assets = next(route for route in web_server.app.routes if route.path == "/browser-audio")
        for filename in ("live-worker.mjs", "live-processor.mjs", "export-worker.mjs", "codecs/mp3.wasm"):
            _, stat = assets.app.lookup_path(filename)
            self.assertIsNotNone(stat, filename)

        source = page.read_text(encoding="utf-8")
        self.assertNotIn("up.railway.app", source)
        self.assertNotIn("/api/preview", source)
        self.assertNotIn("/api/render", source)


if __name__ == "__main__":
    unittest.main()
