"""Unit tests for TikTok Recipe Studio core logic."""

from __future__ import annotations

import unittest

from app.config import DEFAULT_TRANSCRIPT_PROMPT, mask_key
from app.downloader import guess_video_id, validate_recipe_id, validate_tiktok_url
from app.models import ExtractedRecipe, Ingredient, RecipeRecord, RecipeStep, VideoMetadata
from app.storage import parse_timestamp_to_seconds, parse_transcript_segments, render_recipe_markdown


class CoreValidationTests(unittest.TestCase):
    def test_validate_tiktok_url_accepts_valid_links(self) -> None:
        url = "https://www.tiktok.com/@saltycocina/video/6980069570233027846"
        self.assertEqual(validate_tiktok_url(url), url)
        self.assertEqual(
            validate_tiktok_url("http://vm.tiktok.com/ZM12345/"),
            "https://vm.tiktok.com/ZM12345/",
        )

    def test_validate_tiktok_url_rejects_invalid_hosts(self) -> None:
        with self.assertRaises(ValueError):
            validate_tiktok_url("https://example.com/@user/video/12345")
        with self.assertRaises(ValueError):
            validate_tiktok_url("file:///etc/passwd")
        with self.assertRaises(ValueError):
            validate_tiktok_url("javascript:alert(1)")

    def test_guess_video_id(self) -> None:
        self.assertEqual(
            guess_video_id("https://www.tiktok.com/@saltycocina/video/6980069570233027846"),
            "6980069570233027846",
        )
        self.assertIsNone(guess_video_id("https://vm.tiktok.com/ZM12345/"))

    def test_validate_recipe_id_blocks_traversal(self) -> None:
        self.assertEqual(validate_recipe_id("6980069570233027846"), "6980069570233027846")
        with self.assertRaises(ValueError):
            validate_recipe_id("../etc/passwd")
        with self.assertRaises(ValueError):
            validate_recipe_id("a/b")

    def test_default_transcript_prompt_matches_exact_spec(self) -> None:
        self.assertEqual(
            DEFAULT_TRANSCRIPT_PROMPT,
            "Provide a verbatim transcript of this video with timestamps. Do not summarize or paraphrase.",
        )

    def test_mask_key(self) -> None:
        self.assertEqual(mask_key(""), "")
        self.assertEqual(mask_key("AIzaSy1234567890ABCD"), "••••••••ABCD")

    def test_parse_transcript_segments(self) -> None:
        raw = """[00:00] Today we're making lazy enchiladas.
[00:12] Preheat the oven to 350 degrees.
**01:05** Roll the taquitos
and cover them with enchilada sauce."""
        segments = parse_transcript_segments(raw)
        self.assertEqual(len(segments), 3)
        self.assertEqual(segments[0].seconds, 0)
        self.assertEqual(segments[1].timestamp, "00:12")
        self.assertEqual(segments[2].seconds, 65)
        self.assertIn("cover them with enchilada sauce", segments[2].text)

    def test_parse_timestamp_to_seconds(self) -> None:
        self.assertEqual(parse_timestamp_to_seconds("00:45"), 45)
        self.assertEqual(parse_timestamp_to_seconds("[01:30]"), 90)
        self.assertEqual(parse_timestamp_to_seconds("01:02:03"), 3723)

    def test_render_recipe_markdown(self) -> None:
        record = RecipeRecord(
            id="12345",
            created_at="2026-12-28T00:00:00+00:00",
            updated_at="2026-12-28T00:00:00+00:00",
            status="complete",
            source_url="https://www.tiktok.com/@test/video/12345",
            metadata=VideoMetadata(
                video_id="12345",
                url="https://www.tiktok.com/@test/video/12345",
                uploader="saltycocina",
                duration_string="2:05",
            ),
            transcript_raw="[00:00] Hello everyone.",
            recipe=ExtractedRecipe(
                title="Lazy Enchiladas",
                servings="4",
                ingredients=[Ingredient(quantity="1", unit="box", item="taquitos")],
                steps=[RecipeStep(step_number=1, title="Bake", instruction="Arrange in baking dish.", timestamp="00:10")],
            ),
        )
        md = render_recipe_markdown(record)
        self.assertIn("# Lazy Enchiladas", md)
        self.assertIn("- [ ] 1 box taquitos", md)
        self.assertIn("`[00:10]`", md)
        self.assertIn("## Verbatim Transcript", md)


if __name__ == "__main__":
    unittest.main()
