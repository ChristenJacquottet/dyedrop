// Real GPU 3D Gaussian Splat viewer powered by @sparkjsdev/spark (SPEC.md §15.1).
// Implements SplatView with live in-place per-splat OKShift & liquid Dye Sweep color updates.

import {
  PackedSplats,
  SparkRenderer,
  SplatMesh,
  setPackedSplat,
  utils as sparkUtils,
} from '@sparkjsdev/spark';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { SplatScene, SplatView } from '../scene/types.js';

export class SparkSplatView implements SplatView {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly spark: SparkRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(31, 1, 0.05, 80);
  private readonly controls: OrbitControls;
  private readonly resizeObserver: ResizeObserver;
  private readonly shadowMesh: THREE.Mesh;

  private packedSplats: PackedSplats | null = null;
  private splatMesh: SplatMesh | null = null;
  private splatCount = 0;

  private frame = 0;
  private radius = 1;
  private targetCenter = new THREE.Vector3(0, 0.4, 0);
  private lastTickMs = 0;
  private smoothFps = 0;

  /** Called once per rendered frame, before drawing. */
  onFrame: ((timeMs: number) => void) | null = null;
  /** Called the first time the user touches the model. */
  onInteract: (() => void) | null = null;

  constructor(private readonly container: HTMLElement) {
    const probe = document.createElement('canvas');
    const gl2 = probe.getContext('webgl2');
    if (!gl2) {
      throw new Error(
        'WebGL2 is required to view interactive 3D Gaussian Splats in this browser. Enable hardware acceleration or open in a current Chrome, Safari, Edge, or Firefox.',
      );
    }

    // Spark recommends antialias: false on the WebGLRenderer; Gaussian EWA handles antialiasing.
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    container.appendChild(this.renderer.domElement);

    this.spark = new SparkRenderer({
      renderer: this.renderer,
      blurAmount: 0.25,
    });
    this.scene.add(this.spark);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enablePan = false;
    this.controls.enableDamping = true;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 1.1;
    this.controls.minPolarAngle = 0.22;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.03;
    this.controls.addEventListener('start', () => {
      this.controls.autoRotate = false;
      this.onInteract?.();
    });

    this.shadowMesh = this.createContactShadow();
    this.scene.add(this.shadowMesh);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.frame = requestAnimationFrame(this.tick);
  }

  getCanvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  getFps(): number {
    return this.smoothFps;
  }

  setAutoRotate(enabled: boolean): void {
    this.controls.autoRotate = enabled;
  }

  setCameraOrbit(azimuthRad: number, elevationRad: number, distanceScale = 1): void {
    const dist = this.frameDistance() * distanceScale;
    const x = dist * Math.cos(elevationRad) * Math.sin(azimuthRad);
    const y = dist * Math.sin(elevationRad);
    const z = dist * Math.cos(elevationRad) * Math.cos(azimuthRad);
    this.camera.position.set(this.targetCenter.x + x, this.targetCenter.y + y, this.targetCenter.z + z);
    this.camera.lookAt(this.targetCenter);
    this.controls.target.copy(this.targetCenter);
  }

  renderNow(): void {
    this.spark.update({ scene: this.scene, camera: this.camera });
    this.renderer.render(this.scene, this.camera);
  }

