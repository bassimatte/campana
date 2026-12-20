"""Verify Campana's Sentry envelopes in Chromium without sending them to Sentry.

Run with Playwright for Python installed and pass the pinned SDK file as argv[1].
"""
import json
import mimetypes
import os
import sys
from pathlib import Path
from urllib.parse import urlparse


DOCS = Path(__file__).parent / "docs"
ORIGIN = "https://bassimatte.github.io"
INGEST = "o1.ingest.sentry.io"
SDK = "browser.sentry-cdn.com"
SHA = "abcdef1234" * 4
PRIVATE = "campana-private-value"


def verify(browser, sdk_path):
    for mode in ("enabled", "no-dsn", "bad-dsn", "dnt", "gpc", "other-host"):
        context = browser.new_context()
        base = "https://example.test" if mode == "other-host" else ORIGIN
        captured, sdk_loads, config_reads = [], [], []
        feedback_attempts = 0

        def serve(route):
            nonlocal feedback_attempts
            request = route.request
            url = urlparse(request.url)
            if url.hostname == SDK:
                sdk_loads.append(url.path)
                return route.fulfill(
                    path=sdk_path, content_type="application/javascript",
                    headers={"Access-Control-Allow-Origin": "*"},
                )
            if url.hostname == INGEST:
                if request.method == "POST":
                    envelope = request.post_data
                    headers = request.all_headers()
                    assert "referer" not in headers and "cookie" not in headers
                    event = json.loads(envelope.splitlines()[2])
                    captured.append((envelope, event))
                    if event.get("type") == "feedback":
                        feedback_attempts += 1
                        if feedback_attempts == 1:
                            return route.fulfill(status=503, headers={"Access-Control-Allow-Origin": "*"})
                return route.fulfill(json={}, headers={"Access-Control-Allow-Origin": "*"})
            if request.url.startswith(base + "/campana/"):
                path = url.path.removeprefix("/campana/")
                if path == "error-tracking-config.json":
                    config_reads.append(path)
                    dsn = f"https://{'a' * 32}@{INGEST}/123"
                    if mode == "no-dsn":
                        dsn = ""
                    if mode == "bad-dsn":
                        dsn = dsn.replace(INGEST, "example.org")
                    return route.fulfill(json={"sha": SHA, "dsn": dsn})
                if path == "browser-audio/tracking-test.mjs":
                    return route.fulfill(content_type="text/javascript", body=f"""
                      setTimeout(() => {{ throw new TypeError('{PRIVATE}'); }}, 0);
                      Promise.reject(new Error('{PRIVATE}'));
                      Promise.reject(new DOMException('{PRIVATE}', 'AbortError'));
                      AudioContext.prototype.resume = () => Promise.reject(new Error('{PRIVATE}'));
                    """)
                if path == "browser-audio/export-worker.mjs":
                    return route.fulfill(content_type="text/javascript", body=f"""
                      self.onmessage = () => {{
                        const error = new RangeError('{PRIVATE}');
                        self.postMessage({{error: error.message, name: error.name, stack: error.stack}});
                      }};
                    """)
                file = DOCS / (path or "index.html")
                if file.is_file():
                    return route.fulfill(path=file, content_type=mimetypes.guess_type(file)[0])
            return route.abort()

        if mode == "dnt":
            context.add_init_script("Object.defineProperty(navigator, 'doNotTrack', {value:'1'})")
        if mode == "gpc":
            context.add_init_script("Object.defineProperty(navigator, 'globalPrivacyControl', {value:true})")
        context.route("**/*", serve)
        page = context.new_page()
        page.goto(f"{base}/campana/?seed={PRIVATE}#{PRIVATE}", wait_until="networkidle")
        if mode == "enabled":
            page.wait_for_function("window.Sentry?.getClient()")
        page.add_script_tag(url=f"{base}/campana/browser-audio/tracking-test.mjs?seed={PRIVATE}", type="module")
        page.locator("#playBtn").click()
        page.wait_for_function("document.querySelector('#tStatus').textContent.startsWith('Audio error')")
        page.locator("#exportBtn").click()
        page.locator("#startExportBtn").click()
        page.wait_for_function("document.querySelector('#exportStatus').textContent.startsWith('Export error')")

        if mode == "enabled":
            page.evaluate("Sentry.flush(3000)")
            assert len(sdk_loads) == 1
            assert len(captured) == 4, [event for _, event in captured]
            assert {event["tags"]["workflow"] for _, event in captured} == {
                "uncaught", "rejection", "playback", "export",
            }
            for envelope, event in captured:
                assert PRIVATE not in envelope and "breadcrumbs" not in envelope
                assert event["environment"] == "production" and event["release"] == f"campana@{SHA}"
                assert "request" not in event and "user" not in event
                frames = event["exception"]["values"][0]["stacktrace"]["frames"]
                assert all(frame["filename"].startswith("/campana/") and "?" not in frame["filename"]
                           for frame in frames)
                assert any(frame["lineno"] and frame["filename"].endswith(
                    ("tracking-test.mjs", "export-worker.mjs")
                ) for frame in frames)

            page.locator("#settingsBtn").click()
            page.locator("#problemBtn").click()
            form = page.locator("#problemForm")
            field = form.locator("textarea")
            submit = form.get_by_role("button", name="Send report")
            status = form.get_by_role("status")
            field.fill("   ")
            submit.click()
            assert status.text_content() == "Please describe the problem."
            field.fill("Test report")
            submit.click()
            status.get_by_text("Delivery unconfirmed", exact=False).wait_for()
            assert field.input_value() == "Test report"
            submit.click()
            status.get_by_text("Report sent", exact=False).wait_for()
            assert field.input_value() == ""

            assert feedback_attempts == 2
            for envelope, event in captured[-2:]:
                assert PRIVATE not in envelope and "breadcrumbs" not in envelope
                assert event["contexts"]["feedback"]["message"] == "Test report"
                assert event["release"] == f"campana@{SHA}"

            for _ in range(20):
                page.evaluate("window.campanaErrors.report('export', new Error('test'))")
            page.evaluate("Sentry.flush(3000)")
            assert len(captured) == 14  # Twelve automatic reports and two feedback attempts.
        else:
            assert not sdk_loads and not captured
            assert not page.locator("#problemBtn").is_visible()
            assert len(config_reads) == (1 if mode in {"no-dsn", "bad-dsn"} else 0)
        context.close()
        print(f"{mode}: passed")


if __name__ == "__main__":
    from playwright.sync_api import sync_playwright

    with sync_playwright() as playwright:
        chromium = playwright.chromium.launch(executable_path=os.environ.get("CHROMIUM", "/usr/bin/chromium"))
        try:
            verify(chromium, Path(sys.argv[1]).resolve())
        finally:
            chromium.close()
