// Preview renderer: draws each Gaussian as a small round surfel with three.js Points.
// It exists so the studio and the color engine can be built and measured before the
// Gaussian-splat renderer lands. It implements SplatView and nothing more.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { SplatScene, SplatView } from '../scene/types.js';

const VERTEX = /* glsl */ `
  attribute vec3 color;
  uniform float size;
  uniform float pixelScale;
  varying vec3 vColor;
  void main() {
    vColor = color;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = size * pixelScale / -mv.z;
  }
`;

const FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(p, p);
    if (r2 > 1.0) discard;
    gl_FragColor = vec4(vColor * (1.0 - 0.12 * r2), 1.0);
  }
`;

export class SurfelView implements SplatView {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(30, 1, 0.05, 50);
  private readonly controls: OrbitControls;
  private readonly material: THREE.ShaderMaterial;
  private readonly resizeObserver: ResizeObserver;
  private points: THREE.Points | null = null;
  private colorAttribute: THREE.BufferAttribute | null = null;
  private frame = 0;
  private radius = 1;
  /** Called once per rendered frame, before drawing. */
  onFrame: ((timeMs: number) => void) | null = null;
  /** Called the first time the user touches the model. */
  onInteract: (() => void) | null = null;

  constructor(private readonly container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x000000, 0);
    container.appendChild(this.renderer.domElement);

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { size: { value: 0.017 }, pixelScale: { value: 1 } },
    });

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enablePan = false;
    this.controls.enableDamping = true;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 1; // 6° per second (SPEC §13.2)
    this.controls.minPolarAngle = 0.25;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.03;
    this.controls.addEventListener('start', () => {
      this.controls.autoRotate = false;
      this.onInteract?.();
    });

    this.scene.add(this.contactShadow());
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.frame = requestAnimationFrame(this.tick);
  }

  setScene(scene: SplatScene): void {
    if (this.points) {
      this.scene.remove(this.points);
      this.points.geometry.dispose();
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(scene.positions, 3));
    this.colorAttribute = new THREE.BufferAttribute(new Float32Array(3 * scene.count), 3);
    this.colorAttribute.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('color', this.colorAttribute);
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(...scene.center), scene.radius);
    this.points = new THREE.Points(geometry, this.material);
    this.scene.add(this.points);

    this.radius = scene.radius;
    this.controls.target.set(...scene.center);
    this.camera.position.set(2.6, 1.5, 3.3).normalize().multiplyScalar(this.frameDistance());
    this.camera.position.add(this.controls.target);
    this.controls.minDistance = this.frameDistance() * 0.62;
    this.controls.maxDistance = this.frameDistance() * 1.45;
    this.controls.update();
  }

  setColors(rgb: Float32Array): void {
    if (!this.colorAttribute) return;
    (this.colorAttribute.array as Float32Array).set(rgb);
    this.colorAttribute.needsUpdate = true;
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.points?.geometry.dispose();
    this.material.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  /** Distance at which the bounding sphere fits the narrower image dimension with a 1.2 margin. */
  private frameDistance(): number {
    const vertical = THREE.MathUtils.degToRad(this.camera.fov) / 2;
    const half = Math.min(vertical, Math.atan(Math.tan(vertical) * this.camera.aspect));
    return (this.radius * 1.2) / Math.sin(half);
  }

  private contactShadow(): THREE.Mesh {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const g = canvas.getContext('2d') as CanvasRenderingContext2D;
    const gradient = g.createRadialGradient(128, 128, 10, 128, 128, 128);
    gradient.addColorStop(0, 'rgba(0,0,0,0.34)');
    gradient.addColorStop(0.55, 'rgba(0,0,0,0.14)');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gradient;
    g.fillRect(0, 0, 256, 256);
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(3.3, 1.5),
      new THREE.MeshBasicMaterial({
        map: new THREE.CanvasTexture(canvas),
        transparent: true,
        depthWrite: false,
      }),
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = -0.002;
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
      this.controls.minDistance = wanted * 0.62;
      this.controls.maxDistance = wanted * 1.45;
    }
    const drawingHeight = this.renderer.domElement.height;
    this.material.uniforms.pixelScale = {
      value: drawingHeight / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)),
    };
  }

  private readonly tick = (time: number) => {
    this.frame = requestAnimationFrame(this.tick);
    this.onFrame?.(time);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };
}