  setScene(scene: SplatScene): void {
    this.disposeSplatResources();

    const count = scene.count;
    this.splatCount = count;
    const defaultScale = Math.max(scene.radius * 0.012, 0.008);

    const packed = new PackedSplats({ maxSplats: count });
    const arr = packed.ensureSplats(count);
    packed.numSplats = count;

    for (let i = 0; i < count; i++) {
      const x = scene.positions[3 * i] as number;
      const y = scene.positions[3 * i + 1] as number;
      const z = scene.positions[3 * i + 2] as number;

      const sx = scene.scales
        ? Math.exp(Math.min(2.5, Math.max(-10, scene.scales[3 * i] as number)))
        : defaultScale;
      const sy = scene.scales
        ? Math.exp(Math.min(2.5, Math.max(-10, scene.scales[3 * i + 1] as number)))
        : defaultScale;
      const sz = scene.scales
        ? Math.exp(Math.min(2.5, Math.max(-10, scene.scales[3 * i + 2] as number)))
        : defaultScale;

      let qw = 1;
      let qx = 0;
      let qy = 0;
      let qz = 0;
      if (scene.quats) {
        qw = scene.quats[4 * i] as number;
        qx = scene.quats[4 * i + 1] as number;
        qy = scene.quats[4 * i + 2] as number;
        qz = scene.quats[4 * i + 3] as number;
      }

      const opacity = scene.opacities ? (scene.opacities[i] as number) : 0.94;
      // Spark setPackedSplat expects (qx, qy, qz, qw) quaternion order and linear scales.
      setPackedSplat(arr, i, x, y, z, sx, sy, sz, qx, qy, qz, qw, opacity, 0.5, 0.5, 0.5);
    }
    packed.needsUpdate = true;

    const mesh = new SplatMesh({ packedSplats: packed });
    this.packedSplats = packed;
    this.splatMesh = mesh;
    this.scene.add(mesh);

    this.radius = scene.radius;
    this.targetCenter.set(...scene.center);
    const [rx, rz] = scene.footprint ?? [scene.radius * 1.15, scene.radius * 0.65];
    this.shadowMesh.scale.set(rx * 2.8, rz * 2.8, 1);
    this.shadowMesh.position.set(scene.center[0], -0.002, scene.center[2]);

    this.controls.target.copy(this.targetCenter);
    this.camera.position.set(2.5, 1.35, 3.25).normalize().multiplyScalar(this.frameDistance());
    this.camera.position.add(this.targetCenter);
    this.controls.minDistance = this.frameDistance() * 0.58;
    this.controls.maxDistance = this.frameDistance() * 1.65;
    this.controls.update();
  }

  setColors(rgb: Float32Array): void {
    const packed = this.packedSplats;
    const mesh = this.splatMesh;
    if (!packed?.packedArray || !mesh) return;
    const arr = packed.packedArray;
    const n = Math.min(this.splatCount, Math.floor(rgb.length / 3));
    for (let i = 0; i < n; i++) {
      sparkUtils.setPackedSplatRgb(
        arr,
        i,
        rgb[3 * i] as number,
        rgb[3 * i + 1] as number,
        rgb[3 * i + 2] as number,
      );
    }
    packed.needsUpdate = true;
    mesh.updateVersion();
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.disposeSplatResources();
    this.scene.remove(this.spark);
    this.shadowMesh.geometry.dispose();
    (this.shadowMesh.material as THREE.MeshBasicMaterial).map?.dispose();
    (this.shadowMesh.material as THREE.MeshBasicMaterial).dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private disposeSplatResources(): void {
    if (this.splatMesh) {
      this.scene.remove(this.splatMesh);
      this.splatMesh.dispose();
      this.splatMesh = null;
    }
    if (this.packedSplats) {
      this.packedSplats.dispose();
      this.packedSplats = null;
    }
  }

  private frameDistance(): number {
    const vertical = THREE.MathUtils.degToRad(this.camera.fov) * 0.5;
    const half = Math.min(vertical, Math.atan(Math.tan(vertical) * this.camera.aspect));
    return (this.radius * 1.24) / Math.sin(half);
  }

  private createContactShadow(): THREE.Mesh {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    const grad = ctx.createRadialGradient(128, 128, 8, 128, 128, 128);
    grad.addColorStop(0, 'rgba(0,0,0,0.34)');
    grad.addColorStop(0.5, 'rgba(0,0,0,0.14)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        map: new THREE.CanvasTexture(canvas),
        transparent: true,
        depthWrite: false,
      }),
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = -0.002;
    mesh.renderOrder = 1;
    return mesh;
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.container;
    if (width === 0 || height === 0) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    const distance = this.camera.position.distanceTo(this.controls.target);
    const wanted = this.frameDistance();
    if (Number.isFinite(distance) && distance > 0) {
      this.camera.position
        .sub(this.controls.target)
        .multiplyScalar(wanted / distance)
        .add(this.controls.target);
      this.controls.minDistance = wanted * 0.58;
      this.controls.maxDistance = wanted * 1.65;
    }
  }

  private readonly tick = (time: number) => {
    this.frame = requestAnimationFrame(this.tick);
    if (this.lastTickMs > 0) {
      const dt = time - this.lastTickMs;
      if (dt > 0 && dt < 1000) {
        const inst = 1000 / dt;
        this.smoothFps = this.smoothFps === 0 ? inst : this.smoothFps * 0.9 + inst * 0.1;
      }
    }
    this.lastTickMs = time;
    this.onFrame?.(time);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };
}
