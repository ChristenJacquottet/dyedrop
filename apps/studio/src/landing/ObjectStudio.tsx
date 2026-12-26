import {
  ArrowClockwiseIcon,
  ArrowUpRightIcon,
  CheckIcon,
  CubeIcon,
  DotsNineIcon,
  type Icon,
  RadioIcon,
  SneakerIcon,
  UploadSimpleIcon,
  WineIcon,
  XIcon,
} from '@phosphor-icons/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type DemoSlug, IMPORT_HREF, studioHref } from '../links.js';
import type { PointCloud } from '../scene/pointCloud.js';
import { buildRadio } from '../scene/radio.js';
import './landing.css';
import { type LandingObject, OBJECTS, readSelection } from './objects.js';
import { createPainter, loadPreview } from './preview.js';
import { Turntable } from './Turntable.js';

const PLACEHOLDER_ICONS: Record<DemoSlug, Icon> = {
  radio: RadioIcon,
  sneaker: SneakerIcon,
  bottle: WineIcon,
};

/** Colors too pale for white marks, or for text on the page background. */
const PALE_COLORS = new Set(['volt', 'chalk', 'sand', 'butter', 'glacier']);

const MARK_HEIGHTS = [11, 18, 24, 29, 34, 29, 24, 18, 11];

const STEPS = [
  [
    'Film the object',
    'Move slowly around it in soft, even light. Keep the object still and cover every side.',
  ],
  [
    'Reconstruct a splat',
    'Use a Gaussian splat tool to turn the footage into a 3D scan. Export the scan as a .ply or .spz file.',
  ],
  [
    'Load it in Studio',
    'Drop the file into the viewer. Studio groups points by position and color. Review the groups and lock details you want to keep.',
  ],
  ['Try a colorway', 'Dye the selected groups, rotate the scan to check the finish, then export a video.'],
] as const;

function Brand() {
  return (
    <span className="ob-brand">
      <svg width="34" height="38" viewBox="0 0 34 38" aria-hidden="true">
        {MARK_HEIGHTS.map((height, i) => {
          const x = 1 + i * 3.64;
          return (
            <rect
              key={x}
              x={x}
              y={36 - height - (i - 4) ** 2 * 0.36}
              width="2.9"
              height={height}
              rx="1.45"
              fill="currentColor"
            />
          );
        })}
      </svg>
      DyeDrop
    </span>
  );
}

function Thumbnail({ data, item }: { data: PointCloud | undefined; item: LandingObject }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    if (data && ref.current) createPainter(ref.current)(data, item.yaw, item.pitch, item.tint);
  }, [data, item]);
  const Placeholder = PLACEHOLDER_ICONS[item.id];
  return data ? <canvas width="175" height="145" ref={ref} /> : <Placeholder size={30} />;
}

