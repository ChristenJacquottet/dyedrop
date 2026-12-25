import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  ArrowClockwise,
  DotsNine,
  UploadSimple,
  X,
  Check,
  Cube,
  Radio,
  Sneaker,
  Wine,
} from "@phosphor-icons/react";
import "@fontsource-variable/instrument-sans";
import "@fontsource/instrument-serif/latin-400-italic.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import { useReducedMotion } from "./useReducedMotion";
import { loadDemo, painter, radio } from "./objectsCloud";
import "./objects.css";

const items = [
  {
    id: "radio",
    name: "Pocket radio",
    yaw: -0.54,
    pitch: 0.23,
    tint: 0,
    icon: Radio,
  },
  {
    id: "sneaker",
    name: "Trail Runner",
    yaw: -0.42,
    pitch: 0.29,
    tint: 4,
    icon: Sneaker,
  },
  {
    id: "bottle",
    name: "Studio Matte Bottle",
    yaw: -0.24,
    pitch: 0.17,
    tint: 2,
    icon: Wine,
  },
];
let defaultRadio;
const studio = "/studio/index.html";
const ownFile = studio + "?import=1";

function Brand() {
  return (
    <span className="ob-brand">
      <svg width="34" height="38" viewBox="0 0 34 38" aria-hidden="true">
        {Array.from({ length: 9 }, (_, i) => {
          const height = [11, 18, 24, 29, 34, 29, 24, 18, 11][i];
          return (
            <rect
              key={i}
              x={1 + i * 3.64}
              y={36 - height - Math.pow(Math.abs(i - 4), 2) * 0.36}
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

function Thumbnail({ data, item }) {
  const ref = useRef();
  useLayoutEffect(() => {
    if (data) painter(ref.current)(data, item.yaw, item.pitch, item.tint);
  }, [data, item]);
  const Icon = item.icon;
  return data ? (
    <canvas width="175" height="145" ref={ref} aria-hidden="true" />
  ) : (
    <Icon size={30} />
  );
}

function Turntable({ item, data, color, points }) {
  const canvas = useRef(),
    cover = useRef(),
    view = useRef();
  const reduced = useReducedMotion();
  useLayoutEffect(() => {
    const surface = canvas.current,
      overlay = cover.current;
    const draw = painter(surface);
    let yaw = item.yaw,
      pitch = item.pitch,
      drag,
      frame = 0;
    let tint = color,
      separated = points;
    function render(draft = false) {
      const size = Math.max(
        290,
        Math.min(
          draft ? 496 : 1050,
          Math.round(surface.clientWidth * (draft ? 0.88 : 1.62)),
        ),
      );
      if (surface.width !== size) {
        surface.width = size;
        surface.height = Math.round((size * 2.88) / 3.48);
      }
      draw(data, yaw, pitch, tint, +separated, draft);
    }
    const resize = new ResizeObserver(() => {
      if (!drag) render();
    });
    resize.observe(surface);
    function stopAnimation() {
      overlay.getAnimations().forEach((anim) => anim.cancel());
    }
    function move(event) {
      if (!drag || drag.id !== event.pointerId) return;
      yaw = drag.yaw + ((event.clientX - drag.x) / surface.clientWidth) * 5.5;
      pitch = Math.min(
        1.2,
        Math.max(-1.2, drag.pitch + (event.clientY - drag.y) * 0.008),
      );
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          render(true);
        });
    }
    function start(event) {
      if (event.button !== 0 || drag) return;
      stopAnimation();
      surface.setPointerCapture(event.pointerId);
      drag = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        yaw,
        pitch,
      };
    }
    function stop(event) {
      if (event.pointerId !== drag?.id) return;
      drag = null;
      cancelAnimationFrame(frame);
      frame = 0;
      render();
    }
    function keys(event) {
      if (
        !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home"].includes(
          event.key,
        )
      )
        return;
      event.preventDefault();
      stopAnimation();
      if (event.key === "Home") {
        yaw = item.yaw;
        pitch = item.pitch;
      } else {
        yaw +=
          (event.key === "ArrowLeft"
            ? -1
            : event.key === "ArrowRight"
              ? 1
              : 0) * 0.3;
        pitch = Math.max(
          -1.2,
          Math.min(
            1.2,
            pitch +
              (event.key === "ArrowUp"
                ? -0.15
                : event.key === "ArrowDown"
                  ? 0.15
                  : 0),
          ),
        );
      }
      render();
    }
    view.current = (next, split) => {
      if (tint === next && separated === split) return;
      stopAnimation();
      if (!reduced && surface.width && split === separated) {
        overlay.width = surface.width;
        overlay.height = surface.height;
        overlay.getContext("2d").drawImage(surface, 0, 0);
        overlay.animate(
          [
            {
              clipPath: "polygon(0 0,100% 0,100% 100%,50% 120%,0 100%)",
              opacity: 1,
            },
            {
              clipPath: "polygon(0 0,100% 0,100% 42%,50% 55%,0 60%)",
              opacity: 1,
              offset: 0.49,
            },
            {
              clipPath: "polygon(0 0,100% 0,100% 0%,50% -10%,0 0%)",
              opacity: 1,
            },
          ],
          { duration: 640, easing: "cubic-bezier(.37,0,.17,1)" },
        );
      }
      tint = next;
      separated = split;
      render();
    };
    const events = {
      pointerdown: start,
      pointermove: move,
      lostpointercapture: stop,
      keydown: keys,
    };
    for (const [name, handler] of Object.entries(events))
      surface.addEventListener(name, handler);
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
      stopAnimation();
      for (const [name, handler] of Object.entries(events))
        surface.removeEventListener(name, handler);
    };
  }, [item, data, reduced]);
  useLayoutEffect(() => {
    view.current?.(color, points);
  }, [color, points]);
  return (
    <div className={"ob-model ob-" + item.id}>
      <canvas
        className="ob-main"
        ref={canvas}
        tabIndex="0"
        role="img"
        aria-label={
          item.name +
          " in " +
          data.colors[color].name +
          ". Drag or use the arrow keys to rotate. Home resets the angle."
        }
      />
      <canvas className="ob-cover" ref={cover} aria-hidden="true" />
    </div>
  );
}

const steps = [
  [
    "Film the object",
    "Move slowly around it in soft, even light. Keep the object still and cover every side.",
  ],
  [
    "Reconstruct a splat",
    "Use a Gaussian splat tool to turn the footage into a 3D scan. Export the scan as a .ply or .spz file.",
  ],
  [
    "Load it in Studio",
    "Drop the file into the viewer. Studio groups points by position and color. Review the groups and lock details you want to keep.",
  ],
  [
    "Try a colorway",
    "Dye the selected groups, rotate the scan to check the finish, then export a video.",
  ],
];

export default function Objects() {
  const [models, setModels] = useState(() => ({
    radio: (defaultRadio ??= radio()),
  }));
  const [active, setActive] = useState(0);
  const [choices, setChoices] = useState(() => items.map((i) => i.tint));
  const [points, setPoints] = useState(false);
  const guide = useRef();
  const item = items[active],
    data = models[item.id],
    tint = choices[active],
    color = data.colors[tint];
  const demo = studio + "?product=" + item.id + "&c=" + color.id + "&objects=1";
  useEffect(() => {
    let mounted = true;
    const fetchTimer = setTimeout(() => {
      for (const { id } of items.slice(1)) {
        loadDemo(id)
          .then((model) => {
            if (mounted) setModels((prev) => ({ ...prev, [id]: model }));
          })
          .catch(() => {
            if (mounted) setModels((prev) => ({ ...prev, [id]: false }));
          });
      }
    }, 0);
    return () => {
      mounted = false;
      clearTimeout(fetchTimer);
    };
  }, []);
  const lightInk = ["volt", "chalk", "sand", "butter", "glacier"].includes(
    color.id,
  );
  const accent = lightInk
    ? "color-mix(in srgb, " + color.swatch_hex + " 62%, #262216)"
    : color.swatch_hex;
  return (
    <main
      className="objects-page"
      style={{ "--ob-ink": accent, "--ob-tone": color.swatch_hex }}
    >
      <header className="ob-top">
        <Brand />
        <nav>
          <button onClick={() => guide.current.showModal()}>
            How it works
          </button>
          <a href={demo} className="ob-studio">
            Open Studio <ArrowUpRight weight="bold" size={17} />
          </a>
        </nav>
      </header>
      <div className="ob-grid">
        <div className="ob-intro">
          <div className="ob-tag">
            <Cube weight="duotone" size={18} /> Gaussian splat studio
          </div>
          <h1>
            Any object.
            <br />
            <em>Any color.</em>
          </h1>
          <p>
            Recolor a 3D scan in your browser. Keep the texture, highlights, and
            shadows intact.
          </p>
          <div className="ob-act">
            <a href={ownFile}>
              <UploadSimple weight="bold" size={20} />
              Open your splat
            </a>
            <span>.ply &nbsp; .spz</span>
          </div>
        </div>
        <section className="ob-stage" aria-label="Interactive 3D preview">
          <p className="ob-mobile-copy">Recolor a 3D scan in your browser.</p>
          <Turntable
            key={item.id}
            item={item}
            data={data}
            color={tint}
            points={points}
          />
          <div className="ob-help">
            <span>
              <ArrowClockwise weight="bold" size={16} /> Drag to rotate
            </span>
            <button onClick={() => setPoints(!points)} aria-pressed={points}>
              <DotsNine weight="bold" size={18} />
              {points ? "Show surface" : "View splats"}
            </button>
          </div>
        </section>
        <div
          className="ob-picker ob-items"
          role="group"
          aria-label="Choose an object"
        >
          <div className="ob-label">
            Object <span>{item.name}</span>
          </div>
          <div className="ob-list">
            {items.map((option, i) => {
              const model = models[option.id];
              if (model === false)
                return (
                  <a href={studio + "?product=" + option.id} key={option.id}>
                    {option.name}
                    <ArrowUpRight />
                  </a>
                );
              return (
                <button
                  key={option.id}
                  disabled={!model}
                  aria-label={option.name}
                  title={option.name}
                  aria-pressed={active === i}
                  onClick={() => setActive(i)}
                >
                  <Thumbnail data={model} item={option} />
                </button>
              );
            })}
          </div>
        </div>
        <div
          className="ob-picker ob-colors"
          role="group"
          aria-label="Choose a color"
        >
          <div className="ob-label">
            Colorway <span aria-live="polite">{color.name}</span>
          </div>
          <div className="ob-list">
            {data.colors.map(({ id, name, swatch_hex }, i) => (
              <button
                key={id}
                title={name}
                aria-label={name}
                aria-pressed={i === tint}
                style={{ "--ob-swatch": swatch_hex }}
                onClick={() =>
                  setChoices(
                    choices.map((choice, j) => (active === j ? i : choice)),
                  )
                }
              >
                {i === tint && (
                  <Check
                    size={21}
                    weight="bold"
                    color={lightInk ? "#222" : "white"}
                  />
                )}
              </button>
            ))}
          </div>
        </div>
      </div>
      <dialog
        ref={guide}
        className="ob-guide"
        aria-labelledby="ob-guide-title"
        onClick={(e) => {
          if (e.target === guide.current) guide.current.close();
        }}
      >
        <article>
          <button
            className="ob-close"
            aria-label="Close"
            onClick={() => guide.current.close()}
          >
            <X size={24} />
          </button>
          <h2 id="ob-guide-title">How it works</h2>
          {steps.map(([title, detail], i) => (
            <div key={title}>
              <b>0{i + 1}</b>
              <section>
                <strong>{title}</strong>
                <p>{detail}</p>
              </section>
            </div>
          ))}
          <p className="ob-note">
            Already have a splat? Skip to step 3. Or open Studio with the
            radio, bottle or sneaker and the color you chose here.
          </p>
          <div className="ob-act">
            <a href={ownFile}>
              Open your splat <ArrowUpRight />
            </a>
          </div>
        </article>
      </dialog>
    </main>
  );
}
