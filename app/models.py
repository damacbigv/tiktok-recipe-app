"""Pydantic data models for recipes, transcripts, metadata, and jobs."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class Ingredient(BaseModel):
    item: str = Field(description="Ingredient name, e.g., 'shredded Monterey Jack cheese'")
    quantity: str = Field(default="", description="Amount as spoken or implied, e.g., '2', '1/2', 'to taste'")
    unit: str = Field(default="", description="Measurement unit, e.g., 'cups', 'tbsp', 'oz', or empty")
    notes: str = Field(default="", description="Preparation notes, e.g., 'diced', 'optional', 'room temp'")
    group: str = Field(default="", description="Optional section name, e.g., 'Sauce', 'Filling', 'Garnish'")


class RecipeStep(BaseModel):
    step_number: int = Field(description="1-indexed step number")
    title: str = Field(default="", description="Short 2-5 word action heading for the step")
    instruction: str = Field(description="Clear, actionable cooking instruction")
    duration: str = Field(default="", description="Optional timing mentioned, e.g., '20 minutes'")
    timestamp: str = Field(default="", description="Relevant timestamp from transcript, e.g., '00:45'")


class ExtractedRecipe(BaseModel):
    title: str = Field(description="Concise recipe name")
    description: str = Field(default="", description="1-2 sentence overview of the dish")
    servings: str = Field(default="", description="Estimated or stated servings")
    prep_time: str = Field(default="", description="Prep time if stated or clearly estimable")
    cook_time: str = Field(default="", description="Cook time if stated or clearly estimable")
    total_time: str = Field(default="", description="Total time if stated")
    ingredients: list[Ingredient] = Field(default_factory=list)
    equipment: list[str] = Field(default_factory=list)
    steps: list[RecipeStep] = Field(default_factory=list)
    tips: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    missing_or_assumed_details: list[str] = Field(
        default_factory=list,
        description="Amounts, temperatures, or steps not explicitly spoken in the transcript",
    )


class TranscriptSegment(BaseModel):
    timestamp: str
    seconds: int
    speaker: str = ""
    text: str


class VideoMetadata(BaseModel):
    video_id: str
    url: str
    title: str = ""
    description: str = ""
    uploader: str = ""
    uploader_id: str = ""
    duration_seconds: float | None = None
    duration_string: str = ""
    upload_date: str = ""
    view_count: int | None = None
    like_count: int | None = None
    thumbnail_url: str = ""
    webpage_url: str = ""
    local_video_filename: str = ""
    local_audio_filename: str = ""
    local_thumbnail_filename: str = ""
    local_subtitle_filename: str = ""
    video_size_bytes: int | None = None
    subtitle_text: str = ""


class TokenUsage(BaseModel):
    transcription_input_tokens: int = 0
    transcription_output_tokens: int = 0
    recipe_input_tokens: int = 0
    recipe_output_tokens: int = 0
    total_tokens: int = 0
    is_local_free: bool = False


RecipeStatus = Literal["downloaded", "transcribed", "complete", "error"]


class RecipeRecord(BaseModel):
    id: str
    created_at: str
    updated_at: str
    status: RecipeStatus
    source_url: str
    metadata: VideoMetadata
    transcript_prompt: str = ""
    transcript_raw: str = ""
    transcript_segments: list[TranscriptSegment] = Field(default_factory=list)
    recipe: ExtractedRecipe | None = None
    model_used: str = ""
    token_usage: TokenUsage | None = None
    notes: str = ""
    error_message: str = ""


class ProcessRequest(BaseModel):
    url: str = Field(min_length=8, max_length=2048)
    force_redownload: bool = False
    run_ai: bool = True


class ReprocessRequest(BaseModel):
    run_transcribe: bool = True
    run_recipe: bool = True


class ManualTranscriptRequest(BaseModel):
    transcript_raw: str = Field(min_length=1, max_length=200_000)
    extract_recipe: bool = True


JobStage = Literal[
    "queued",
    "validating",
    "downloading",
    "uploading_to_ai",
    "transcribing",
    "extracting_recipe",
    "saving",
    "completed",
    "failed",
]


class JobStatus(BaseModel):
    job_id: str
    url: str
    recipe_id: str | None = None
    stage: JobStage
    progress_percent: int = 0
    message: str = ""
    error: str = ""
    created_at: str
    updated_at: str