export function ObjectStudio() {
  /** `null` marks a demo whose preview failed to load. */
  const [models, setModels] = useState<Partial<Record<DemoSlug, PointCloud | null>>>(() => ({
    radio: buildRadio(),
  }));
  const [selection, setSelection] = useState(() => readSelection(window.history.state));
  const [points, setPoints] = useState(false);
  const guide = useRef<HTMLDialogElement>(null);

  // A restored selection waits on the radio until its own preview arrives.
  const wanted = OBJECTS[selection.object] as LandingObject;
  const active = models[wanted.id] ? selection.object : 0;
  const item = OBJECTS[active] as LandingObject;
  const data = models[item.id] ?? buildRadio();
  const tint = selection.colors[active] ?? item.tint;
  const color = data.colors[tint] ?? data.colors[0];

  useEffect(() => {
    let mounted = true;
    for (const { id } of OBJECTS) {
      if (id === 'radio') continue;
      loadPreview(id)
        .catch(() => null)
        .then((model) => {
          if (mounted) setModels((loaded) => ({ ...loaded, [id]: model }));
        });
    }
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    window.history.replaceState({ ...window.history.state, objectStudio: selection }, '');
  }, [selection]);

  if (!color) return null;
  const pale = PALE_COLORS.has(color.id);
  const accent = pale ? `color-mix(in srgb, ${color.swatch_hex} 62%, #262216)` : color.swatch_hex;

  return (
    <main className="objects-page" style={{ ['--ob-ink' as string]: accent }}>
      <header className="ob-top">
        <Brand />
        <nav>
          <button type="button" onClick={() => guide.current?.showModal()}>
            How it works
          </button>
          <a href={studioHref(item.id, color.id)} className="ob-studio">
            Open Studio <ArrowUpRightIcon weight="bold" size={17} />
          </a>
        </nav>
      </header>
      <div className="ob-grid">
        <div className="ob-intro">
          <div className="ob-tag">
            <CubeIcon weight="duotone" size={18} /> Gaussian splat studio
          </div>
          <h1>
            Any object.
            <br />
            <em>Any color.</em>
          </h1>
          <p>Recolor a 3D scan in your browser. Keep the texture, highlights, and shadows intact.</p>
          <div className="ob-act">
            <a href={IMPORT_HREF}>
              <UploadSimpleIcon weight="bold" size={20} />
              Open your splat
            </a>
            <span>.ply &nbsp; .spz</span>
          </div>
        </div>
        <section className="ob-stage" aria-label="Interactive 3D preview">
          <p className="ob-mobile-copy">Recolor a 3D scan in your browser.</p>
          <Turntable key={item.id} item={item} data={data} color={tint} points={points} />
          <div className="ob-help">
            <span>
              <ArrowClockwiseIcon weight="bold" size={16} /> Drag to rotate
            </span>
            <button type="button" onClick={() => setPoints(!points)} aria-pressed={points}>
              <DotsNineIcon weight="bold" size={18} />
              {points ? 'Show surface' : 'View splats'}
            </button>
          </div>
        </section>
        <fieldset className="ob-picker ob-items" aria-label="Choose an object">
          <div className="ob-label">
            Object <span>{item.name}</span>
          </div>
          <div className="ob-list">
            {OBJECTS.map((option, i) => {
              const model = models[option.id];
              if (model === null)
                return (
                  <a href={studioHref(option.id)} key={option.id}>
                    {option.name}
                    <ArrowUpRightIcon />
                  </a>
                );
              return (
                <button
                  type="button"
                  key={option.id}
                  disabled={!model}
                  aria-label={option.name}
                  title={option.name}
                  aria-pressed={active === i}
                  onClick={() => setSelection({ ...selection, object: i })}
                >
                  <Thumbnail data={model} item={option} />
                </button>
              );
            })}
          </div>
        </fieldset>
        <fieldset className="ob-picker ob-colors" aria-label="Choose a color">
          <div className="ob-label">
            Colorway <span aria-live="polite">{color.name}</span>
          </div>
          <div className="ob-list">
            {data.colors.map(({ id, name, swatch_hex }, i) => (
              <button
                type="button"
                key={id}
                title={name}
                aria-label={name}
                aria-pressed={i === tint}
                style={{ ['--ob-swatch' as string]: swatch_hex }}
                onClick={() =>
                  setSelection({
                    object: active,
                    colors: selection.colors.map((choice, j) => (j === active ? i : choice)),
                  })
                }
              >
                {i === tint && <CheckIcon size={21} weight="bold" color={pale ? '#222' : 'white'} />}
              </button>
            ))}
          </div>
        </fieldset>
      </div>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Escape and the Close button cover the keyboard. */}
      <dialog
        ref={guide}
        className="ob-guide"
        aria-labelledby="ob-guide-title"
        onClick={(event) => {
          if (event.target === guide.current) guide.current.close();
        }}
      >
        <article>
          <button
            type="button"
            className="ob-close"
            aria-label="Close"
            onClick={() => guide.current?.close()}
          >
            <XIcon size={24} />
          </button>
          <h2 id="ob-guide-title">How it works</h2>
          {STEPS.map(([title, detail], i) => (
            <div key={title}>
              <b>0{i + 1}</b>
              <section>
                <strong>{title}</strong>
                <p>{detail}</p>
              </section>
            </div>
          ))}
          <p className="ob-note">
            Already have a splat? Skip to step 3. Or open Studio with the radio, bottle or sneaker and the
            color you chose here.
          </p>
          <div className="ob-act">
            <a href={IMPORT_HREF}>
              Open your splat <ArrowUpRightIcon />
            </a>
          </div>
        </article>
      </dialog>
    </main>
  );
}
