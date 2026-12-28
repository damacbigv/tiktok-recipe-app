"""Local file storage and Markdown export for saved recipes."""

from __future__ import annotations

import json
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path

from app.config import RECIPES_DIR, ensure_dirs
from app.downloader import validate_recipe_id
from app.models import RecipeRecord, TranscriptSegment

TIMESTAMP_LINE_RE = re.compile(
    r"^\s*(?:\*{0,2}\[?\(?(?P<ts>(?:\d{1,2}:)?\d{1,2}:\d{2})(?:\.\d+)?\)?\]?\*{0,2})\s*(?:[-–—:]\s*)?(?P<body>.+?)\s*$"
)
SPEAKER_RE = re.compile(r"^\*{0,2}([A-Za-z][A-Za-z0-9 _]{0,24}):\*{0,2}\s+(.+)$")


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def parse_timestamp_to_seconds(ts: str) -> int:
    cleaned = ts.strip().strip("[]()")
    parts = cleaned.split(":")
    try:
        nums = [int(float(p)) for p in parts]
    except ValueError:
        return 0
    if len(nums) == 3:
        return nums[0] * 3600 + nums[1] * 60 + nums[2]
    if len(nums) == 2:
        return nums[0] * 60 + nums[1]
    return nums[0] if nums else 0


def parse_transcript_segments(raw_transcript: str) -> list[TranscriptSegment]:
    segments: list[TranscriptSegment] = []
    for line in raw_transcript.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        match = TIMESTAMP_LINE_RE.match(stripped)
        if not match:
            if segments:
                # Continuation of previous segment
                segments[-1].text = f"{segments[-1].text} {stripped}".strip()
            continue
        ts = match.group("ts")
        body = match.group("body").strip()
        speaker = ""
        sp_match = SPEAKER_RE.match(body)
        if sp_match:
            speaker = sp_match.group(1).strip()
            body = sp_match.group(2).strip()
        segments.append(
            TranscriptSegment(
                timestamp=ts,
                seconds=parse_timestamp_to_seconds(ts),
                speaker=speaker,
                text=body,
            )
        )
    return segments


def get_recipe_dir(recipe_id: str) -> Path:
    safe_id = validate_recipe_id(recipe_id)
    return RECIPES_DIR / safe_id


def save_recipe(record: RecipeRecord) -> RecipeRecord:
    ensure_dirs()
    record.updated_at = utc_now_iso()
    recipe_dir = get_recipe_dir(record.id)
    recipe_dir.mkdir(parents=True, exist_ok=True)
    record_path = recipe_dir / "record.json"
    tmp_path = record_path.with_suffix(".json.tmp")
    tmp_path.write_text(record.model_dump_json(indent=2), encoding="utf-8")
    tmp_path.replace(record_path)

    if record.transcript_raw:
        (recipe_dir / "transcript.txt").write_text(record.transcript_raw, encoding="utf-8")
    if record.recipe:
        (recipe_dir / "recipe.json").write_text(
            record.recipe.model_dump_json(indent=2), encoding="utf-8"
        )
        (recipe_dir / "recipe.md").write_text(render_recipe_markdown(record), encoding="utf-8")
    return record


def load_recipe(recipe_id: str) -> RecipeRecord | None:
    recipe_dir = get_recipe_dir(recipe_id)
    record_path = recipe_dir / "record.json"
    if not record_path.is_file():
        return None
    raw = json.loads(record_path.read_text(encoding="utf-8"))
    return RecipeRecord.model_validate(raw)


def list_recipes() -> list[RecipeRecord]:
    ensure_dirs()
    records: list[RecipeRecord] = []
    for entry in RECIPES_DIR.iterdir():
        if not entry.is_dir():
            continue
        record_path = entry / "record.json"
        if not record_path.is_file():
            continue
        try:
            records.append(RecipeRecord.model_validate_json(record_path.read_text(encoding="utf-8")))
        except Exception:
            continue
    records.sort(key=lambda r: r.updated_at, reverse=True)
    return records


def delete_recipe(recipe_id: str) -> bool:
    recipe_dir = get_recipe_dir(recipe_id)
    if not recipe_dir.is_dir():
        return False
    shutil.rmtree(recipe_dir)
    return True


def render_recipe_markdown(record: RecipeRecord) -> str:
    lines: list[str] = []
    title = (
        record.recipe.title
        if record.recipe and record.recipe.title
        else record.metadata.title or f"TikTok Recipe {record.id}"
    )
    lines.append(f"# {title}")
    lines.append("")
    if record.metadata.uploader:
        lines.append(f"- **Creator:** @{record.metadata.uploader}")
    lines.append(f"- **Source:** {record.source_url}")
    if record.metadata.duration_string:
        lines.append(f"- **Duration:** {record.metadata.duration_string}")
    if record.recipe:
        if record.recipe.servings:
            lines.append(f"- **Servings:** {record.recipe.servings}")
        if record.recipe.prep_time:
            lines.append(f"- **Prep time:** {record.recipe.prep_time}")
        if record.recipe.cook_time:
            lines.append(f"- **Cook time:** {record.recipe.cook_time}")
        if record.recipe.total_time:
            lines.append(f"- **Total time:** {record.recipe.total_time}")
        if record.recipe.description:
            lines.extend(["", record.recipe.description])

        if record.recipe.ingredients:
            lines.extend(["", "## Ingredients", ""])
            current_group = None
            for ing in record.recipe.ingredients:
                if ing.group and ing.group != current_group:
                    current_group = ing.group
                    lines.extend([f"### {current_group}", ""])
                parts = [p for p in [ing.quantity, ing.unit, ing.item] if p]
                text = " ".join(parts)
                if ing.notes:
                    text += f" ({ing.notes})"
                lines.append(f"- [ ] {text}")

        if record.recipe.equipment:
            lines.extend(["", "## Equipment", ""])
            for eq in record.recipe.equipment:
                lines.append(f"- {eq}")

        if record.recipe.steps:
            lines.extend(["", "## Instructions", ""])
            for step in record.recipe.steps:
                prefix = f"**{step.title}:** " if step.title else ""
                suffix_parts = []
                if step.duration:
                    suffix_parts.append(f"*{step.duration}*")
                if step.timestamp:
                    suffix_parts.append(f"`[{step.timestamp}]`")
                suffix = f" ({' · '.join(suffix_parts)})" if suffix_parts else ""
                lines.append(f"{step.step_number}. {prefix}{step.instruction}{suffix}")

        if record.recipe.tips:
            lines.extend(["", "## Tips", ""])
            for tip in record.recipe.tips:
                lines.append(f"- {tip}")

        if record.recipe.missing_or_assumed_details:
            lines.extend(["", "## Notes on Missing/Assumed Details", ""])
            for note in record.recipe.missing_or_assumed_details:
                lines.append(f"- {note}")

    if record.transcript_raw:
        lines.extend(["", "## Verbatim Transcript", "", record.transcript_raw])

    return "\n".join(lines).strip() + "\n"
