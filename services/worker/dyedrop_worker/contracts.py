# Generated from packages/schemas by `just codegen`. Do not edit.

from __future__ import annotations

from enum import StrEnum
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, RootModel


class DyedropContracts(RootModel[Any]):
    root: Annotated[
        Any,
        Field(
            description='Every document that crosses a boundary between the studio, the worker, the bench and the watch page. Edit here, then run `just codegen`.',
            title='Dyedrop contracts',
        ),
    ]


class Lightness(StrEnum):
    match = 'match'
    keep = 'keep'


class PartEdit(BaseModel):
    model_config = ConfigDict(
        extra='forbid',
    )
    hex: Annotated[str, Field(pattern='^#[0-9A-Fa-f]{6}$')]
    lightness: Annotated[
        Lightness | None,
        Field(
            description="match: take the target's lightness and keep shading. keep: change hue and chroma only."
        ),
    ] = Lightness.match


class ColorwaySpec(BaseModel):
    model_config = ConfigDict(
        extra='forbid',
    )
    version: Literal[1]
    parts: dict[str, PartEdit]


class Colorway(BaseModel):
    model_config = ConfigDict(
        extra='forbid',
    )
    id: Annotated[str, Field(min_length=1)]
    name: Annotated[str, Field(max_length=40, min_length=1)]
    is_original: bool
    is_concept: bool
    spec: ColorwaySpec
    swatch_hex: Annotated[str, Field(pattern='^#[0-9A-Fa-f]{6}$')]


class Source(StrEnum):
    auto = 'auto'
    user = 'user'


class ScenePart(BaseModel):
    model_config = ConfigDict(
        extra='forbid',
    )
    id: Annotated[str, Field(min_length=1)]
    label: Annotated[
        int,
        Field(
            description='Index into the per-Gaussian label array. 0 is Body.',
            ge=0,
            le=255,
        ),
    ]
    name: Annotated[str, Field(max_length=40, min_length=1)]
    locked: bool
    source: Source | None = Source.auto
    ref_oklab: Annotated[
        list[float],
        Field(description='Reference color, SPEC §11.3.', max_length=3, min_length=3),
    ]
    gaussian_count: Annotated[int, Field(ge=0)]


class Category(StrEnum):
    footwear = 'footwear'
    bag = 'bag'
    apparel_accessory = 'apparel_accessory'
    drinkware = 'drinkware'
    homeware = 'homeware'
    electronics_accessory = 'electronics_accessory'
    other = 'other'


class Files(BaseModel):
    model_config = ConfigDict(
        extra='forbid',
    )
    splat: Annotated[str, Field(description='Full or desktop splat (.spz or .ply).')]
    splat_lite: Annotated[str | None, Field(description='Mobile splat.')] = None
    parts: Annotated[str, Field(description='DDPL part labels for `splat`.')]
    parts_lite: str | None = None
    thumbnail: str | None = None


class UpAxis(BaseModel):
    model_config = ConfigDict(
        extra='forbid',
    )
    min: float
    max: float


class Coverage(BaseModel):
    model_config = ConfigDict(
        extra='forbid',
    )
    azimuth_deg: Annotated[float | None, Field(ge=0.0, le=360.0)] = None
    elevation_min_deg: float | None = None
    elevation_max_deg: float | None = None


class Warning(RootModel[str]):
    root: Annotated[str, Field(pattern='^W_[A-Z_]+$')]


class Product(BaseModel):
    model_config = ConfigDict(
        extra='forbid',
    )
    version: Literal[1]
    name: Annotated[str, Field(max_length=80, min_length=1)]
    category: Category
    gaussian_count: Annotated[int, Field(ge=1)]
    files: Files
    up_axis: Annotated[
        UpAxis | None,
        Field(
            description='Height range of the product along +y in splat units, for the dye sweep.'
        ),
    ] = None
    coverage: Annotated[
        Coverage | None,
        Field(
            description='Camera angles the capture covered, in degrees (SPEC §10.2.5).'
        ),
    ] = None
    warnings: list[Warning] | None = None
    parts: list[ScenePart]
    colorways: Annotated[list[Colorway], Field(min_length=1)]


class Kind(StrEnum):
    video = 'video'
    stills = 'stills'


class Preset(StrEnum):
    turntable = 'turntable'
    hero_push = 'hero_push'
    swoop = 'swoop'
    dye_cycle = 'dye_cycle'
    grid = 'grid'
    stills = 'stills'


class Aspect(StrEnum):
    field_9_16 = '9:16'
    field_1_1 = '1:1'
    field_4_5 = '4:5'
    field_16_9 = '16:9'


class Type(StrEnum):
    solid = 'solid'
    gradient = 'gradient'
    studio = 'studio'
    transparent = 'transparent'


