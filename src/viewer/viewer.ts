import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { ModelData } from '../model/types';

/**
 * Per-element state lives in a texture (RGBA8): rgb = colour, a = visibility.
 *   a = 0        hidden
 *   a = 1        ghost (drawn faintly)
 *   a = 2..255   visible, growth progress (a-2)/253  (255 = complete)
 * Geometry is merged into a few large meshes; vertices carry an element index.
 */
export const A_HIDDEN = 0;
export const A_GHOST = 1;
export const A_FULL = 255;

const TEX_W = 1024;

const COMMON_VERT = /* glsl */ `
  attribute float eid;
  uniform highp sampler2D uState;
  uniform highp sampler2D uBox;
  varying vec4 vState;
  varying float vClipY;
  varying float vWorldY;
  ivec2 texAt(float id) { return ivec2(int(mod(id, ${TEX_W}.0)), int(floor(id / ${TEX_W}.0))); }
`;

/** returns false (and collapses the vertex) if the element is not drawn in this pass */
const STATE_VERT = (pass: 'solid' | 'ghost') => /* glsl */ `
  vState = texelFetch(uState, texAt(eid), 0);
  float a255 = floor(vState.a * 255.0 + 0.5);
  vec2 bx = texelFetch(uBox, texAt(eid), 0).rg;
  float prog = ${pass === 'ghost' ? '1.0' : 'clamp((a255 - 2.0) / 253.0, 0.0, 1.0)'};
  vClipY = mix(bx.r, bx.g, prog) + 0.002;
  vWorldY = (modelMatrix * vec4(transformed, 1.0)).y;
  bool drawn = ${pass === 'ghost' ? 'a255 > 0.5 && a255 < 1.5' : 'a255 > 1.5'};
`;

