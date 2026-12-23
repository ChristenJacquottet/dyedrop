import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run, watchDir } from './lib.mjs';

const program = `
import cv2, pathlib, subprocess, json, hashlib
import torchvision
import numpy as np
import importlib.util
import importlib.metadata
from torchmetrics.image.lpip import LearnedPerceptualImagePatchSimilarity
tools = {name:importlib.metadata.version(name) for name in ['meson','meson-python','Cython','build']}
assert tools == {'meson':'1.9.1','meson-python':'0.18.0','Cython':'3.1.5','build':'1.3.0'}
patchelf = subprocess.check_output(['patchelf','--version'],text=True).strip()
assert importlib.util.find_spec('scipy') is None
assert np.allclose(np.linalg.svd(np.eye(3))[1],1)
maps = pathlib.Path('/proc/self/maps').read_text()
for forbidden in ['libquadmath', 'libavcodec', 'libavformat', 'libcholmod', 'libceres']:
    if forbidden in maps:
        raise RuntimeError(f'Forbidden in-process numerical/media runtime: {forbidden}')
roots = [pathlib.Path(cv2.__file__).parent, pathlib.Path(torchvision.__file__).parent]
binaries = [f for root in roots for f in root.rglob('*.so')]
links = {str(f): subprocess.check_output(['ldd',str(f)],text=True) for f in binaries}
for name, output in links.items():
    for forbidden in ['libavcodec','libavformat','libswscale','libgstreamer','libcholmod','libceres']:
        if forbidden in output:
            raise RuntimeError(f'Forbidden in-process native dependency {forbidden}: {name}')
print(json.dumps({'opencv':cv2.__version__,'opencv_build':cv2.getBuildInformation(),
                 'numpy_build':np.__config__.CONFIG,'process_maps':maps,'build_tools':tools,'patchelf':patchelf,
                 'linked_libraries':links,'binary_sha256':{str(f):hashlib.sha256(f.read_bytes()).hexdigest() for f in binaries}},indent=2))
`;
const result = run('docker', [
  'run',
  '--rm',
  '--network',
  'none',
  '--entrypoint',
  'python',
  'dyedrop-reconstruction:m1',
  '-c',
  program,
]);
if (!result.ok) throw Error(result.stderr);
writeFileSync(join(watchDir(), 'm1-native-inventory.json'), result.stdout);
const report = JSON.parse(result.stdout);
if (/FFMPEG:\s+YES|GStreamer:\s+YES|Intel IPP:\s+\d|LAPACK:\s+YES/.test(report.opencv_build))
  throw Error('Unexpected OpenCV optional native integration');
console.log(
  `Native boundary check passed (${Object.keys(report.linked_libraries).length} OpenCV/torchvision binaries; retained notices still required)`,
);
