# Campana analytics and error monitoring

## Purpose

Measure whether visitors successfully listen to Campana, which official presets
they play, how long they remain, and whether exports complete. Analytics is for
aggregate product improvement, not user identification or operational API
monitoring.

## Privacy boundary

The Umami tracker loads only on the canonical GitHub Pages path:

```text
bassimatte.github.io/campana/
```

It remains disabled on local installations, repository forks, previews, and the
Railway backend. Search parameters and URL fragments are excluded, and the
three integrations respect Do Not Track and Global Privacy Control.

Automatic reports exclude the following data.

- Seeds or exact control values
- Filenames, audio, or generated content
- Raw errors or tracebacks
- Free-form text
- User accounts or persistent visitor identifiers

All custom events and properties pass through explicit allowlists. Do not enable
session replay or heatmaps for Campana.

## Bassimat Monitor pilot

The public player mirrors the final playback, listening and export events to
Bassimat Monitor after validating their properties. The monitor removes the
`campana_` prefix and records the project separately. It also measures page
loads and duration of page loading, and groups exceptions and failed actions
by category. Country, device type, browser family and referrer category help
diagnose issues. A new random identifier links events for one page lifetime.
The tracker uses no cookies. Manual problem descriptions go to Sentry only.

The loader uses the short GitHub Pages revision from the same configuration
as Sentry. It loads the tracker independently of Sentry's SDK and checks
the script integrity digest. Update that digest when releasing a new tracker.
A blocked script, a quota rejection or a failed request leaves playback and
exports available. To roll back, remove the monitor loader and its dispatch
from `trackUsage`. Keep the Umami and Sentry paths.

Run the integration check with local copies of the three scripts. Chromium
intercepts the uploads and tests normal delivery, outages and privacy controls.

```sh
curl -fsSLo /tmp/campana-monitor.js https://bassimat-monitor.bassi-matteo.workers.dev/tracker.js
curl -fsSLo /tmp/campana-umami.js https://cloud.umami.is/script.js
curl -fsSLo /tmp/campana-sentry-sdk.js https://browser.sentry-cdn.com/9.47.0/bundle.min.js
python test_monitor_browser.py /tmp/campana-monitor.js /tmp/campana-umami.js /tmp/campana-sentry-sdk.js
```

## Events

| Event | Meaning | Allowed properties |
|---|---|---|
| `campana_play_requested` | The visitor requested playback | `preset`, `texture` |
| `campana_audio_started` | The AudioWorklet began playing the locally generated stream | `preset`, `texture`, latency bucket |
| `campana_audio_failed` | Browser playback could not start or continue | `stage`, coarse `reason`, `preset`, `texture` |
| `campana_listening_reached_30s`, `_2m`, `_5m` | Active playback reached 30 seconds, 2 minutes, or 5 minutes | `preset` |
| `campana_export_started` | The visitor started an export render | `preset`, `format`, `duration` |
| `campana_export_completed` | The rendered download was prepared successfully | `preset`, `format`, `duration` |
| `campana_export_failed` | Export start, render, or download failed | `stage`, `preset`, `format`, `duration` |

For historical comparisons, add the earlier `campana_listening_reached` count filtered to the matching `duration` to the new suffixed event count. The three thresholds and playback timing are unchanged. Run `node --test test_umami_payloads.mjs` to verify the outgoing events offline.

Preset analytics use the public values `sera`, `tempio`, `cristallo`,
`cattedrale`, `deriva`, `notte`, `festa`, and `aurora`. The deprecated
`giardino` request alias is canonicalized to `festa` at the API and analytics
boundaries.

## Shared Umami website

The Umami Cloud website limit is already reached, so Campana reuses the existing
`bassimatte.github.io` website used by Mantice. Every Campana pageview and event
has the Umami tag `campana`, and its URL path starts with `/campana/`. Custom
event names also start with `campana_`, making them identifiable in Umami's
Events tab even when no tag filter is active. These fields isolate Campana data
without consuming another website slot.

The shared Website ID is public tracker configuration, not an API key. No Umami
API key is stored in the application.

After deployment:

1. Open the shared `bassimatte.github.io` website in Umami.
2. Apply the filter **Tag = campana**. A **Path = /campana/** filter is an
   additional cross-check.
3. Open the deployed Campana page and verify a tagged page view in realtime.
4. Start a preset and verify a `campana_audio_started` event with its `preset`
   property.

## Suggested reports

Primary funnel:

```text
Page view
  -> campana_play_requested
  -> campana_audio_started
  -> campana_listening_reached_30s
  -> campana_listening_reached_2m
  -> campana_export_started
  -> campana_export_completed
```

Keep the **Tag = campana** filter applied. Compare `campana_play_requested` with
`campana_audio_started` to measure playback startup success, and compare
`campana_export_started` with `campana_export_completed` to measure export
completion. Break down `campana_audio_started`, each listening milestone, and
`campana_export_completed` by the `preset` property to compare actual preset
usage and depth of listening. Failure events can be broken down by their coarse
stage and reason fields, then by preset, without collecting raw error messages.

## Sentry error reporting

The official GitHub Pages app can send uncaught JavaScript errors, rejected
promises, and handled playback and export failures to Sentry. Automatic
reports are capped at 12 per page load. They contain allowlisted categories,
Campana code paths and line numbers, and the deployed Git commit. The app
omits raw messages, URL parameters, user settings, audio, and session
recordings. Do Not Track and Global Privacy Control disable the SDK.

**Settings → Report a Problem** is available when Sentry is active. It sends
the visitor's description and the release version after they submit the form.
If delivery fails, the description stays in the form for retry.

### GitHub Pages configuration

Set `dsn` in [error-tracking-config.json](docs/error-tracking-config.json) to
the Campana project's public JavaScript DSN. Leave the GitHub Pages build
revision expression in place. Deploy the file through the normal Pages build.
Clear the DSN and publish again to disable reporting. The app loads Sentry
from its official CDN and sends reports directly to Sentry from the browser.

To test all report paths locally with the real SDK, install Playwright for
Python and use Chromium.

```sh
curl -fsSLo /tmp/campana-sentry-sdk.js https://browser.sentry-cdn.com/9.47.0/bundle.min.js
python test_error_tracking_browser.py /tmp/campana-sentry-sdk.js
```

The test intercepts the SDK's uploads and checks the contents, opt-outs, rate
limit, feedback retry, and acknowledgement.
