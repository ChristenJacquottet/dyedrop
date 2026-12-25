const tau = Math.PI * 2;
const clamp = (x) => Math.max(0, Math.min(1, x));
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const palette = [
  ["Poppy", "#FF5225"],
  ["Butter", "#FFCA4E"],
  ["Matcha", "#86AB72"],
  ["Lagoon", "#4098D6"],
  ["Iris", "#A085E9"],
  ["Carbon", "#323437"],
];
export const radioColors = palette.map(([name, swatch_hex]) => ({
  name,
  swatch_hex,
  id: name.toLowerCase(),
}));

// A point's first four entries are its center and footprint. The last three
// are deterministic offsets for pulling the surface apart in point view.
function cloud(count, colors) {
  return {
    count,
    points: new Float32Array(count * 7),
    paints: colors.map(() => new Uint8ClampedArray(count * 3)),
  };
}

function place(data, index, x, y, z, radius, rand) {
  const j = index * 7,
    p = data.points;
  p[j] = x;
  p[j + 1] = y;
  p[j + 2] = z;
  p[j + 3] = radius;
  const amount = 0.025 + 0.17 * rand() ** 4;
  p[j + 4] = (rand() - 0.5) * amount;
  p[j + 5] = (rand() - 0.5) * amount;
  p[j + 6] = (rand() - 0.5) * amount;
}

function randomSource() {
  let seed = 621;
  return () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}

// Only the two bundled degree-zero SPZ v2 models. Use their DDPL labels and
// baked lighting for the small preview. Studio handles full anisotropic splats.
export async function loadDemo(id) {
  const path = "/studio/demos/" + id + "/";
  const [spec, packed, labels] = await Promise.all([
    fetch(path + "product.json").then((r) => r.json()),
    fetch(path + "splat.spz").then((r) => r.arrayBuffer()),
    fetch(path + "parts.bin")
      .then((r) => r.arrayBuffer())
      .then((b) => new Uint8Array(b)),
  ]);
  const stream = new Blob([packed])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  const n = spec.gaussian_count;
  if (
    raw[4] !== 2 ||
    raw[12] !== 0 ||
    new DataView(raw.buffer).getUint32(8, true) !== n ||
    new DataView(labels.buffer).getUint32(6, true) !== n
  )
    throw new Error("Incompatible preview");
  const data = cloud(n, spec.colorways),
    rand = randomSource();
  const factor = id === "bottle" ? 1.4 : 1.45;
  const pos = (i) =>
    (((raw[i] | (raw[i + 1] << 8) | (raw[i + 2] << 16)) << 8) >> 8) /
    (1 << raw[13]);
  const channel = (i) =>
    Math.max(0, (raw[i] - 127.5) * (0.282095 / 0.15) + 127.5);
  const inks = spec.colorways.map((c) =>
    spec.parts.map((part) => {
      const tint = c.spec.parts[part.id]?.hex;
      return !part.locked && tint ? rgb(tint) : null;
    }),
  );
  // Estimate local relative illumination for every unlocked material.
  const light = new Float32Array(n),
    mean = spec.parts.map(() => 0);
  for (let i = 0; i < n; i++) {
    const j = 16 + i * 9,
      k = 16 + n * 10 + i * 3;
    const radius = Math.exp(raw[k + n * 3] / 16 - 10) * 2.04 * factor;
    place(
      data,
      i,
      pos(j) * factor,
      (pos(j + 3) - spec.up_axis.max / 2) * factor,
      pos(j + 6) * factor,
      radius,
      rand,
    );
    const r = channel(k),
      g = channel(k + 1),
      b = channel(k + 2);
    data.paints[0].set([r, g, b], i * 3);
    light[i] = Math.sqrt(0.24 * r * r + 0.65 * g * g + 0.11 * b * b);
    mean[labels[12 + i]] += light[i];
  }
  for (let i = 0; i < n; i++) {
    const part = labels[12 + i];
    const intensity = Math.min(
      2.3,
      (light[i] * spec.parts[part].gaussian_count) / Math.max(1, mean[part]),
    );
    for (let c = 1; c < inks.length; c++) {
      const tint = inks[c][part];
      for (let k = i * 3, j = 0; j < 3; j++, k++) {
        data.paints[c][k] = tint
          ? tint[j] * (0.14 + 0.79 * Math.min(1, intensity)) +
            Math.max(0, intensity - 1) * (60 + tint[j] * 0.2)
          : data.paints[0][k];
      }
    }
  }
  return { ...data, colors: spec.colorways };
}

