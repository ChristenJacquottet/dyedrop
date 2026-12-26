import { useLayoutEffect, useRef } from 'react';
import type { PointCloud } from '../scene/pointCloud.js';
import { useReducedMotion } from '../useReducedMotion.js';
import type { LandingObject } from './objects.js';
import { createPainter } from './preview.js';

const MAX_PITCH = 1.2;
const clampPitch = (pitch: number) => Math.min(MAX_PITCH, Math.max(-MAX_PITCH, pitch));

const KEY_TURNS: Record<string, { yaw: number; pitch: number }> = {
  ArrowLeft: { yaw: -0.3, pitch: 0 },
  ArrowRight: { yaw: 0.3, pitch: 0 },
  ArrowUp: { yaw: 0, pitch: -0.15 },
  ArrowDown: { yaw: 0, pitch: 0.15 },
};

/** The old color drains upward off the new one. */
const DYE_WIPE: Keyframe[] = [
  { clipPath: 'polygon(0 0,100% 0,100% 100%,50% 120%,0 100%)', opacity: 1 },
  { clipPath: 'polygon(0 0,100% 0,100% 42%,50% 55%,0 60%)', opacity: 1, offset: 0.49 },
  { clipPath: 'polygon(0 0,100% 0,100% 0%,50% -10%,0 0%)', opacity: 1 },
];

interface Look {
  color: number;
  points: boolean;
}

interface TurntableProps extends Look {
  item: LandingObject;
  data: PointCloud;
}

export function Turntable({ item, data, color, points }: TurntableProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const coverRef = useRef<HTMLCanvasElement>(null);
  const lookRef = useRef<Look>({ color, points });
  const showRef = useRef<((next: Look) => void) | null>(null);
  const reduced = useReducedMotion();

  useLayoutEffect(() => {
    const surface = canvasRef.current as HTMLCanvasElement;
    const cover = coverRef.current as HTMLCanvasElement;
    const draw = createPainter(surface);
    let { yaw, pitch } = item;
    let drag: { id: number; x: number; y: number; yaw: number; pitch: number } | null = null;
    let frame = 0;

    function render(draft = false) {
      const wanted = Math.round(surface.clientWidth * (draft ? 0.88 : 1.62));
      const size = Math.max(290, Math.min(draft ? 496 : 1050, wanted));
      if (surface.width !== size) {
        surface.width = size;
        surface.height = Math.round((size * 2.88) / 3.48);
      }
      draw(data, yaw, pitch, lookRef.current.color, lookRef.current.points ? 1 : 0, draft);
    }

    const resize = new ResizeObserver(() => {
      if (!drag) render();
    });
    resize.observe(surface);

    function stopAnimation() {
      for (const animation of cover.getAnimations()) animation.cancel();
    }

    function start(event: PointerEvent) {
      if (event.button !== 0 || drag) return;
      stopAnimation();
      surface.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, yaw, pitch };
    }

    function move(event: PointerEvent) {
      if (drag?.id !== event.pointerId) return;
      yaw = drag.yaw + ((event.clientX - drag.x) / surface.clientWidth) * 5.5;
      pitch = clampPitch(drag.pitch + (event.clientY - drag.y) * 0.008);
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        render(true);
      });
    }

    function stop(event: PointerEvent) {
      if (event.pointerId !== drag?.id) return;
      drag = null;
      cancelAnimationFrame(frame);
      frame = 0;
      render();
    }

    function turn(event: KeyboardEvent) {
      const step = KEY_TURNS[event.key];
      if (!step && event.key !== 'Home') return;
      event.preventDefault();
      stopAnimation();
      if (step) {
        yaw += step.yaw;
        pitch = clampPitch(pitch + step.pitch);
      } else {
        yaw = item.yaw;
        pitch = item.pitch;
      }
      render();
    }

    showRef.current = (next) => {
      const shown = lookRef.current;
      if (shown.color === next.color && shown.points === next.points) return;
      stopAnimation();
      if (!reduced && surface.width && shown.points === next.points) {
        cover.width = surface.width;
        cover.height = surface.height;
        cover.getContext('2d')?.drawImage(surface, 0, 0);
        cover.animate(DYE_WIPE, { duration: 640, easing: 'cubic-bezier(.37,0,.17,1)' });
      }
      lookRef.current = next;
      render();
    };

    surface.addEventListener('pointerdown', start);
    surface.addEventListener('pointermove', move);
    surface.addEventListener('lostpointercapture', stop);
    surface.addEventListener('keydown', turn);
    return () => {
      showRef.current = null;
      resize.disconnect();
      cancelAnimationFrame(frame);
      stopAnimation();
      surface.removeEventListener('pointerdown', start);
      surface.removeEventListener('pointermove', move);
      surface.removeEventListener('lostpointercapture', stop);
      surface.removeEventListener('keydown', turn);
    };
  }, [item, data, reduced]);

  useLayoutEffect(() => {
    showRef.current?.({ color, points });
  }, [color, points]);

  return (
    <div className={`ob-model ob-${item.id}`}>
      <canvas
        className="ob-main"
        ref={canvasRef}
        tabIndex={0}
        role="img"
        aria-label={`${item.name} in ${data.colors[color]?.name}. Drag or use the arrow keys to rotate. Home resets the angle.`}
      />
      <canvas className="ob-cover" ref={coverRef} />
    </div>
  );
}