function patchMaterial<T extends THREE.Material>(mat: T, uniforms: Record<string, THREE.IUniform>, pass: 'solid' | 'ghost', tint: boolean): T {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = COMMON_VERT + sh.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      ${STATE_VERT(pass)}
      if (!drawn) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);`,
    );
    sh.fragmentShader =
      `varying vec4 vState; varying float vClipY; varying float vWorldY; uniform float uCut;\n` +
      sh.fragmentShader.replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        if (vWorldY > vClipY || vWorldY > uCut) discard;`,
      );
    if (tint) {
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        diffuseColor.rgb *= vState.rgb;`,
      );
    }
  };
  mat.customProgramCacheKey = () => `${pass}-${tint}-${mat.type}`;
  return mat;
}

export interface PickResult {
  element: number;
  point: THREE.Vector3;
}

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  private group = new THREE.Group();
  private stateTex: THREE.DataTexture | null = null;
  private boxTex: THREE.DataTexture | null = null;
  readonly state: Uint8Array = new Uint8Array(4);
  private uniforms: Record<string, THREE.IUniform> = { uState: { value: null }, uBox: { value: null }, uCut: { value: 1e9 } };
  private pickScene = new THREE.Scene();
  private pickTarget = new THREE.WebGLRenderTarget(1, 1);
  private sun: THREE.DirectionalLight;
  private ground: THREE.Mesh;
  private needsRender = true;
  private fly: { from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; tTo: THREE.Vector3; t0: number; dur: number } | null = null;
  bounds = new THREE.Box3(new THREE.Vector3(-10, 0, -10), new THREE.Vector3(10, 10, 10));
  private elementCount = 0;
  private ro: ResizeObserver;
  private boxes: Float32Array = new Float32Array(0);

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene.background = new THREE.Color('#f4f4f2');

    this.camera = new THREE.PerspectiveCamera(35, 1, 0.5, 5000);
    this.camera.position.set(60, 45, 80);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.zoomToCursor = true;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.addEventListener('change', () => this.invalidate());

    const hemi = new THREE.HemisphereLight('#ffffff', '#cfc9bf', 1.55);
    this.scene.add(hemi);
    this.sun = new THREE.DirectionalLight('#fff6ea', 2.7);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    this.sun.shadow.radius = 4;
    this.scene.add(this.sun, this.sun.target);

    this.ground = new THREE.Mesh(
      new THREE.CircleGeometry(1, 96),
      new THREE.ShadowMaterial({ color: '#4a4436', opacity: 0.13 }),
    );
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);
    this.scene.add(this.group);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.resize();
    const loop = () => {
      requestAnimationFrame(loop);
      this.tick();
    };
    loop();
  }

  invalidate() {
    this.needsRender = true;
  }

  private inset = 0;

  /** Keep the model centred in the area above bottom UI of `px` height. */
  setInset(px: number) {
    if (Math.abs(px - this.inset) < 1) return;
    this.inset = px;
    this.applyInset();
  }

  private applyInset() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    const d = Math.min(this.inset, h * 0.6);
    if (d > 0) this.camera.setViewOffset(w, h + d, 0, d, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  private resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.applyInset();
  }

  private tick() {
    if (this.fly) {
      const k = Math.min(1, (performance.now() - this.fly.t0) / this.fly.dur);
      const e = 1 - Math.pow(1 - k, 3);
      this.camera.position.lerpVectors(this.fly.from, this.fly.to, e);
      this.controls.target.lerpVectors(this.fly.tFrom, this.fly.tTo, e);
      if (k >= 1) this.fly = null;
      this.invalidate();
    }
    this.controls.update();
    if (!this.needsRender) return;
    this.needsRender = false;
    this.renderer.render(this.scene, this.camera);
  }

  load(model: ModelData) {
    this.clear();
    const n = model.elements.length;
    this.elementCount = n;
    const h = Math.max(1, Math.ceil(n / TEX_W));
    const state = new Uint8Array(TEX_W * h * 4);
    (this as any).state = state;
    this.stateTex = new THREE.DataTexture(state, TEX_W, h, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.stateTex.colorSpace = THREE.SRGBColorSpace; // rgb decoded to linear on fetch; alpha untouched
    this.stateTex.needsUpdate = true;
    const box = new Float32Array(TEX_W * h * 4);
    this.boxes = new Float32Array(n * 6);
    const bounds = new THREE.Box3();
    const tmp = new THREE.Box3();
    model.elements.forEach((e, i) => {
      box[i * 4] = e.box[1];
      box[i * 4 + 1] = e.box[4];
      this.boxes.set(e.box, i * 6);
      if (isFinite(e.box[0])) {
        tmp.min.set(e.box[0], e.box[1], e.box[2]);
        tmp.max.set(e.box[3], e.box[4], e.box[5]);
        bounds.union(tmp);
      }
    });
    this.boxTex = new THREE.DataTexture(box, TEX_W, h, THREE.RGBAFormat, THREE.FloatType);
    this.boxTex.needsUpdate = true;
    this.uniforms.uState.value = this.stateTex;
    this.uniforms.uBox.value = this.boxTex;
    this.bounds = robustBounds(model, bounds);

    const solid = patchMaterial(new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true, side: THREE.DoubleSide }), this.uniforms, 'solid', true);
    const glass = patchMaterial(
      new THREE.MeshLambertMaterial({ color: '#dfe9ee', flatShading: true, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide }),
      this.uniforms, 'solid', true,
    );
    const ghost = patchMaterial(
      new THREE.MeshBasicMaterial({ color: '#c9ccd2', transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide }),
      this.uniforms, 'ghost', false,
    );
    const depth = patchMaterial(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide }), this.uniforms, 'solid', false);
    const pick = this.makePickMaterial();

    for (const b of model.batches) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(b.position, 3));
      g.setAttribute('eid', new THREE.BufferAttribute(b.element, 1));
      g.setIndex(new THREE.BufferAttribute(b.index, 1));
      g.boundingBox = this.bounds.clone();
      g.boundingSphere = this.bounds.getBoundingSphere(new THREE.Sphere());
      const m = new THREE.Mesh(g, b.glass ? glass : solid);
      m.frustumCulled = false;
      m.castShadow = !b.glass;
      m.receiveShadow = !b.glass;
      m.customDepthMaterial = depth;
      if (b.glass) m.renderOrder = 2;
      this.group.add(m);
      const gm = new THREE.Mesh(g, ghost);
      gm.frustumCulled = false;
      gm.renderOrder = 3;
      gm.userData.ghost = true;
      gm.visible = this.ghostOn;
      this.group.add(gm);
      const pm = new THREE.Mesh(g, pick);
      pm.frustumCulled = false;
      this.pickScene.add(pm);
    }

    // light & ground fit to the model
    const c = this.bounds.getCenter(new THREE.Vector3());
    const size = this.bounds.getSize(new THREE.Vector3());
    const r = Math.max(size.x, size.z, size.y) * 0.75 + 10;
    this.ground.position.set(c.x, this.bounds.min.y - 0.02, c.z);
    this.ground.scale.setScalar(r * 2.2);
    this.sun.position.set(c.x - r * 0.6, c.y + r * 1.4, c.z + r * 0.9);
    this.sun.target.position.copy(c);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -r * 1.2;
    sc.right = sc.top = r * 1.2;
    sc.near = 1;
    sc.far = r * 5;
    sc.updateProjectionMatrix();
    this.camera.near = Math.max(0.1, r / 500);
    this.camera.far = r * 30;
    this.camera.updateProjectionMatrix();
    this.home(false);
  }

  clear() {
    for (const m of [...this.group.children, ...this.pickScene.children] as THREE.Mesh[]) {
      m.geometry.dispose();
    }
    this.group.clear();
    this.pickScene.clear();
    this.stateTex?.dispose();
    this.boxTex?.dispose();
  }

  private ghostOn = true;
  setGhost(on: boolean) {
    this.ghostOn = on;
    for (const m of this.group.children) if (m.userData.ghost) m.visible = on;
    this.invalidate();
  }

  /** Horizontal section: hide everything above world height y (null = off). */
  setCut(y: number | null) {
    this.uniforms.uCut.value = y ?? 1e9;
    this.invalidate();
  }

  /** call after writing into `state` */
  commitState() {
    if (this.stateTex) this.stateTex.needsUpdate = true;
    this.invalidate();
  }

  home(animate = true) {
    const c = this.bounds.getCenter(new THREE.Vector3());
    const size = this.bounds.getSize(new THREE.Vector3());
    const r = Math.max(size.x, size.z) * 0.5 + size.y * 0.5;
    const dist = r / Math.tan((this.camera.fov * Math.PI) / 360) * 1.05;
    const dir = new THREE.Vector3(0.85, 0.55, 1.0).normalize();
    const target = c.clone();
    target.y = this.bounds.min.y + size.y * 0.35;
    this.flyTo(target.clone().addScaledVector(dir, dist), target, animate);
  }

  focus(elements: number[]) {
    if (!elements.length) return;
    const b = new THREE.Box3();
    const t = new THREE.Box3();
    for (const i of elements) {
      const o = i * 6;
      t.min.set(this.boxes[o], this.boxes[o + 1], this.boxes[o + 2]);
      t.max.set(this.boxes[o + 3], this.boxes[o + 4], this.boxes[o + 5]);
      if (isFinite(t.min.x)) b.union(t);
    }
    if (b.isEmpty()) return;
    b.intersect(this.bounds.clone().expandByScalar(5));
    const c = b.getCenter(new THREE.Vector3());
    const r = Math.max(4, b.getSize(new THREE.Vector3()).length() * 0.5);
    const dist = (r / Math.tan((this.camera.fov * Math.PI) / 360)) * 1.1;
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    if (dir.y < 0.25) dir.y = 0.25;
    dir.normalize();
    this.flyTo(c.clone().addScaledVector(dir, dist), c, true);
  }

  private flyTo(pos: THREE.Vector3, target: THREE.Vector3, animate: boolean) {
    if (!animate) {
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
      this.controls.update();
      this.invalidate();
      return;
    }
    this.fly = { from: this.camera.position.clone(), to: pos, tFrom: this.controls.target.clone(), tTo: target, t0: performance.now(), dur: 900 };
  }

  private makePickMaterial() {
    return new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.DoubleSide,
      vertexShader: COMMON_VERT + /* glsl */ `
        varying float vId;
        void main() {
          vec3 transformed = position;
          ${STATE_VERT('solid')}
          vId = eid;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          if (!drawn) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec4 vState; varying float vClipY; varying float vWorldY; varying float vId; uniform float uCut;
        void main() {
          if (vWorldY > vClipY || vWorldY > uCut) discard;
          float id = vId + 1.0;
          gl_FragColor = vec4(mod(id, 256.0), mod(floor(id / 256.0), 256.0), floor(id / 65536.0), 255.0) / 255.0;
        }`,
    });
  }

  pick(clientX: number, clientY: number): number {
    if (!this.elementCount) return -1;
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left, y = clientY - rect.top;
    const w = rect.width, h = rect.height;
    const d = Math.min(this.inset, h * 0.6);
    this.camera.setViewOffset(w, h + d, x, y + d, 1, 1);
    const prevBg = this.pickScene.background;
    this.pickScene.background = new THREE.Color(0, 0, 0);
    this.renderer.setRenderTarget(this.pickTarget);
    this.renderer.render(this.pickScene, this.camera);
    const px = new Uint8Array(4);
    this.renderer.readRenderTargetPixels(this.pickTarget, 0, 0, 1, 1, px);
    this.renderer.setRenderTarget(null);
    this.applyInset();
    this.pickScene.background = prevBg;
    this.invalidate();
    const id = px[0] + px[1] * 256 + px[2] * 65536;
    return id - 1;
  }
}

/** Ignore stray far-away elements (legend families, site props) when framing the view. */
function robustBounds(model: ModelData, fallback: THREE.Box3) {
  const xs: number[] = [], ys: number[] = [], zs: number[] = [];
  for (const e of model.elements) {
    if (!isFinite(e.box[0])) continue;
    xs.push((e.box[0] + e.box[3]) / 2);
    ys.push(e.box[1], e.box[4]);
    zs.push((e.box[2] + e.box[5]) / 2);
  }
  if (xs.length < 10) return fallback;
  const q = (a: number[], f: number) => {
    a.sort((x, y) => x - y);
    return a[Math.floor((a.length - 1) * f)];
  };
  const b = new THREE.Box3(
    new THREE.Vector3(q(xs, 0.005), q(ys, 0.002), q(zs, 0.005)),
    new THREE.Vector3(q(xs, 0.995), q(ys, 0.998), q(zs, 0.995)),
  );
  return b.expandByScalar(2);
}
