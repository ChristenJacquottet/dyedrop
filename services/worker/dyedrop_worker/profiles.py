"""Quality profiles (SPEC.md §10.1). Numbers are estimates until measured in docs/BENCHMARKS.md."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Profile:
    name: str
    frames: int
    train_long_side_px: int
    iterations: int
    max_gaussians: int
    web_gaussians: int
    web_lite_gaussians: int


PROFILES: dict[str, Profile] = {
    p.name: p
    for p in (
        Profile("draft", 120, 1000, 7_000, 300_000, 300_000, 120_000),
        Profile("standard", 200, 1600, 30_000, 1_000_000, 500_000, 200_000),
        Profile("high", 260, 2000, 30_000, 2_000_000, 500_000, 200_000),
    )
}

# Used when a stage runs out of GPU memory: retry once on the next profile down.
DOWNGRADE: dict[str, str] = {"high": "standard", "standard": "draft"}
