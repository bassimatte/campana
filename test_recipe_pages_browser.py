"""Run the recipe smoke test against a local static or FastAPI server."""

import os
import sys
from pathlib import Path
from urllib.parse import urljoin

DOCS = Path(__file__).parent / "docs"
RECIPES = {
    "singing-bowl-generator": (("tempio", "3501", "35", "G", "dorian"),),
    "church-bell-generator": (
        ("sera", "4501", "45", "D", "minor"),
        ("cattedrale", "2801", "28", "D", "minor"),
    ),
    "carillon-generator": (("festa", "10401", "104", "C", "major"),),
}


def verify(browser, base):
    context = browser.new_context(accept_downloads=True, viewport={"width": 390, "height": 844})
    context.route("**/*", lambda route: route.continue_()
                  if route.request.url.startswith(base) else route.abort())
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))

    for slug, takes in RECIPES.items():
        page.goto(base)
        navigation = page.get_by_role("navigation", name="Sound recipes")
        navigation.locator(f'a[href="./{slug}/"]').click()
        assert page.url == urljoin(base, slug + "/")
        assert page.locator('link[rel="canonical"]').get_attribute("href") == (
            f"https://bassimatte.github.io/campana/{slug}/"
        )
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

        for preset, seed, bpm, key, scale in takes:
            audio = page.locator(f'audio[src="../recipes/{preset}.mp3"]')
            assert audio.get_attribute("preload") == "none"
            audio.evaluate("element => element.play()")
            page.wait_for_function(
                "(file) => document.querySelector('audio[src$=\"' + file + '\"]').currentTime > 0.1",
                arg=f"{preset}.mp3",
            )
            audio.evaluate("element => element.pause()")

            page.get_by_role("link", name=f"Try {preset.title()}", exact=True).click()
            page.wait_for_function("document.querySelector('#seedToggle').getAttribute('aria-pressed') === 'true'")
            assert page.locator(".pill.active").get_attribute("id") == "pill-" + preset
            assert page.locator("#seedVal").input_value() == seed
            assert page.locator("#bpmSelect").input_value() == bpm
            assert page.locator("#key").input_value() == key
            assert page.locator("#scale_mode").input_value() == scale
            assert page.locator("#tStatus").inner_text() == "Ready"

            page.locator("#playBtn").click()
            page.wait_for_function("document.querySelector('#tStatus').textContent === 'Playing'")
            assert page.locator("#seedVal").input_value() == seed
            page.locator("#playBtn").click()

            page.locator("#exportBtn").click()
            page.get_by_role("button", name="30 s", exact=True).click()
            page.get_by_role("button", name="MP3", exact=True).click()
            with page.expect_download(timeout=60_000) as download_info:
                page.locator("#startExportBtn").click()
            download = download_info.value
            assert download.suggested_filename == preset + ".mp3"
            assert download.path().read_bytes() == (DOCS / "recipes" / (preset + ".mp3")).read_bytes()
            page.go_back()
        print(f"{slug}: all demo clips play and match their linked exports", flush=True)

    for query, preset, seed, locked in (
        ("", "sera", "42", False),
        ("?preset=tempio", "tempio", "42", False),
        ("?preset=cattedrale&seed=0", "cattedrale", "0", True),
        ("?preset=festa&seed=100000", "festa", "42", False),
        ("?preset=festa&seed=1.5", "festa", "42", False),
        ("?preset=__proto__&seed=7", "sera", "42", False),
    ):
        page.goto(base + query)
        assert page.locator(".pill.active").get_attribute("id") == "pill-" + preset
        assert page.locator("#seedVal").input_value() == seed
        assert page.locator("#seedVal").is_enabled() is locked

    assert not errors, errors
    context.close()


if __name__ == "__main__":
    from playwright.sync_api import sync_playwright

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=os.environ.get("CHROMIUM", "/usr/bin/chromium"),
            args=["--autoplay-policy=no-user-gesture-required"],
        )
        try:
            verify(browser, sys.argv[1])
        finally:
            browser.close()
