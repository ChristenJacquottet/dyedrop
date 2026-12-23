import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from dyedrop_worker.cli import REPO_ROOT
from dyedrop_worker.contracts import CaptureJob, JobSubmission, Product


def test_python_model_accepts_shared_product_fixture():
    fixture = Path(REPO_ROOT, "packages/schemas/fixtures/product.example.json")
    product = Product.model_validate(json.loads(fixture.read_text(encoding="utf-8")))
    assert product.version == 1


def test_job_union_rejects_wrong_queue_and_extra_fields():
    job = {
        "type": "process_capture",
        "queue": "batch",
        "required_profile": "draft",
        "payload": {"profile": "draft", "video_key": "fixture"},
    }
    assert isinstance(JobSubmission.model_validate(job).root, CaptureJob)
    with pytest.raises(ValidationError):
        JobSubmission.model_validate({**job, "queue": "interactive"})
    with pytest.raises(ValidationError):
        JobSubmission.model_validate({**job, "unknown": True})
