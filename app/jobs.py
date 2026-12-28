"""In-memory background job manager for pipeline status tracking."""

from __future__ import annotations

import threading
import uuid

from app.models import JobStage, JobStatus
from app.storage import utc_now_iso


class JobManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._jobs: dict[str, JobStatus] = {}

    def create(self, url: str, recipe_id: str | None = None) -> JobStatus:
        now = utc_now_iso()
        job = JobStatus(
            job_id=uuid.uuid4().hex[:12],
            url=url,
            recipe_id=recipe_id,
            stage="queued",
            progress_percent=5,
            message="Queued for processing...",
            created_at=now,
            updated_at=now,
        )
        with self._lock:
            self._jobs[job.job_id] = job
        return job.model_copy()

    def update(
        self,
        job_id: str,
        *,
        stage: JobStage | None = None,
        progress_percent: int | None = None,
        message: str | None = None,
        recipe_id: str | None = None,
        error: str | None = None,
    ) -> JobStatus | None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return None
            if stage is not None:
                job.stage = stage
            if progress_percent is not None:
                job.progress_percent = max(0, min(100, progress_percent))
            if message is not None:
                job.message = message
            if recipe_id is not None:
                job.recipe_id = recipe_id
            if error is not None:
                job.error = error
            job.updated_at = utc_now_iso()
            return job.model_copy()

    def get(self, job_id: str) -> JobStatus | None:
        with self._lock:
            job = self._jobs.get(job_id)
            return job.model_copy() if job else None

    def list_recent(self, limit: int = 20) -> list[JobStatus]:
        with self._lock:
            items = [j.model_copy() for j in self._jobs.values()]
        items.sort(key=lambda j: j.created_at, reverse=True)
        return items[:limit]
