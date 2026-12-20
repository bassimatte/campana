import re
import json
import struct
import unittest
from pathlib import Path


class SeoMetadataTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = Path("docs/index.html").read_text(encoding="utf-8")

    def test_title_describes_the_product(self):
        expected = "Campana – Generative Bell Synthesizer &amp; Ambient Soundscapes"
        self.assertEqual(re.findall(r"<title>(.*?)</title>", self.html), [expected])

    def test_meta_description_is_unique_and_usefully_sized(self):
        descriptions = re.findall(
            r'<meta name="description" content="([^"]+)"\s*/>', self.html
        )
        self.assertEqual(len(descriptions), 1)
        self.assertIn("generative synthesizer", descriptions[0])
        self.assertIn("bell soundscapes", descriptions[0])
        self.assertGreaterEqual(len(descriptions[0]), 120)
        self.assertLessEqual(len(descriptions[0]), 170)

    def test_canonical_url_points_to_the_public_app(self):
        expected = "https://bassimatte.github.io/campana/"
        canonicals = re.findall(
            r'<link rel="canonical" href="([^"]+)"\s*/>', self.html
        )
        self.assertEqual(canonicals, [expected])

    def test_search_console_verification_matches_the_parent_site(self):
        expected = "pp3jhptIHkhnjku-p-0sm3J4XAJzQlE7WiNZ2JwKUNA"
        tokens = re.findall(
            r'<meta name="google-site-verification" content="([^"]+)"\s*/>',
            self.html,
        )
        self.assertEqual(tokens, [expected])

    def test_page_has_one_descriptive_h1(self):
        self.assertEqual(re.findall(r"<h1[^>]*>(.*?)</h1>", self.html), ["Campana"])
        self.assertIn(
            "Generative bell synthesizer &amp; ambient soundscapes", self.html
        )

    def test_visible_about_section_explains_the_instrument(self):
        self.assertIn(
            '<section class="about-campana" '
            'aria-labelledby="about-campana-title">',
            self.html,
        )
        self.assertEqual(
            re.findall(r'<h2 id="about-campana-title">(.*?)</h2>', self.html),
            ["Eight bell worlds, continuously recomposed."],
        )
        for heading in (
            "What Campana creates",
            "How it works",
            "What you can use it for",
        ):
            self.assertIn(f"<h3>{heading}</h3>", self.html)

    def test_structured_data_describes_a_free_web_application(self):
        blocks = re.findall(
            r'<script type="application/ld\+json">\s*(.*?)\s*</script>',
            self.html,
            re.DOTALL,
        )
        self.assertEqual(len(blocks), 1)
        data = json.loads(blocks[0])
        self.assertEqual(data["@context"], "https://schema.org")
        self.assertEqual(data["@type"], "WebApplication")
        self.assertEqual(data["name"], "Campana")
        self.assertEqual(data["url"], "https://bassimatte.github.io/campana/")
        self.assertEqual(
            data["author"],
            {
                "@type": "Person",
                "@id": "https://bassimatte.github.io/#person",
                "name": "Matteo Bassi",
                "url": "https://bassimatte.github.io/",
                "sameAs": [
                    "https://github.com/bassimatte",
                    "https://freesound.org/people/bassimat/",
                ],
            },
        )
        self.assertEqual(data["offers"]["price"], "0")

    def test_open_graph_metadata_has_a_public_social_card(self):
        expected = {
            "og:type": "website",
            "og:site_name": "Campana",
            "og:title": "Campana – Generative Bell Synthesizer",
            "og:url": "https://bassimatte.github.io/campana/",
            "og:image": "https://bassimatte.github.io/campana/social-card.png",
            "og:image:type": "image/png",
            "og:image:width": "2400",
            "og:image:height": "2400",
        }
        metadata = dict(
            re.findall(
                r'<meta property="(og:[^"]+)" content="([^"]+)"\s*/>', self.html
            )
        )
        self.assertEqual({key: metadata.get(key) for key in expected}, expected)
        self.assertTrue(metadata.get("og:description"))
        self.assertTrue(metadata.get("og:image:alt"))

    def test_twitter_metadata_matches_the_square_card(self):
        expected_image = "https://bassimatte.github.io/campana/social-card.png"
        metadata = dict(
            re.findall(
                r'<meta name="(twitter:[^"]+)" content="([^"]+)"\s*/>', self.html
            )
        )
        self.assertEqual(metadata.get("twitter:card"), "summary")
        self.assertEqual(metadata.get("twitter:image"), expected_image)
        self.assertTrue(metadata.get("twitter:title"))
        self.assertTrue(metadata.get("twitter:description"))
        self.assertTrue(metadata.get("twitter:image:alt"))

    def test_social_card_is_in_the_github_pages_output(self):
        card = Path("docs/social-card.png")
        self.assertTrue(card.is_file())
        self.assertEqual(card.read_bytes()[:8], b"\x89PNG\r\n\x1a\n")

    def test_creator_links_back_to_personal_site(self):
        self.assertIn(
            '<a class="app-byline creator-link" '
            'href="https://bassimatte.github.io/">by Matteo Bassi</a>',
            self.html,
        )
        self.assertIn(
            '<a class="creator-link" '
            'href="https://bassimatte.github.io/#instruments">'
            'More tools by Matteo Bassi ↗</a>',
            self.html,
        )
        personal_links = re.findall(
            r'<a[^>]+href="https://bassimatte\.github\.io/(?:#instruments)?"[^>]*>',
            self.html,
        )
        self.assertEqual(len(personal_links), 3)
        self.assertTrue(all("nofollow" not in link for link in personal_links))
        self.assertIn(
            ".app-byline.creator-link {\n      color: var(--text);\n    }",
            self.html,
        )

    def test_favicon_is_declared_and_deployed(self):
        expected_links = (
            '<link rel="icon" type="image/png" sizes="512x512" '
            'href="favicon.png" />',
            '<link rel="apple-touch-icon" href="favicon.png" />',
        )
        for link in expected_links:
            self.assertIn(link, self.html)

        icon = Path("docs/favicon.png").read_bytes()
        self.assertEqual(icon[:8], b"\x89PNG\r\n\x1a\n")
        width, height = struct.unpack(">II", icon[16:24])
        self.assertEqual((width, height), (512, 512))


if __name__ == "__main__":
    unittest.main()
