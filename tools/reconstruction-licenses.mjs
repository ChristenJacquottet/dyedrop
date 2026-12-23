// Optional image inventory; kept separate from the fast CPU dependency scan.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run, watchDir } from './lib.mjs';
import { allowedExpression } from './licenses.mjs';

const image = 'dyedrop-reconstruction:m1';
const result = run('docker', [
  'run',
  '--rm',
  '--network',
  'none',
  '--entrypoint',
  '/app/.venv/bin/pip-licenses',
  image,
  '--with-system',
  '--format=json',
  '--with-license-file',
  '--no-license-path',
]);
if (!result.ok) throw Error(result.stderr);
// Exact versions normalized from retained upstream/installed texts; never a
// blanket exemption for unknown metadata or all packages from a vendor.
const reviewed = {
  'gsplat@1.5.3': 'Apache-2.0',
  'SAM-2@1.0': 'Apache-2.0',
  'antlr4-python3-runtime@4.9.3': 'BSD-3-Clause',
  'torchvision@0.23.0': 'BSD-3-Clause',
  'iopath@0.1.10': 'MIT',
  'tqdm@4.67.1': 'MIT AND MPL-2.0',
  'Jinja2@3.1.6': 'BSD-3-Clause',
  'pg8000@1.31.6': 'BSD-3-Clause',
  'python-dateutil@2.9.0.post0': 'Apache-2.0 AND BSD-3-Clause',
  'torch@2.8.0': 'BSD-3-Clause',
  'mpmath@1.3.0': 'BSD-3-Clause',
  'omegaconf@2.3.1': 'BSD-3-Clause',
  'sympy@1.14.0': 'BSD-3-Clause',
  'nvidia-nvtx-cu12@12.8.90': 'Apache-2.0',
};
const aliases = {
  'MIT License': 'MIT',
  'Apache Software License': 'Apache-2.0',
  'Mozilla Public License 2.0 (MPL 2.0)': 'MPL-2.0',
};
const nvidia = {
  'nvidia-cublas-cu12': '12.8.4.1',
  'nvidia-cuda-cupti-cu12': '12.8.90',
  'nvidia-cuda-nvrtc-cu12': '12.8.93',
  'nvidia-cuda-runtime-cu12': '12.8.90',
  'nvidia-cudnn-cu12': '9.10.2.21',
  'nvidia-cufft-cu12': '11.3.3.83',
  'nvidia-cufile-cu12': '1.13.1.3',
  'nvidia-curand-cu12': '10.3.9.90',
  'nvidia-cusolver-cu12': '11.7.3.90',
  'nvidia-cusparse-cu12': '12.5.8.93',
  'nvidia-cusparselt-cu12': '0.7.1',
  'nvidia-nccl-cu12': '2.27.3',
  'nvidia-nvjitlink-cu12': '12.8.93',
  'nvidia-nvtx-cu12': '12.8.90',
};
const extraNotice = run('docker', [
  'run',
  '--rm',
  '--network',
  'none',
  '--entrypoint',
  'cat',
  image,
  '/usr/share/dyedrop/notices/antlr-LICENSE.txt',
]);
if (!extraNotice.ok || !extraNotice.stdout.includes('BSD 3-clause'))
  throw Error('Missing retained ANTLR notice (upstream Python wheel omits it)');
// pip-licenses 5.5.5 misses this nested PEP 639 license path. Check the actual
// installed text, rather than treating MIT metadata alone as retained notice.
const mesonNotice = run('docker', [
  'run',
  '--rm',
  '--network',
  'none',
  '--entrypoint',
  'python',
  image,
  '-c',
  "import importlib.metadata as m; d=m.distribution('meson-python'); assert d.version=='0.18.0'; print(d.locate_file('meson_python-0.18.0.dist-info/licenses/LICENSES/MIT.txt').read_text())",
]);
if (!mesonNotice.ok || !mesonNotice.stdout.includes('Permission is hereby granted'))
  throw Error('Missing installed meson-python MIT notice');
const failures = [];
const inventory = JSON.parse(result.stdout).map((item) => {
  const key = `${item.Name}@${item.Version}`;
  const license = reviewed[key] || aliases[item.License] || item.License;
  const retained = (item.LicenseText && item.LicenseText !== 'UNKNOWN') || key === 'meson-python@0.18.0';
  const cuda = nvidia[item.Name] === item.Version && /NVIDIA/.test(item.LicenseText || '');
  if ((!retained && key !== 'antlr4-python3-runtime@4.9.3') || (!cuda && !allowedExpression(license)))
    failures.push({ key, license, retained });
  return { name: key, license, boundary: cuda ? 'NVIDIA server runtime terms' : 'application package' };
});
mkdirSync(watchDir(), { recursive: true });
writeFileSync(
  join(watchDir(), 'm1-license-inventory.json'),
  JSON.stringify(
    {
      date: new Date().toISOString(),
      image,
      inventory,
      failures,
      native:
        'COLMAP/ffmpeg/Blender separate executables; minimal source-built OpenCV; retained OS, compiler-runtime and CUDA notices. See docs/DEPENDENCIES.md.',
    },
    null,
    2,
  ),
);
if (failures.length) throw Error(JSON.stringify(failures));
const native = run(process.execPath, ['tools/reconstruction-native-check.mjs']);
if (!native.ok) throw Error(native.stderr);
process.stdout.write(native.stdout);
console.log(
  `Reconstruction license inventory passed (${inventory.length} installed packages; native boundaries documented separately)`,
);