class Color(RootModel[str]):
    root: Annotated[str, Field(pattern='^#[0-9A-Fa-f]{6}$')]


class Background(BaseModel):
    model_config = ConfigDict(
        extra='forbid',
    )
    type: Type
    auto_from_colorway: bool | None = True
    colors: Annotated[list[Color] | None, Field(max_length=2)] = None


class Resolution(StrEnum):
    field_720p = '720p'
    field_1080p = '1080p'
    field_4k = '4k'


class RenderSpec(BaseModel):
    model_config = ConfigDict(
        extra='forbid',
    )
    version: Literal[1]
    kind: Kind
    preset: Preset
    aspect: Aspect
    colorway_ids: Annotated[list[str], Field(max_length=9, min_length=1)]
    background: Background
    shadow: bool | None = True
    resolution: Resolution


class Kind1(StrEnum):
    start = 'start'
    progress = 'progress'
    metric = 'metric'
    artifact = 'artifact'
    question = 'question'
    blocked = 'blocked'
    resolved = 'resolved'
    done = 'done'
    check = 'check'


class WatchEvent(BaseModel):
    model_config = ConfigDict(
        extra='forbid',
    )
    ts: AwareDatetime
    task: Annotated[
        str, Field(description='Task id such as s-01, or `-` for repo-wide tools.')
    ]
    kind: Kind1
    msg: Annotated[str | None, Field(max_length=2000)] = None
    run: Annotated[
        str | None,
        Field(description='Name of a training or benchmark run (kind metric).'),
    ] = None
    step: float | None = None
    values: dict[str, float] | None = None
    path: Annotated[
        str | None, Field(description='Artifact path relative to .watch/artifacts/.')
    ] = None
    ok: Annotated[bool | None, Field(description='Result of a check (kind check).')] = (
        None
    )
    sample: Annotated[
        bool | None,
        Field(
            description='Sample records must be excluded from measured charts and acceptance evidence.'
        ),
    ] = False


class QualityProfile(StrEnum):
    draft = 'draft'
    standard = 'standard'
    high = 'high'


class ProcessCapturePayload(BaseModel):
    model_config = ConfigDict(
        extra='forbid',
    )
    video_key: Annotated[str, Field(min_length=1)]
    profile: QualityProfile


class View(BaseModel):
    model_config = ConfigDict(
        extra='forbid',
    )
    matrix_world: Annotated[list[float], Field(max_length=16, min_length=16)]
    projection_matrix: Annotated[list[float], Field(max_length=16, min_length=16)]


class Point(BaseModel):
    model_config = ConfigDict(
        extra='forbid',
    )
    x: Annotated[float, Field(ge=0.0, le=1.0)]
    y: Annotated[float, Field(ge=0.0, le=1.0)]
    positive: bool


class Mode(StrEnum):
    new = 'new'
    add = 'add'
    subtract = 'subtract'


class SegmentPayload(BaseModel):
    model_config = ConfigDict(
        extra='forbid',
    )
    view: Annotated[View, Field(title='CameraView')]
    points: Annotated[list[Point], Field(min_length=1)]
    mode: Mode
    part_id: UUID | None = None


class RenderPayload(BaseModel):
    model_config = ConfigDict(
        extra='forbid',
    )
    render_id: UUID
    spec: RenderSpec


class PublishPayload(BaseModel):
    model_config = ConfigDict(
        extra='forbid',
    )
    drop_id: UUID


class CaptureJob(BaseModel):
    model_config = ConfigDict(
        extra='forbid',
    )
    type: Literal['process_capture']
    queue: Literal['batch']
    required_profile: QualityProfile
    payload: ProcessCapturePayload


class SegmentJob(BaseModel):
    model_config = ConfigDict(
        extra='forbid',
    )
    type: Literal['segment_part']
    queue: Literal['interactive']
    required_profile: QualityProfile
    payload: SegmentPayload


class RenderJob(BaseModel):
    model_config = ConfigDict(
        extra='forbid',
    )
    type: Literal['render']
    queue: Literal['batch']
    required_profile: QualityProfile
    payload: RenderPayload


class PublishJob(BaseModel):
    model_config = ConfigDict(
        extra='forbid',
    )
    type: Literal['publish']
    queue: Literal['batch']
    required_profile: QualityProfile
    payload: PublishPayload


class JobSubmission(RootModel[CaptureJob | SegmentJob | RenderJob | PublishJob]):
    root: Annotated[
        CaptureJob | SegmentJob | RenderJob | PublishJob,
        Field(
            description='Validate profile agreement for capture and source-model compatibility at enqueue as well as this structural union.',
            title='JobSubmission',
        ),
    ]
