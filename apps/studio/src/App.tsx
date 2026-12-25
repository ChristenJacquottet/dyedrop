import { backdropHex, hexToOklab, oklabToSrgbGamutClipped, rgbToHex, swatchHex } from '@dyedrop/colorway';
import { type Colorway, ERROR_CODES, type ScenePart } from '@dyedrop/schemas';
import { type ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEMO_PRODUCTS, type DemoSlug, LANDING_HREF, readStudioQuery } from './links.js';
import { buildSceneFromRawSplat } from './scene/autoCluster.js';
import { buildDemoProduct } from './scene/demoProduct.js';
import { buildRadioScene } from './scene/radio.js';
import type { SplatScene } from './scene/types.js';
import './styles.css';
import { useReducedMotion } from './useReducedMotion.js';
import { ColorwayPlayer, type PlayerStats } from './viewer/ColorwayPlayer.js';
import { loadPrebakedDemo, parsePly, parseSpz } from './viewer/loaders.js';
import { SparkSplatView } from './viewer/SparkSplatView.js';
import { exportDyeCycleVideo, isVideoExportSupported, type VideoAspect } from './viewer/videoExport.js';

const AUTO_CYCLE_MS = 3200;

function partHex(part: ScenePart): string {
  const [L, a, b] = part.ref_oklab as [number, number, number];
  return rgbToHex(...oklabToSrgbGamutClipped(L, a, b));
}

