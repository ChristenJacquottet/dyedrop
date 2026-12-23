"""Real ffmpeg checks for rotation, VFR, HDR and supported MOV ingest."""

import time
from pathlib import Path

from dyedrop_worker.reconstruction.files import command, write_json
from dyedrop_worker.reconstruction.frames import ingest

root = Path("/runs/video-input-checks")
root.mkdir(exist_ok=True)


def ffmpeg(*args):
    command(["ffmpeg", "-nostdin", "-v", "error", "-y", *args], timeout=600)


base = root / "base.mp4"
ffmpeg(
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=1280x720:rate=30",
    "-t",
    "15",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    str(base),
)
ffmpeg("-display_rotation", "90", "-i", str(base), "-c", "copy", str(root / "rotated.mp4"))
ffmpeg(
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=1280x720:rate=60",
    "-t",
    "15",
    "-vf",
    "select='if(lt(t,7.5),not(mod(n,2)),1)'",
    "-fps_mode",
    "vfr",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    str(root / "vfr.mp4"),
)
ffmpeg(
    "-i",
    str(base),
    "-vf",
    "format=yuv420p10le",
    "-c:v",
    "libx265",
    "-preset",
    "ultrafast",
    "-x265-params",
    "pools=4:frame-threads=2",
    "-color_trc",
    "smpte2084",
    "-color_primaries",
    "bt2020",
    "-colorspace",
    "bt2020nc",
    str(root / "hdr.mp4"),
)
ffmpeg(
    "-i",
    str(base),
    "-vf",
    "scale=3840:2160,format=yuv420p10le",
    "-c:v",
    "libx265",
    "-preset",
    "ultrafast",
    "-x265-params",
    "pools=4:frame-threads=2",
    "-color_trc",
    "smpte2084",
    "-color_primaries",
    "bt2020",
    "-colorspace",
    "bt2020nc",
    str(root / "hdr-4k.mp4"),
)
# This fixture tests the tagged PQ ingest branch, not HDR image-quality accuracy.
ffmpeg(
    "-i",
    str(base),
    "-c:v",
    "prores_ks",
    "-profile:v",
    "0",
    "-pix_fmt",
    "yuv422p10le",
    str(root / "prores.mov"),
)
results = {}
for name in ["rotated.mp4", "vfr.mp4", "hdr.mp4", "prores.mov", "hdr-4k.mp4"]:
    output = root / Path(name).stem
    output.mkdir(exist_ok=True)
    started = time.monotonic()
    metadata = ingest(root / name, output)
    seconds = time.monotonic() - started
    import json

    probe = json.loads(
        command(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_streams",
                "-show_format",
                "-of",
                "json",
                str(output / "video.mp4"),
            ]
        )
    )
    stream = probe["streams"][0]
    assert stream["avg_frame_rate"] == "30/1"
    assert abs(float(probe["format"]["duration"]) - 15) < 0.1
    assert stream["pix_fmt"] == "yuv420p"
    if name == "rotated.mp4":
        assert (stream["width"], stream["height"]) == (720, 1280)
    if name.startswith("hdr"):
        assert metadata["hdr"] and stream.get("color_transfer") not in {"smpte2084", "arib-std-b67"}
    if name == "hdr-4k.mp4":
        assert (stream["width"], stream["height"]) == (3840, 2160)
    results[name] = {"input": metadata, "output": stream, "ingest_seconds": seconds}
write_json(root / "results.json", results)
print("PASS: rotation, VFR-to-30fps, tagged PQ-to-SDR (including 4K), ProRes MOV ingest")
