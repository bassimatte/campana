import re
import unittest
from pathlib import Path


class AnalyticsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = Path("docs/index.html").read_text(encoding="utf-8")

    def test_analytics_is_limited_to_canonical_campana_path(self):
        self.assertIn("const CAMPANA_ANALYTICS_HOST = 'bassimatte.github.io';", self.html)
        self.assertIn("const CAMPANA_ANALYTICS_PATH = '/campana';", self.html)
        self.assertIn(
            "location.pathname.startsWith(`${CAMPANA_ANALYTICS_PATH}/`)", self.html
        )
        self.assertIn("script.dataset.domains = CAMPANA_ANALYTICS_HOST;", self.html)

    def test_shared_website_is_separated_by_campana_tag(self):
        match = re.search(r"const CAMPANA_UMAMI_WEBSITE_ID = '([^']*)';", self.html)
        self.assertIsNotNone(match)
        website_id = match.group(1)
        self.assertRegex(
            website_id,
            r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-"
            r"[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
        )
        self.assertIn("const CAMPANA_ANALYTICS_TAG = 'campana';", self.html)
        self.assertIn("script.dataset.tag = CAMPANA_ANALYTICS_TAG;", self.html)

    def test_umami_privacy_controls_are_enabled(self):
        self.assertIn("script.dataset.excludeSearch = 'true';", self.html)
        self.assertIn("script.dataset.excludeHash = 'true';", self.html)
        self.assertIn("script.dataset.doNotTrack = 'true';", self.html)
        self.assertIn("if (!analyticsIsConfigured()) return false;", self.html)

    def test_events_and_properties_are_allowlisted(self):
        schema_match = re.search(
            r"const CAMPANA_ANALYTICS_SCHEMA = Object\.freeze\(\{(.*?)\n\}\);",
            self.html,
            re.DOTALL,
        )
        self.assertIsNotNone(schema_match)
        schema = schema_match.group(1)
        for event in (
            "campana_play_requested",
            "campana_audio_started",
            "campana_audio_failed",
            "campana_listening_reached",
            "campana_export_started",
            "campana_export_completed",
            "campana_export_failed",
        ):
            self.assertIn(f"{event}:", schema)
            self.assertRegex(self.html, rf"trackUsage\('{event}'")

        self.assertIn("if (allowed.includes(value)) props[key] = value;", self.html)
        self.assertIn("window.umami.track(eventName, properties);", self.html)

    def test_failures_include_safe_action_context(self):
        audio_failed = re.search(
            r"campana_audio_failed: \{(.*?)\n  \},",
            self.html,
            re.DOTALL,
        ).group(1)
        export_failed = re.search(
            r"campana_export_failed: \{(.*?)\n  \},",
            self.html,
            re.DOTALL,
        ).group(1)
        for key in ("preset:", "texture:"):
            self.assertIn(key, audio_failed)
        for key in ("preset:", "format:", "duration:"):
            self.assertIn(key, export_failed)

    def test_playback_and_export_contexts_are_snapshotted(self):
        self.assertIn("const playbackParams = Object.freeze(getParams());", self.html)
        self.assertIn("settings: playbackParams", self.html)
        self.assertIn("const exportParams = Object.freeze(getParams());", self.html)
        self.assertIn("settings: exportParams", self.html)
        self.assertIn("link.download = exportParams.preset", self.html)
        self.assertNotIn("analyticsPreset(selPreset)", self.html)

    def test_public_festa_name_is_reported(self):
        self.assertIn("'festa'", self.html)
        self.assertIn("value === 'giardino' ? 'festa'", self.html)
        campana_audio_started_schema = re.search(
            r"campana_audio_started: \{(.*?)\n  \},", self.html, re.DOTALL
        ).group(1)
        self.assertNotIn("'giardino'", campana_audio_started_schema)

    def test_sensitive_dynamic_values_are_not_sent(self):
        calls = re.findall(
            r"trackUsage\('([^']+)'\s*,\s*\{(.*?)\}\);",
            self.html,
            re.DOTALL,
        )
        self.assertTrue(calls)
        property_text = "\n".join(properties for _, properties in calls)
        for forbidden_key in (
            "seed:",
            "value:",
            "filename:",
            "audio:",
            "error:",
            "message:",
            "query:",
        ):
            self.assertNotIn(forbidden_key, property_text)

    def test_privacy_notice_is_visible(self):
        self.assertIn("anonymous, aggregate usage statistics", self.html)
        self.assertIn("playback and export attempts", self.html)
        self.assertIn("Analytics is disabled for local installations", self.html)


if __name__ == "__main__":
    unittest.main()