function useDarkMode(): boolean {
  const query = useMemo(() => window.matchMedia('(prefers-color-scheme: dark)'), []);
  const [dark, setDark] = useState(query.matches);
  useEffect(() => {
    const onChange = () => setDark(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [query]);
  return dark;
}

/** The radio is generated in the browser. The other demos download a pre-baked .spz + parts.bin. */
async function loadDemo(slug: DemoSlug, preferLite: boolean): Promise<SplatScene> {
  if (slug === 'radio') return buildRadioScene();
  return loadPrebakedDemo(slug, { preferLite });
}

function buildFallbackScene(): SplatScene {
  const procedural = buildDemoProduct(28_000);
  return {
    ...procedural,
    id: 'sneaker',
    note: 'Procedural 3DGS Demo (local fallback) · no CUDA or server required',
  };
}

export function App() {
  const initial = useMemo(() => readStudioQuery(window.location.search), []);
  const dark = useDarkMode();
  const reducedMotion = useReducedMotion();

  const [dropMode, setDropMode] = useState<boolean>(initial.dropMode);
  const [selectedDemo, setSelectedDemo] = useState<DemoSlug | 'imported'>(initial.demoSlug);
  const [scene, setScene] = useState<SplatScene | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [colorways, setColorways] = useState<Colorway[]>([]);
  const [activeId, setActiveId] = useState<string>(initial.colorwayId ?? 'original');
  const [autoCycle, setAutoCycle] = useState<boolean>(() => !reducedMotion);
  const [stats, setStats] = useState<PlayerStats & { fps: number }>({
    recolorMs: 0,
    sweepFrameMs: 0,
    fps: 0,
  });

  const [askFile, setAskFile] = useState(initial.askFile);
  const [openingFile, setOpeningFile] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportAspect, setExportAspect] = useState<VideoAspect>('1:1');
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const viewportRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileDialogRef = useRef<HTMLDialogElement>(null);
  const viewRef = useRef<SparkSplatView | null>(null);
  const playerRef = useRef<ColorwayPlayer | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const pendingColorwayRef = useRef<string | null>(initial.colorwayId);
  const activeIdRef = useRef<string>(activeId);
  activeIdRef.current = activeId;

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((curr) => (curr === message ? null : curr));
    }, 2800);
  }, []);

  useEffect(() => {
    const dialog = fileDialogRef.current;
    if (askFile && dialog && !dialog.open) dialog.showModal();
  }, [askFile]);

  // Load the bundled demo whenever selectedDemo changes.
  useEffect(() => {
    if (selectedDemo === 'imported') return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    const preferLite = initial.forceLite || window.innerWidth <= 768;

    loadDemo(selectedDemo, preferLite)
      .catch(() => buildFallbackScene())
      .then((loaded) => {
        if (cancelled) return;
        setScene(loaded);
        setColorways(loaded.colorways);
        const requested = pendingColorwayRef.current;
        pendingColorwayRef.current = null;
        const match = requested
          ? loaded.colorways.find(
              (c) => c.id === requested || c.name.toLowerCase() === requested.toLowerCase(),
            )
          : undefined;
        // Hold a linked colorway instead of cycling away from it.
        if (match) setAutoCycle(false);
        setActiveId(match?.id ?? loaded.colorways[0]?.id ?? 'original');
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedDemo, initial.forceLite]);

  // Keep URL query synchronized in Drop mode (and clean on mode switches).
  useEffect(() => {
    if (!scene) return;
    const url = new URL(window.location.href);
    if (dropMode) {
      url.searchParams.set('drop', selectedDemo === 'imported' ? 'sneaker' : selectedDemo);
      url.searchParams.set('c', activeId);
      url.searchParams.delete('product');
    } else {
      url.searchParams.delete('drop');
      if (selectedDemo !== 'imported') {
        url.searchParams.set('product', selectedDemo);
      } else {
        url.searchParams.delete('product');
      }
      url.searchParams.set('c', activeId);
    }
    // A local file can't be restored from a link, so a reload asks for it again.
    if (!dropMode && (askFile || selectedDemo === 'imported')) url.searchParams.set('import', '1');
    else url.searchParams.delete('import');
    window.history.replaceState(null, '', url.toString());
  }, [dropMode, selectedDemo, activeId, scene, askFile]);

  const active = useMemo<Colorway | null>(() => {
    if (colorways.length === 0) return null;
    return colorways.find((c) => c.id === activeId) ?? (colorways[0] as Colorway);
  }, [colorways, activeId]);

  const backdrop = backdropHex(active?.swatch_hex ?? '#C8452E', dark ? 'dark' : 'light');

  // Mount Spark 3DGS viewer + ColorwayPlayer whenever `scene` is loaded.
  useEffect(() => {
    const container = viewportRef.current;
    if (!container || !scene) return;

    let view: SparkSplatView;
    try {
      view = new SparkSplatView(container);
      setWebglError(null);
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'WebGL2 is unavailable in this browser.');
      return;
    }

    view.setScene(scene);
    if (reducedMotion) view.setAutoRotate(false);
    const instance = new ColorwayPlayer(scene, (rgb) => view.setColors(rgb), reducedMotion);
    viewRef.current = view;
    playerRef.current = instance;

    // Apply the initially selected colorway (e.g. from ?drop=sneaker&c=cobalt) right away.
    const initialCw =
      scene.colorways.find((c) => c.id === activeIdRef.current) ??
      (scene.colorways[0] as Colorway | undefined);
    if (initialCw) instance.show(initialCw.spec);

    view.onFrame = (time) => instance.tick(time);
    view.onInteract = () => setAutoCycle(false);
    const timer = window.setInterval(() => {
      setStats({ ...instance.stats, fps: view.getFps() });
    }, 450);

    return () => {
      window.clearInterval(timer);
      playerRef.current = null;
      viewRef.current = null;
      view.dispose();
    };
  }, [scene, reducedMotion]);

  const selectColorway = useCallback(
    (id: string) => {
      const next = colorways.find((c) => c.id === id);
      if (!next || id === activeId) return;
      setActiveId(id);
      playerRef.current?.sweepTo(next.spec, performance.now());
    },
    [colorways, activeId],
  );

  const playNext = useCallback(() => {
    if (colorways.length < 2) return;
    const index = colorways.findIndex((c) => c.id === activeId);
    selectColorway((colorways[(index + 1) % colorways.length] as Colorway).id);
  }, [colorways, activeId, selectColorway]);

  useEffect(() => {
    if (!autoCycle || reducedMotion || exportProgress !== null || colorways.length < 2) return;
    const timer = window.setInterval(playNext, AUTO_CYCLE_MS);
    return () => window.clearInterval(timer);
  }, [autoCycle, reducedMotion, exportProgress, colorways.length, playNext]);

  const handleSplatFile = useCallback(
    async (file: File) => {
      const lower = file.name.toLowerCase();
      if (!lower.endsWith('.ply') && !lower.endsWith('.spz')) {
        setLoadError(ERROR_CODES.E_SPLAT_INVALID.message);
        return;
      }
      setLoading(true);
      setLoadError(null);
      setAutoCycle(false);
      setOpeningFile(file.name);
      try {
        const buffer = await file.arrayBuffer();
        const raw = lower.endsWith('.spz') ? await parseSpz(buffer) : parsePly(buffer);
        const importedScene = buildSceneFromRawSplat(file.name, raw, 5);
        setSelectedDemo('imported');
        setAskFile(false);
        setScene(importedScene);
        setColorways(importedScene.colorways);
        setActiveId(importedScene.colorways[0]?.id ?? 'original');
        showToast(
          `Loaded ${file.name} (${importedScene.count.toLocaleString('en-US')} splats · ${importedScene.parts.length} groups)`,
        );
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : ERROR_CODES.E_SPLAT_INVALID.message);
      } finally {
        setLoading(false);
        setOpeningFile(null);
      }
    },
    [showToast],
  );

  const onFileInput = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (file) void handleSplatFile(file);
    },
    [handleSplatFile],
  );

  useEffect(() => {
    const onDragOver = (event: globalThis.DragEvent) => {
      event.preventDefault();
      setDragOver(true);
    };
    const onDragLeave = (event: globalThis.DragEvent) => {
      if (event.relatedTarget === null) setDragOver(false);
    };
    const onDrop = (event: globalThis.DragEvent) => {
      event.preventDefault();
      setDragOver(false);
      const file = event.dataTransfer?.files?.[0];
      if (file) void handleSplatFile(file);
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [handleSplatFile]);

  function updateColorway(colorway: Colorway) {
    setColorways((list) => list.map((c) => (c.id === colorway.id ? colorway : c)));
    playerRef.current?.show(colorway.spec);
  }

  function setPartColor(part: ScenePart, hex: string | null) {
    if (!active || !scene) return;
    const parts = { ...active.spec.parts };
    if (hex) parts[part.id] = { ...parts[part.id], hex: hex.toUpperCase() };
    else delete parts[part.id];
    const spec = { ...active.spec, parts };
    updateColorway({
      ...active,
      spec,
      swatch_hex: swatchHex(scene.parts, spec, partHex(scene.parts[0] as ScenePart)),
    });
  }

  function togglePartLock(partId: string) {
    if (!scene || !active) return;
    const nextParts = scene.parts.map((p) => (p.id === partId ? { ...p, locked: !p.locked } : p));
    scene.parts = nextParts;
    const targetPart = nextParts.find((p) => p.id === partId);
    if (targetPart?.locked && active.spec.parts[partId]) {
      const cleanedParts = { ...active.spec.parts };
      delete cleanedParts[partId];
      const nextSpec = { ...active.spec, parts: cleanedParts };
      updateColorway({
        ...active,
        spec: nextSpec,
        swatch_hex: swatchHex(nextParts, nextSpec, partHex(nextParts[0] as ScenePart)),
      });
    } else {
      setColorways((list) => [...list]);
      playerRef.current?.show(active.spec);
    }
  }

  function addColorway() {
    if (!active) return;
    const id = `colorway-${Date.now().toString(36)}`;
    const copy: Colorway = {
      ...active,
      id,
      name: `Colorway ${colorways.length}`,
      is_original: false,
      is_concept: true,
    };
    setColorways((list) => [...list, copy]);
    setActiveId(id);
  }

  function removeActive() {
    if (!active) return;
    const original = colorways[0] as Colorway;
    setColorways((list) => list.filter((c) => c.id !== active.id));
    setActiveId(original.id);
    playerRef.current?.sweepTo(original.spec, performance.now());
  }

  async function copyDropLink() {
    const url = new URL(window.location.href);
    url.searchParams.set('drop', selectedDemo === 'imported' ? 'sneaker' : selectedDemo);
    url.searchParams.set('c', activeId);
    url.searchParams.delete('product');
    url.searchParams.delete('import');
    const href = url.toString();
    try {
      await navigator.clipboard.writeText(href);
      showToast('Drop link copied');
    } catch {
      showToast(href);
    }
  }

  async function startVideoExport() {
    if (!viewRef.current || !playerRef.current || !scene) return;
    setExportError(null);
    setAutoCycle(false);
    const controller = new AbortController();
    exportAbortRef.current = controller;
    setExportProgress(0.01);
    try {
      const result = await exportDyeCycleVideo({
        view: viewRef.current,
        player: playerRef.current,
        scene,
        colorways,
        aspect: exportAspect,
        dark,
        durationSec: 6,
        fps: 24,
        onProgress: (p) => setExportProgress(p),
        signal: controller.signal,
      });
      const blobUrl = URL.createObjectURL(result.blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = result.filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
      showToast(`Exported ${result.filename}`);
      setExportOpen(false);
    } catch (err) {
      if (!controller.signal.aborted) {
        setExportError(err instanceof Error ? err.message : 'Unable to export video in this browser.');
      }
    } finally {
      exportAbortRef.current = null;
      setExportProgress(null);
    }
  }

  function cancelVideoExport() {
    exportAbortRef.current?.abort();
  }

  const bigJump = Boolean(
    scene &&
      active &&
      scene.parts.some((part) => {
        const edit = active.spec.parts[part.id];
        return edit && Math.abs(hexToOklab(edit.hex)[0] - (part.ref_oklab[0] as number)) > 0.5;
      }),
  );

  const isProceduralDemo = selectedDemo !== 'imported';
  const badgeText = isProceduralDemo ? 'Procedural 3DGS Demo' : 'Imported 3DGS';

  if (dropMode) {
    return (
      <div
        className="drop-shell"
        style={{ ['--cyc' as string]: backdrop }}
        onPointerDown={() => setAutoCycle(false)}
      >
        <header className="drop-bar">
          <div className="drop-brand">
            <a className="wordmark" href={LANDING_HREF} aria-label="Back to DyeDrop">
              ← DyeDrop
            </a>
            <span className="badge">{badgeText}</span>
            <h1>{scene?.name ?? 'Loading…'}</h1>
          </div>
          <div className="drop-actions">
            <button type="button" onClick={() => void copyDropLink()}>
              Copy Drop link
            </button>
            <button type="button" className="primary" onClick={() => setDropMode(false)}>
              Edit in Studio
            </button>
          </div>
        </header>

        {/* The shared key keeps the mounted viewer when Share Drop swaps the layout around it. */}
        <main key="viewer" className="drop-stage">
          {webglError ? (
            <div className="fallback-card" role="alert">
              <h2>3D Viewer Unavailable</h2>
              <p>{webglError}</p>
            </div>
          ) : (
            <div
              ref={viewportRef}
              className="viewport"
              role="img"
              aria-label={`${scene?.name ?? 'Product'} in 3D, ${active?.name ?? ''} colorway`}
            />
          )}
          {loading && <div className="loading-pill">Loading 3D Gaussian Splat…</div>}
        </main>

        <nav className="drop-dock" aria-label="Colorways">
          {colorways.map((c) => (
            <button
              type="button"
              key={c.id}
              className="pill"
              aria-pressed={c.id === active?.id}
              onClick={() => selectColorway(c.id)}
            >
              <span className="pill-dot" style={{ background: c.swatch_hex }} />
              <span>{c.name}</span>
            </button>
          ))}
        </nav>

        <footer className="drop-foot quiet">
          <span>{scene?.note ?? 'Loading…'}</span>
          {stats.fps > 0 && <span className="figures">{Math.round(stats.fps)} fps</span>}
        </footer>

        {toast && (
          <div className="toast" role="status">
            {toast}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className={`studio${dragOver ? ' drag-over' : ''}`}
      style={{ ['--cyc' as string]: backdrop }}
      onPointerDown={() => setAutoCycle(false)}
    >
      {askFile && (
        <dialog
          ref={fileDialogRef}
          className="import-dialog"
          aria-labelledby="import-dialog-title"
          onClose={() => setAskFile(false)}
        >
          <h2 id="import-dialog-title">Bring your own object</h2>
          <p>
            Choose a 3D Gaussian splat (.ply or .spz), or drop it here. Studio groups similar colors so you
            can recolor the scan. The file stays in your browser.
          </p>
          <button type="button" className="primary" onClick={() => fileInputRef.current?.click()}>
            Choose a splat file
          </button>
          <button type="button" className="link" onClick={() => fileDialogRef.current?.close()}>
            Explore the samples
          </button>
          {loadError && <p role="alert">{loadError}</p>}
          {openingFile && <p role="status">Opening {openingFile}…</p>}
        </dialog>
      )}

      <header className="bar">
        <a className="wordmark" href={LANDING_HREF} aria-label="Back to DyeDrop">
          ← DyeDrop
        </a>
        <fieldset className="product-tabs" aria-label="Demo products">
          {DEMO_PRODUCTS.map((item) => (
            <button
              type="button"
              key={item.id}
              className="tab"
              aria-pressed={selectedDemo === item.id}
              onClick={() => {
                setSelectedDemo(item.id);
                setAutoCycle(!reducedMotion);
              }}
            >
              {item.label}
            </button>
          ))}
          <button type="button" className="tab" onClick={() => fileInputRef.current?.click()}>
            Open .ply / .spz
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".ply,.spz"
            hidden
            aria-label="Open .ply or .spz file"
            onChange={onFileInput}
          />
        </fieldset>
        <span className="badge">{badgeText}</span>
        <div className="bar-spacer" />
        <div className="bar-actions">
          <button
            type="button"
            onClick={() => {
              setDropMode(true);
              void copyDropLink();
            }}
          >
            Share Drop
          </button>
          <button type="button" onClick={() => setExportOpen((v) => !v)}>
            Export 6s video
          </button>
          <button type="button" className="primary" onClick={playNext}>
            Play dye sweep
          </button>
        </div>
      </header>

      <aside className="panel parts" aria-label="Parts">
        <h2>Parts</h2>
        {scene && (
          <ul>
            {scene.parts.map((part) => (
              <li key={part.id}>
                {part.locked ? (
                  <Lock />
                ) : (
                  <span
                    className="dot"
                    style={{ background: active?.spec.parts[part.id]?.hex ?? partHex(part) }}
                  />
                )}
                <span>{part.name}</span>
                <button
                  type="button"
                  className="lock-toggle"
                  aria-pressed={part.locked}
                  aria-label={part.locked ? `Unlock ${part.name}` : `Lock ${part.name}`}
                  onClick={() => togglePartLock(part.id)}
                >
                  {part.locked ? 'Locked' : 'Lock'}
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="quiet">Locked parts keep their color in every colorway and dye sweep.</p>
      </aside>

      <main key="viewer" className="stage">
        {webglError ? (
          <div className="fallback-card" role="alert">
            <h2>3D Viewer Unavailable</h2>
            <p>{webglError}</p>
          </div>
        ) : (
          <div
            ref={viewportRef}
            className="viewport"
            role="img"
            aria-label={`${scene?.name ?? 'Product'} in 3D, ${active?.name ?? ''} colorway`}
          />
        )}
        {loading && <div className="loading-pill">Loading 3D Gaussian Splat…</div>}
        {loadError && (
          <div className="error-pill" role="alert">
            {loadError}
          </div>
        )}
        {exportOpen && (
          <div className="export-popover" role="dialog" aria-label="Export 6s dye-cycle video">
            <h3>Export 6s Dye-Cycle Video</h3>
            <p className="quiet">
              Renders a seamless 360° orbit sweeping through your colorways right in the browser.
            </p>
            <fieldset className="aspect-row" aria-label="Aspect ratio">
              {(['1:1', '9:16'] as const).map((ratio) => (
                <button
                  type="button"
                  key={ratio}
                  className="tab"
                  aria-pressed={exportAspect === ratio}
                  disabled={exportProgress !== null}
                  onClick={() => setExportAspect(ratio)}
                >
                  {ratio === '1:1' ? '1:1 Square' : '9:16 Vertical'}
                </button>
              ))}
            </fieldset>
            {!isVideoExportSupported() && (
              <p className="notice">
                This browser does not support in-browser video recording. Use{' '}
                <code>dyedrop-worker render --preset dye_cycle</code> via CLI for 1080p MP4/GIF export.
              </p>
            )}
            {exportError && <p className="notice">{exportError}</p>}
            {exportProgress !== null ? (
              <div className="export-progress">
                <progress value={exportProgress} max={1} />
                <span>Rendering dye cycle… {Math.round(exportProgress * 100)}%</span>
                <button type="button" className="link" onClick={cancelVideoExport}>
                  Cancel
                </button>
              </div>
            ) : (
              <div className="actions">
                <button
                  type="button"
                  className="primary"
                  disabled={!isVideoExportSupported() || !scene}
                  onClick={() => void startVideoExport()}
                >
                  Render & Download
                </button>
                <button type="button" className="link" onClick={() => setExportOpen(false)}>
                  Close
                </button>
              </div>
            )}
          </div>
        )}
      </main>

      <aside className="panel colorway" aria-label="Colorway">
        <h2>Colorway</h2>
        {active && scene && (
          <>
            {active.is_original ? (
              <>
                <p className="name">{active.name}</p>
                <p className="quiet">The original can't be edited. Start a new colorway from it.</p>
              </>
            ) : (
              <>
                <input
                  className="name"
                  aria-label="Colorway name"
                  value={active.name}
                  maxLength={40}
                  onChange={(e) => updateColorway({ ...active, name: e.target.value })}
                />
                <ul>
                  {scene.parts
                    .filter((part) => !part.locked)
                    .map((part) => {
                      const edit = active.spec.parts[part.id];
                      return (
                        <li key={part.id}>
                          <label>
                            <input
                              type="color"
                              value={edit?.hex ?? partHex(part)}
                              onChange={(e) => setPartColor(part, e.target.value)}
                            />
                            <span>{part.name}</span>
                          </label>
                          {edit ? (
                            <>
                              <code>{edit.hex}</code>
                              <button type="button" className="link" onClick={() => setPartColor(part, null)}>
                                Reset
                              </button>
                            </>
                          ) : (
                            <span className="quiet">Original</span>
                          )}
                        </li>
                      );
                    })}
                </ul>
                {bigJump && <p className="notice">{ERROR_CODES.W_BIG_LIGHTNESS_JUMP.message}</p>}
              </>
            )}
            <div className="actions">
              <button type="button" onClick={addColorway}>
                New colorway
              </button>
              {!active.is_original && (
                <button type="button" className="link" onClick={removeActive}>
                  Delete colorway
                </button>
              )}
            </div>
          </>
        )}
      </aside>

      <nav className="rail" aria-label="Colorways">
        {colorways.map((c) => (
          <button
            type="button"
            key={c.id}
            className="chip"
            aria-pressed={c.id === active?.id}
            onClick={() => selectColorway(c.id)}
          >
            <span className="block" style={{ background: c.swatch_hex }} />
            <span className="label">{c.name}</span>
            <code>{c.swatch_hex}</code>
          </button>
        ))}
      </nav>

      <footer className="foot quiet">
        <span>{scene?.note ?? 'Loading 3DGS scene…'} · Drop any .ply or .spz to test your own scan</span>
        <span className="figures">
          {scene ? `${scene.count.toLocaleString('en-US')} splats` : ''}
          {stats.fps > 0 && ` · ${Math.round(stats.fps)} fps`}
          {scene && ` · recolor ${stats.recolorMs.toFixed(1)} ms`}
          {stats.sweepFrameMs > 0 && ` · sweep ${stats.sweepFrameMs.toFixed(1)} ms/f`}
        </span>
      </footer>

      {dragOver && (
        <div className="drop-overlay" aria-hidden="true">
          <div className="drop-overlay-card">
            <strong>Drop your .ply or .spz 3D Gaussian Splat</strong>
            <span>
              Experimental OKLab color grouping (by color, not semantic parts) for instant recolor &amp; dye
              sweep
            </span>
          </div>
        </div>
      )}

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

function Lock() {
  return (
    <svg className="lock" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4.5 7V5a3.5 3.5 0 0 1 7 0v2H13v7H3V7h1.5Zm1.5 0h4V5a2 2 0 0 0-4 0v2Z" fill="currentColor" />
    </svg>
  );
}
