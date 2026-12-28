"""Unit tests for TikTok Recipe Studio core logic."""

from __future__ import annotations

import unittest

from pathlib import Path
from tempfile import TemporaryDirectory

from app.config import DEFAULT_TRANSCRIPT_PROMPT, mask_key
from app.downloader import guess_video_id, validate_recipe_id, validate_tiktok_url
from app.local_ai import extract_recipe_basic_local
from app.models import ExtractedRecipe, Ingredient, RecipeRecord, RecipeStep, VideoMetadata
from app.pdf_export import generate_recipe_pdf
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

    def test_generate_recipe_pdf_multipage_and_continuous(self) -> None:
        record = RecipeRecord(
            id="pdf123",
            created_at="2026-12-28T00:00:00+00:00",
            updated_at="2026-12-28T00:00:00+00:00",
            status="complete",
            source_url="https://www.tiktok.com/@test/video/pdf123",
            metadata=VideoMetadata(
                video_id="pdf123",
                url="https://www.tiktok.com/@test/video/pdf123",
                uploader="saltycocina",
                duration_string="2:05",
            ),
            transcript_raw="[00:00] Today we make lazy enchiladas.\n[00:15] Bake at 400 degrees for 12 minutes.",
            transcript_segments=parse_transcript_segments(
                "[00:00] Today we make lazy enchiladas.\n[00:15] Bake at 400 degrees for 12 minutes."
            ),
            notes="Serve with lime wedges.",
            recipe=ExtractedRecipe(
                title="Lazy Enchiladas",
                description="Quick weeknight enchiladas.",
                servings="4",
                cook_time="20 minutes",
                ingredients=[
                    Ingredient(quantity="1", unit="box", item="taquitos", notes="chicken and cheese"),
                    Ingredient(quantity="2", unit="cups", item="enchilada sauce"),
                ],
                equipment=["baking dish", "oven"],
                steps=[
                    RecipeStep(
                        step_number=i,
                        title=f"Step {i}",
                        instruction="Bake at 400 degrees until crisp and bubbly with cheese melted on top.",
                        duration="10 minutes",
                        timestamp=f"00:{i*5:02d}",
                    )
                    for i in range(1, 8)
                ],
                tips=["Let cool 5 minutes before serving."],
                missing_or_assumed_details=["Exact serving count not stated."],
            ),
        )
        with TemporaryDirectory() as tmpdir:
            mp = generate_recipe_pdf(record, Path(tmpdir), layout="multipage")
            cont = generate_recipe_pdf(record, Path(tmpdir), layout="continuous")
            self.assertTrue(mp.startswith(b"%PDF-"))
            self.assertTrue(cont.startswith(b"%PDF-"))
            self.assertGreater(len(mp), 1000)
            self.assertGreater(len(cont), 1000)
            # Continuous layout should produce exactly 1 page
            self.assertEqual(cont.count(b"/Type /Page\n"), 1)
            # Multipage layout with transcript page break should produce >= 2 pages
            self.assertGreaterEqual(mp.count(b"/Type /Page\n"), 2)

    def test_extract_recipe_basic_local(self) -> None:
        raw = (
            "00:00 - We need 1 box of taquitos and 2 cups enchilada sauce.\n"
            "00:15 - Bake at 400 degrees for 10 to 12 minutes."
        )
        recipe = extract_recipe_basic_local(raw, title_hint="Lazy Enchiladas")
        self.assertEqual(recipe.title, "Lazy Enchiladas")
        self.assertGreaterEqual(len(recipe.ingredients), 2)
        self.assertEqual(len(recipe.steps), 2)
        self.assertEqual(recipe.steps[1].timestamp, "00:15")
        self.assertIn("10 to 12 minutes", recipe.steps[1].duration)


if __name__ == "__main__":
    unittest.main()