export function radio() {
  const rand = randomSource(),
    inks = palette.map((c) => rgb(c[1]));
  const data = cloud(265000, palette);
  const charcoal = [30, 31, 31],
    ivory = [244, 239, 219],
    metal = [183, 185, 181],
    black = [10, 10, 11];
  let count = 0;
  function sample(x, y, z, r, base, exposure = 1, spec = 0) {
    place(data, count, x, y - 0.21, z, r, rand);
    const noise = 0.97 + rand() * 0.06;
    for (let c = 0; c < inks.length; c++) {
      const color = base || inks[c],
        dest = data.paints[c];
      for (let k = 0; k < 3; k++)
        dest[count * 3 + k] = color[k] * exposure * noise + spec;
    }
    count++;
  }

  // Sample the six faces of a rounded enclosure, with a baked softbox and
  // ambient occlusion at the joins between the shell and fittings.
  function box(x, y, z, w, h, d, bevel, ink, step = 0.014, shade = 1) {
    const b = [w / 2, h / 2, d / 2],
      v = [0, 0, 0],
      normal = [0, 0, 0];
    for (let axis = 0; axis < 3; axis++)
      for (let side of [-1, 1]) {
        const a = (axis + 1) % 3,
          c = (axis + 2) % 3;
        const nu = Math.ceil((2 * b[a]) / step),
          nv = Math.ceil((2 * b[c]) / step);
        for (let u = 0; u <= nu; u++)
          for (let t = 0; t <= nv; t++) {
            v[axis] = side * b[axis];
            v[a] = b[a] * ((2 * (u + 0.24 * (rand() - 0.5))) / nu - 1);
            v[c] = b[c] * ((2 * (t + 0.24 * (rand() - 0.5))) / nv - 1);
            let len = 0;
            for (let k = 0; k < 3; k++) {
              normal[k] =
                Math.sign(v[k]) * Math.max(0, Math.abs(v[k]) - b[k] + bevel);
              len += normal[k] ** 2;
            }
            len = Math.sqrt(len);
            for (let k = 0; k < 3; k++) {
              v[k] += normal[k] * (bevel / len - 1);
              normal[k] /= len;
            }
            const [nx, ny, nz] = normal;
            const X = x + v[0],
              Y = y + v[1],
              Z = z + v[2];
            const shine = Math.max(0, -0.28 * nx + 0.46 * ny + 0.84 * nz) ** 28;
            let e =
              0.67 + 0.3 * nz + 0.45 * ny - 0.19 * nx + 0.082 * Y - 0.034 * X;
            let spec = shine * 76 + Math.max(0, ny) * 15;
            if (w > 2.5 && nz > 0.9) {
              const shadow = (cx, cy, r) =>
                clamp(1 - (Math.hypot(X - cx, Y - cy) - r) * 6);
              e *=
                1 -
                0.56 * shadow(-0.49, -0.04, 0.591) -
                0.53 * shadow(0.78, 0.035, 0.265) -
                0.5 * shadow(0.53, -0.453, 0.118) -
                0.5 * shadow(1.03, -0.453, 0.118);
              e *=
                1 -
                0.43 *
                  clamp(
                    1 -
                      Math.hypot(
                        Math.max(0, Math.abs(X - 0.78) - 0.497),
                        Math.max(0, Math.abs(Y - 0.49) - 0.094),
                      ) *
                        11,
                  );
            }
            const seam = w > 2.5 && Math.abs(Z - 0.024) < 0.012;
            sample(
              X,
              Y,
              Z,
              step * 1.03,
              ink,
              Math.max(0.26, e) * shade * (seam ? 0.31 : 1),
              seam ? 0 : spec,
            );
          }
      }
  }
  box(0, 0, 0, 2.86, 1.58, 0.876, 0.168, null);
  for (const s of [-1, 1]) {
    box(1.08 * s, -0.816, 0.015, 0.295, 0.092, 0.56, 0.04, charcoal, 0.012);
    box(1.116 * s, 0.806, -0.008, 0.215, 0.075, 0.237, 0.031, metal, 0.011);
    box(1.116 * s, 1.01, -0.008, 0.128, 0.398, 0.148, 0.052, charcoal, 0.011);
  }
  // Bent carry handle and the five piano keys.
  box(0, 1.24, -0.008, 2.358, 0.144, 0.167, 0.068, charcoal, 0.01);
  for (const s of [-1, 1])
    for (let i = 0; i < 20; i++) {
      const angle = ((i / 19) * Math.PI) / 2;
      for (let j = 0; j < 40; j++) {
        const k = (j / 40) * tau,
          radius = 0.13 + 0.064 * Math.cos(k);
        sample(
          s * (0.986 + radius * Math.cos(angle)),
          1.11 + radius * Math.sin(angle),
          -0.008 + 0.078 * Math.sin(k),
          0.011,
          charcoal,
          0.9 + 0.6 * Math.sin(angle) * Math.cos(k),
          5,
        );
      }
    }
  for (let i = 0; i < 5; i++)
    box(
      0.18 + i * 0.18,
      0.813 + (i === 1 ? -0.025 : 0),
      0.187,
      0.153,
      0.125,
      0.253,
      0.024,
      i === 0 ? charcoal : ivory,
      0.009,
    );

  function disk(x, y, z, r, d, ink, finish, step = 0.01) {
    const rings = Math.ceil(r / step),
      layers = Math.ceil(d / step);
    for (let layer = -layers; layer <= rings; layer++) {
      const side = layer < 0,
        radius = side ? r : r * (1 - layer / rings);
      const samples = Math.max(1, Math.ceil((tau * radius) / step));
      for (let j = 0; j < samples; j++) {
        const a = ((j + rand() * 0.2) / samples) * tau,
          dx = radius * Math.cos(a),
          dy = radius * Math.sin(a);
        const ridges = Math.sin(a * 72);
        let e = side
          ? 0.73 + 0.54 * Math.sin(a) - 0.12 * Math.cos(a)
          : 0.91 + (0.06 * dy) / r;
        let spec = 0;
        if (finish === "chrome") {
          e = side
            ? 0.52 + 0.29 * Math.sin(a) + ridges * 0.125
            : 0.93 + 0.15 * Math.cos(4 * a);
          spec = side ? 32 * (0.5 + 0.5 * ridges) : 25 * Math.cos(8 * a);
        }
        if (finish === "grille") {
          e *= 0.77 + (0.4 * dy) / r;
          spec = 9 * (1 - radius / r);
        }
        if (layer === 0 || layer === 1)
          spec += 34 * clamp(0.45 + dy / r - (0.5 * dx) / r);
        sample(
          x + dx,
          y + dy,
          z + (side ? (layer / layers) * d : 0),
          step * 1.04,
          ink,
          Math.max(0.19, e),
          spec,
        );
      }
    }
  }
  disk(-0.51, 0, 0.48, 0.611, 0.05, charcoal);
  disk(-0.51, 0, 0.493, 0.588, 0.014, metal, "chrome", 0.009);
  disk(-0.51, 0, 0.525, 0.572, 0.036, charcoal, "grille", 0.008);
  // Perforated metal speaker with a fine highlight on the lower lip of each hole.
  for (let row = -16; row <= 16; row++)
    for (let col = -15; col <= 15; col++) {
      const x = (col + 0.5 * (row % 2)) * 0.038,
        y = row * 0.033;
      if (x * x + y * y > 0.542 ** 2) continue;
      sample(x - 0.51, y - 0.005, 0.527, 0.014, metal, 0.28);
      sample(x - 0.51, y, 0.531, 0.012, black, 0.32);
    }
  disk(0.757, 0.035, 0.466, 0.273, 0.04, black);
  disk(0.757, 0.035, 0.482, 0.251, 0.019, metal, "chrome");
  disk(0.757, 0.035, 0.615, 0.227, 0.136, metal, "chrome", 0.007);
  disk(0.757, 0.035, 0.62, 0.205, 0.007, ivory, "", 0.009);
  for (let i = 0; i < 33; i++) {
    const a = -0.68 + i * 0.141;
    const highlight = i % 4 === 0;
    for (let b = 0; b < (highlight ? 5 : 2); b++) {
      const radius = 0.303 + b * 0.008;
      sample(
        0.757 + radius * Math.cos(a),
        0.035 + radius * Math.sin(a),
        0.448,
        0.006,
        charcoal,
      );
    }
  }
  for (let i = 0; i < 12; i++)
    sample(0.757 - 0.005 * i, 0.035 + 0.015 * i, 0.628, 0.008, charcoal);
  for (let x of [0.51, 1.003]) {
    disk(x, -0.425, 0.47, 0.124, 0.039, black);
    disk(x, -0.425, 0.573, 0.103, 0.106, charcoal);
    disk(x, -0.425, 0.579, 0.09, 0.008, charcoal);
    for (let i = 0; i < 8; i++)
      sample(
        x + (x < 0.8 ? -0.005 : 0.005) * i,
        -0.425 + 0.009 * i,
        0.588,
        0.007,
        ivory,
      );
  }
  box(0.757, 0.537, 0.459, 1.033, 0.196, 0.077, 0.032, black, 0.009);
  box(0.757, 0.537, 0.499, 0.979, 0.151, 0.013, 0.006, charcoal, 0.008);
  for (let i = 0; i < 51; i++) {
    const height = i % 5 === 0 ? 10 : 4;
    for (let j = 0; j < height; j++)
      sample(0.315 + i * 0.0177, 0.492 + j * 0.008, 0.512, 0.006, ivory);
  }
  box(0.664, 0.54, 0.517, 0.015, 0.136, 0.014, 0.005, null, 0.006);
  box(-0.2, -0.017, -0.448, 1.545, 0.74, 0.048, 0.024, null, 0.016, 0.81);
  for (let i = 0; i < 10; i++)
    box(
      0.859,
      0.42 - i * 0.087,
      -0.452,
      0.558,
      0.032,
      0.022,
      0.01,
      charcoal,
      0.014,
    );
  data.count = count;
  return { ...data, colors: radioColors };
}

