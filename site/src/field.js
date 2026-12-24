// The "meaning space": every demo product floats at the place the search's own meaning model puts it
// (its first three principal directions), drawn as a textile swatch. A search becomes a point in the same
// space, and threads run from it to the products the merged search ranks highest.
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, PlaneGeometry, MeshBasicMaterial, CanvasTexture,
  SRGBColorSpace, Points, BufferGeometry, Float32BufferAttribute, PointsMaterial, Vector3, QuadraticBezierCurve3,
  Color, SphereGeometry, RingGeometry, DoubleSide, AdditiveBlending, Line2, LineGeometry, LineMaterial,
} from "three";
import { swatchImage } from "./pattern.js";

const SPREAD = new Vector3(5.2, 3.1, 3.4);
const ease = (a, b, t) => a + (b - a) * t;

export class MeaningField {
  constructor(canvas, index, { threads = 6, labels = null, palette = {}, interactive = true, shift = 0, tile = 1 } = {}) {
    this.shift = shift;
    this.labelMinX = 0;
    this.tileSize = tile;
    this.canvas = canvas;
    this.index = index;
    this.maxThreads = threads;
    this.labelsEl = labels;
    this.pal = { thread: "#2ec4b6", star: "#2ec4b6", dust: "#22101c", ...palette };
    this.reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.scene = new Scene();
    this.camera = new PerspectiveCamera(38, 1, 0.1, 100);
    this.camera.position.set(0, 0, 11.5);
    this.world = new Group();
    this.scene.add(this.world);
    this.tiles = new Map();
    this.threads = [];
    this.pointer = { x: 0, y: 0 };
    this.spin = 0;
    this.focus = new Vector3();
    this.focusTarget = new Vector3();
    this.active = null;
    this.visible = true;
    this.clock = 0;
    this._dust();
    this._star();
    this._tiles();
    if (interactive) addEventListener("pointermove", (e) => {
      this.pointer.x = (e.clientX / innerWidth) * 2 - 1;
      this.pointer.y = (e.clientY / innerHeight) * 2 - 1;
    }, { passive: true });
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.io = new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; });
    this.io.observe(canvas);
    this.resize();
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  _dust() {
    const n = 900, pos = [];
    for (let i = 0; i < n; i++) {
      // fibres: short runs of points, like loose threads drifting
      const x = (Math.random() * 2 - 1) * 9, y = (Math.random() * 2 - 1) * 5.5, z = (Math.random() * 2 - 1) * 6;
      pos.push(x, y, z);
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(pos, 3));
    this.dust = new Points(g, new PointsMaterial({ color: new Color(this.pal.dust), size: 0.035, transparent: true, opacity: 0.45, depthWrite: false }));
    this.scene.add(this.dust);
  }

  _star() {
    this.star = new Group();
    const core = new Mesh(new SphereGeometry(0.13, 24, 16), new MeshBasicMaterial({ color: this.pal.star }));
    this.ring = new Mesh(new RingGeometry(0.22, 0.26, 48), new MeshBasicMaterial({ color: this.pal.star, side: DoubleSide, transparent: true, opacity: 0.8 }));
    this.halo = new Mesh(new RingGeometry(0.3, 0.7, 48), new MeshBasicMaterial({ color: this.pal.star, side: DoubleSide, transparent: true, opacity: 0.18, blending: AdditiveBlending, depthWrite: false }));
    this.star.add(core, this.ring, this.halo);
    this.star.scale.setScalar(0.001);
    this.world.add(this.star);
  }

  async _tiles() {
    const geo = new PlaneGeometry(0.5 * this.tileSize, 0.66 * this.tileSize);
    await Promise.all(this.index.products.map(async (p) => {
      const img = await swatchImage(p, 240, 320);
      const c = document.createElement("canvas");
      c.width = 240; c.height = 320;
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      const tex = new CanvasTexture(c);
      tex.colorSpace = SRGBColorSpace;
      tex.anisotropy = 4;
      const m = new Mesh(geo, new MeshBasicMaterial({ map: tex, transparent: true, opacity: 1, side: DoubleSide }));
      const home = new Vector3(p.pos[0] * SPREAD.x, p.pos[1] * SPREAD.y, p.pos[2] * SPREAD.z);
      m.position.copy(home);
      m.userData = { p, home, phase: Math.random() * Math.PI * 2, glow: 0, dim: 0, scale: 1 };
      this.world.add(m);
      this.tiles.set(p.id, m);
    }));
    this.ready = true;
    if (this._pending) { const r = this._pending; this._pending = null; this.show(r); }
  }

  resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // keep the whole space in view on tall phone screens
    const a = w / h;
    this.camera.position.z = a < 0.8 ? 17 : a < 1.2 ? 14 : 12.5;
    // on wide screens, draw the space to the right of the text
    const sx = a > 1.2 ? this.shift : 0;
    this.labelMinX = sx ? 0.5 : 0;
    // on tall screens, lift the space above the text
    const sy = a < 0.8 && this.shift ? 0.2 : 0;
    if (sx || sy) this.camera.setViewOffset(w, h, -w * sx, h * sy, w, h); else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    for (const t of this.threads) t.material.resolution.set(w, h);
  }

  // res: a result from engine.search()
  show(res) {
    if (!this.ready) { this._pending = res; return; }
    this.clear();
    if (!res || !res.results.length) return;
    this.active = res;
    const q = new Vector3(res.qpos[0] * SPREAD.x, res.qpos[1] * SPREAD.y, res.qpos[2] * SPREAD.z);
    this.star.position.copy(q);
    this.star.userData.born = this.clock;
    const top = res.results.slice(0, this.maxThreads);
    const ids = new Set(top.map((r) => r.id));
    for (const [id, m] of this.tiles) m.userData.dim = ids.has(id) ? 0 : 1;
    this.focusTarget.copy(q).multiplyScalar(0.35);
    top.forEach((r, i) => {
      const m = this.tiles.get(r.id);
      if (!m) return;
      m.userData.glow = 1 - i / (top.length + 1);
      const a = q, b = m.userData.home;
      const mid = a.clone().lerp(b, 0.5).add(new Vector3(0, 0.6 + i * 0.15, 0.4));
      const pts = new QuadraticBezierCurve3(a, mid, b).getPoints(48);
      const geo = new LineGeometry();
      geo.setPositions(pts.flatMap((v) => [v.x, v.y, v.z]));
      const mat = new LineMaterial({ color: new Color(this.pal.thread).getHex(), linewidth: i === 0 ? 3.2 : 2, transparent: true, opacity: i === 0 ? 1 : 0.75, worldUnits: false });
      mat.resolution.set(this.canvas.clientWidth, this.canvas.clientHeight);
      const line = new Line2(geo, mat);
      line.userData = { born: this.clock + i * 0.09, n: pts.length - 1 };
      geo.instanceCount = 0;
      this.world.add(line);
      this.threads.push(line);
    });
  }

  clear() {
    for (const t of this.threads) { this.world.remove(t); t.geometry.dispose(); t.material.dispose(); }
    this.threads = [];
    this.active = null;
    for (const m of this.tiles.values()) { m.userData.glow = 0; m.userData.dim = 0; }
    this.focusTarget.set(0, 0, 0);
    if (this.labelsEl) this.labelsEl.innerHTML = "";
  }

  _loop(t) {
    requestAnimationFrame(this._loop);
    if (!this.visible) return;
    const dt = Math.min(0.05, (t - (this._t || t)) / 1000);
    this._t = t;
    this.clock += dt;
    const k = 1 - Math.pow(0.002, dt);
    const still = this.reduced;
    this.spin += dt * (this.active ? 0.02 : 0.07) * (still ? 0 : 1);
    this.world.rotation.y = Math.sin(this.spin) * 0.55 + this.pointer.x * 0.18;
    this.world.rotation.x = this.pointer.y * 0.1;
    this.focus.lerp(this.focusTarget, k * 0.6);
    this.camera.lookAt(this.focus);
    this.dust.rotation.y += dt * 0.01;
    for (const m of this.tiles.values()) {
      const u = m.userData;
      const bob = still ? 0 : Math.sin(this.clock * 0.8 + u.phase) * 0.06;
      m.position.set(u.home.x, u.home.y + bob, u.home.z);
      u.scale = ease(u.scale, 1 + u.glow * 0.9, k);
      m.scale.setScalar(u.scale);
      m.material.opacity = ease(m.material.opacity, u.dim ? 0.22 : 1, k);
      m.quaternion.copy(this.camera.quaternion);
      m.rotateZ(Math.sin(this.clock * 0.5 + u.phase) * 0.05);
    }
    const s = this.active ? Math.min(1, (this.clock - (this.star.userData.born || 0)) * 3) : 0;
    this.star.scale.setScalar(ease(this.star.scale.x, s || 0.001, k));
    this.star.quaternion.copy(this.camera.quaternion);
    this.halo.scale.setScalar(1 + Math.sin(this.clock * 3) * 0.15);
    for (const l of this.threads) {
      const p = Math.max(0, Math.min(1, (this.clock - l.userData.born) * 1.6));
      l.geometry.instanceCount = Math.round(p * l.userData.n);
    }
    this.renderer.render(this.scene, this.camera);
    this._labels();
  }

  _labels() {
    if (!this.labelsEl || !this.active) return;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const top = this.active.results.slice(0, 3);
    if (this.labelsEl.childElementCount !== top.length) {
      this.labelsEl.innerHTML = top.map((_, i) => `<div class="tag${i ? "" : " first"}"><b></b><span></span></div>`).join("");
      top.forEach((r, i) => {
        const el = this.labelsEl.children[i];
        el.querySelector("b").textContent = r.title;
        el.querySelector("span").textContent = r.price != null ? "Rs " + r.price.toLocaleString("en-PK") : "";
      });
    }
    const v = new Vector3();
    top.forEach((r, i) => {
      const m = this.tiles.get(r.id);
      if (!m) return;
      m.getWorldPosition(v).project(this.camera);
      const el = this.labelsEl.children[i];
      const x = (v.x * 0.5 + 0.5) * w, y = (-v.y * 0.5 + 0.5) * h;
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      // keep labels off the text column (labelMinX is a share of the width)
      const room = x > w * (this.labelMinX || 0) && x < w - 60 && y > 40 && y < h - 30;
      el.style.opacity = room ? Math.max(0, Math.min(1, (this.clock - (this.star.userData.born || 0)) * 1.5 - i * 0.3)) : 0;
    });
  }
}
