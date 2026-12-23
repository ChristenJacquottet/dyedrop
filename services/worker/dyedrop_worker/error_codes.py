# Generated from packages/schemas by `just codegen`. Do not edit.

ERROR_CODES: dict[str, dict[str, str | None]] = {
    "E_VIDEO_INVALID": {
        "message": "This file isn't a video we can read. Use an MP4 or MOV from your phone camera.",
        "guide": "format",
    },
    "E_VIDEO_TOO_SHORT": {
        "message": "Videos need to be between 15 seconds and 3 minutes.",
        "guide": "length",
    },
    "E_VIDEO_TOO_LONG": {
        "message": "Videos need to be between 15 seconds and 3 minutes.",
        "guide": "length",
    },
    "E_VIDEO_LOW_RES": {
        "message": "This video is too small. Film at 1080p or 4K.",
        "guide": "format",
    },
    "E_TOO_BLURRY": {
        "message": "Most frames are blurry. Move slower and keep the product in focus.",
        "guide": "motion",
    },
    "E_MASK_FAILED": {
        "message": "We couldn't find one clear product. Film a single product filling about half the frame.",
        "guide": "framing",
    },
    "E_SFM_LOW_REGISTRATION": {
        "message": "We couldn't recover enough stable views. Film two slow circles at different heights and keep the product and a patterned surface in view.",
        "guide": "motion",
    },
    "E_SFM_DISCONNECTED": {
        "message": "Your video has a jump in it. Film in one continuous loop without cutting.",
        "guide": "motion",
    },
    "E_TRAIN_DIVERGED": {
        "message": "We couldn't build a clean model from this video. Film a full circle in even light and keep the product in view.",
        "guide": "light",
    },
    "E_SPLAT_INVALID": {
        "message": "This file isn't a 3D scan we can read. Use a .ply, .spz or .splat file.",
        "guide": "import",
    },
    "E_WORKER_LOST": {
        "message": "Processing stopped unexpectedly. Start it again.",
        "guide": None,
    },
    "E_INTERNAL": {
        "message": "Something went wrong on our side.",
        "guide": None,
    },
    "W_COVERAGE_BACK": {
        "message": "Some sides have limited views. Film a full circle around the product for more angles.",
        "guide": "coverage",
    },
    "W_COVERAGE_TOP": {
        "message": "The top has limited views. Film a second circle from higher up to show it.",
        "guide": "coverage",
    },
    "W_MAT_SCALE_UNAVAILABLE": {
        "message": "We couldn't measure the product's real-world size. For scale, place the printed Dyedrop mat on the same surface and keep at least two full markers in view as you circle.",
        "guide": "mat",
    },
    "W_SFM_LOW_REGISTRATION": {
        "message": "Some frames couldn't be placed. Check the preview for missing angles.",
        "guide": "coverage",
    },
    "W_SHINY": {
        "message": "Shiny surfaces may look patchy from some angles.",
        "guide": "material",
    },
    "W_BIG_LIGHTNESS_JUMP": {
        "message": "Big jumps from dark to light can look flat. Check the preview from a few angles.",
        "guide": None,
    },
}