// Resolve Gaussian footprints in software, including on browsers without WebGL.
// A shallow depth penalty at each fringe lets adjacent points share a surface.
export function painter(canvas) {
  const ctx = canvas.getContext("2d");
  let depth, pixels;
  const falloff = Uint8ClampedArray.from(
    { length: 256 },
    (_, i) =>
      (255 * (Math.exp((-1.9 * i) / 255) - Math.exp(-1.9))) /
      (Math.exp(-1.9 * 0.65) - Math.exp(-1.9)),
  );
  return (data, yaw, pitch, color, explode = 0, draft = false) => {
    const w = canvas.width,
      h = canvas.height;
    if (!pixels || pixels.width !== w || pixels.height !== h) {
      pixels = ctx.createImageData(w, h);
      depth = new Float32Array(w * h);
    }
    pixels.data.fill(0);
    depth.fill(-10);
    const out = pixels.data,
      cs = Math.cos(yaw),
      sn = Math.sin(yaw);
    const cp = Math.cos(pitch),
      sp = Math.sin(pitch);
    const scale = Math.min(w / 3.48, h / 2.88);
    const points = data.points,
      paint = data.paints[color];
    const stride = draft && data.count > 90000 ? 3 : 1;
    for (let i = 0, j = 0; i < data.count; i += stride, j += 7 * stride) {
      if (explode > 0.98 && i % 3) continue;
      const x = points[j] + points[j + 4] * explode,
        y = points[j + 1] + points[j + 5] * explode,
        z = points[j + 2] + points[j + 6] * explode;
      const d = cs * z - sn * x,
        distance = cp * d + sp * y;
      const s = (scale * 8) / (8 - distance);
      const u = w * 0.5 + s * (cs * x + sn * z),
        v = h * 0.5 - s * (cp * y - sp * d);
      const r = Math.max(
        0.83,
        points[j + 3] * s * (stride === 3 ? 2.08 : 1) * (1 - 0.72 * explode),
      );

      const x1 = Math.max(0, Math.ceil(u - r)),
        x2 = Math.min(w - 1, Math.floor(u + r));
      const y1 = Math.max(0, Math.ceil(v - r)),
        y2 = Math.min(h - 1, Math.floor(v + r));
      const inv = 1 / (r * r);
      for (let ty = y1; ty <= y2; ty++) {
        const dy2 = (ty - v) * (ty - v);
        for (let tx = x1, k = ty * w + x1; tx <= x2; tx++, k++) {
          const rho = ((tx - u) * (tx - u) + dy2) * inv;
          if (rho >= 1) continue;
          const score = distance - 0.013 * rho;
          if (depth[k] > score) continue;
          depth[k] = score;
          const q = k * 4;
          out[q] = paint[i * 3];
          out[q + 1] = paint[i * 3 + 1];
          out[q + 2] = paint[i * 3 + 2];
          out[q + 3] = Math.max(out[q + 3], falloff[(rho * 255) | 0]);
        }
      }
    }
    ctx.putImageData(pixels, 0, 0);
  };
}
