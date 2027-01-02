"""Offline pilot test. Intercept every request, including the three delivery APIs.

Pass local copies of tracker.js, the Umami tracker and the Sentry SDK, in that order.
"""
import json
import mimetypes
import re
import sys
from pathlib import Path
from shutil import which
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

SITE = 'https://bassimatte.github.io'
HOST = 'bassimat-monitor.bassi-matteo.workers.dev'
DOCS = Path(__file__).parent / 'docs'
SHA = 'abcde12' * 5 + '12345'
MARKER = 'private-test-input'


def run(browser, mode, scripts):
    context = browser.new_context(service_workers='block', accept_downloads=True)
    context.set_default_timeout(16000)
    if mode in ('dnt', 'gpc'):
        prop = "doNotTrack:{value:'1'}" if mode == 'dnt' else 'globalPrivacyControl:{value:true}'
        context.add_init_script('Object.defineProperties(navigator, {' + prop + '})')
    loads, batches, umami, sentry, errors = [], [], [], [], []
    cors = {'Access-Control-Allow-Origin': SITE, 'Access-Control-Allow-Headers': '*',
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'}

    def route_request(route):
        req = route.request
        url = urlparse(req.url)
        if req.method == 'OPTIONS':
            return route.fulfill(status=204, headers=cors)
        if req.method == 'POST':
            if url.hostname == HOST:
                assert url.path == '/collect'
                assert not {'cookie', 'referer'} & req.all_headers().keys()
                assert MARKER not in req.post_data
                batches.append(req.post_data_json)
                return route.fulfill(status=429 if mode == 'full' else 202, json={}, headers=cors)
            if url.hostname.endswith('.umami.is'):
                umami.append(req.post_data_json['payload'])
            elif url.hostname.endswith('.sentry.io'):
                sentry.append(json.loads(req.post_data.splitlines()[2]))
            else:
                return route.abort()
            return route.fulfill(json={}, headers=cors)
        if req.url.startswith(SITE + '/campana/'):
            path = url.path.removeprefix('/campana/')
            if path == 'error-tracking-config.json':
                return route.fulfill(json={'sha': SHA, 'dsn': 'https://' + 'a'*32 + '@o1.ingest.sentry.io/123'})
            file = DOCS / (path or 'index.html')
            if file.is_file():
                return route.fulfill(path=file, content_type=mimetypes.guess_type(file)[0])
        if url.hostname in scripts:
            loads.append(url.hostname)
            if mode == 'offline' and url.hostname == HOST:
                return route.abort()
            if mode == 'no-umami' and url.hostname == 'cloud.umami.is':
                return route.abort()
            return route.fulfill(path=scripts[url.hostname], content_type='application/javascript', headers=cors)
        return route.abort()

    # Chromium worklet imports bypass Playwright's request interception.
    # Load the same processor from an in-memory URL with its one constant inlined.
    audio = DOCS / 'browser-audio'
    frames = re.search(r'const BLOCK_FRAMES = [0-9]+;', (audio / 'synth.mjs').read_text())[0]
    processor = (audio / 'live-processor.mjs').read_text().replace(
        "import { BLOCK_FRAMES } from './synth.mjs';", frames)
    context.add_init_script("""
        const addModule = Worklet.prototype.addModule;
        Worklet.prototype.addModule = function(url, options) {
            if (String(url).endsWith('/live-processor.mjs')) {
                url = URL.createObjectURL(new Blob([%s], {type:'text/javascript'}));
            }
            return addModule.call(this, url, options);
        };
    """ % json.dumps(processor))
    context.route('**/*', route_request)
    page = context.new_page()
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(SITE + '/campana/?seed=' + MARKER + '#' + MARKER, wait_until='networkidle')
    if mode in ('dnt', 'gpc'):
        assert not loads and not batches and not sentry and not umami
        assert not page.evaluate('!!window.campanaMonitor')
    else:
        page.wait_for_function('window.Sentry?.getClient()')
        if mode != 'offline':
            page.wait_for_function('!!window.Bassimat')
        page.locator('#playBtn').click()
        page.wait_for_function("document.querySelector('#tStatus').textContent.startsWith('Playing')")
        page.locator('#playBtn').click()
        page.evaluate('window.Bassimat?.flush()')
        page.wait_for_timeout(200)
        page.locator('#exportBtn').click()
        page.locator('#durPills button').first.click()
        with page.expect_download() as save:
            page.locator('#startExportBtn').click()
        wav = save.value.path().read_bytes()
        assert wav[:4] == b'RIFF' and wav[8:12] == b'WAVE' and len(wav) >= 30*48000*4
        page.evaluate("""() => {
          dispatchEvent(new ErrorEvent('error', {error:new TypeError('private-test-input')}));
          window.Bassimat?.flush();
          return Sentry.flush(3000);
        }""")
        page.wait_for_timeout(300)
        assert len(sentry) == 1 and sentry[0]['release'] == 'campana@' + SHA
        assert MARKER not in json.dumps(sentry)
        expected = ['play_requested', 'audio_started', 'export_started', 'export_completed']
        if mode != 'no-umami':
            assert sum('name' not in e for e in umami) == 1
            assert [e['name'] for e in umami if e.get('name')] == ['campana_' + k for k in expected]
        if mode == 'full':
            assert len(batches) == 1
        elif mode == 'offline':
            assert not batches
        else:
            assert len({b['sid'] for b in batches}) == 1
            assert all(b['project'] == 'campana' and b['version'] == SHA[:7] for b in batches)
            events = [e for b in batches for e in b['events'] if e['name'] != 'performance']
            assert [e['name'] for e in events] == ['pageview', *expected, 'exception']
            assert events[-1]['error'] == 'TypeError'
            if umami:
                assert [e['props'] for e in events[1:-1]] == [e['data'] for e in umami if e.get('name')]
    assert not errors, errors
    context.close()
    print(mode, 'passed', flush=True)


if __name__ == '__main__':
    monitor, umami, sentry = map(Path, sys.argv[1:])
    scripts = {HOST: monitor.resolve(), 'cloud.umami.is': umami.resolve(),
               'browser.sentry-cdn.com': sentry.resolve()}
    with sync_playwright() as driver:
        browser = driver.chromium.launch(executable_path=which('chromium'))
        for scenario in ('normal', 'offline', 'full', 'no-umami', 'dnt', 'gpc'):
            run(browser, scenario, scripts)
        browser.close()
