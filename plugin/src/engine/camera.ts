// Orbit camera with inertia, smooth focus flights, auto-rotate and mouse parallax.

export type V3 = [number, number, number];

export class Camera {
  yaw = 0;
  pitch = 0.08;
  dist = 4.2;
  target: V3 = [0, -0.25, 0];
  vyaw = 0;
  vpitch = 0;
  ortho = false;
  fov = 40;
  locked2d = false;
  parallax: [number, number] = [0, 0];
  /** flight easing: smooth (ease-out), inout or linear */
  ease = "smooth";
  private tween: { from: { yaw: number; pitch: number; dist: number; target: V3 }; to: { yaw: number; pitch: number; dist: number; target: V3 }; t: number; dur: number } | null = null;

  view = new Float32Array(16);
  proj = new Float32Array(16);
  eye: V3 = [0, 0, 0];

  get animating(): boolean {
    return this.tween !== null || Math.abs(this.vyaw) > 1e-5 || Math.abs(this.vpitch) > 1e-5;
  }

  orbit(dx: number, dy: number): void {
    if (this.locked2d) return;
    this.tween = null;
    this.yaw -= dx;
    this.pitch = clamp(this.pitch + dy, -1.5, 1.5);
    this.vyaw = -dx;
    this.vpitch = dy;
  }

  pan(dx: number, dy: number): void {
    this.tween = null;
    const r = this.right();
    const u = this.up();
    const k = this.dist * 0.9;
    for (let a = 0; a < 3; a++) this.target[a] += (-r[a] * dx + u[a] * dy) * k;
  }

  zoom(factor: number, min: number, max: number): void {
    this.tween = null;
    this.dist = clamp(this.dist * factor, min, max);
  }

  flyTo(to: Partial<{ yaw: number; pitch: number; dist: number; target: V3 }>, dur: number): void {
    const from = { yaw: this.yaw, pitch: this.pitch, dist: this.dist, target: [...this.target] as V3 };
    const dest = { yaw: to.yaw ?? this.yaw, pitch: to.pitch ?? this.pitch, dist: to.dist ?? this.dist, target: to.target ?? ([...this.target] as V3) };
    // shortest yaw path
    let dy = dest.yaw - from.yaw;
    dy = ((dy + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    dest.yaw = from.yaw + dy;
    this.vyaw = this.vpitch = 0;
    if (dur <= 0.001) {
      this.yaw = dest.yaw;
      this.pitch = dest.pitch;
      this.dist = dest.dist;
      this.target = dest.target;
      this.tween = null;
      return;
    }
    this.tween = { from, to: dest, t: 0, dur };
  }

  /** Advance animation state by dt seconds. Returns true while something moves. */
  step(dt: number, inertia: number): boolean {
    let moving = false;
    if (this.tween) {
      const tw = this.tween;
      tw.t = Math.min(1, tw.t + dt / tw.dur);
      // critically-damped-ish spring feel: ease-out-quint with slight overshoot-free settle
      const t = tw.t;
      const e = this.ease === "linear" ? t : this.ease === "inout" ? (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2) : 1 - Math.pow(1 - t, 4);
      this.yaw = lerp(tw.from.yaw, tw.to.yaw, e);
      this.pitch = lerp(tw.from.pitch, tw.to.pitch, e);
      this.dist = lerp(tw.from.dist, tw.to.dist, e);
      for (let a = 0; a < 3; a++) this.target[a] = lerp(tw.from.target[a], tw.to.target[a], e);
      if (tw.t >= 1) this.tween = null;
      moving = true;
    } else if (Math.abs(this.vyaw) > 1e-5 || Math.abs(this.vpitch) > 1e-5) {
      const k = Math.pow(inertia, dt * 60);
      this.vyaw *= k;
      this.vpitch *= k;
      if (inertia <= 0.001) this.vyaw = this.vpitch = 0;
      this.yaw += this.vyaw;
      this.pitch = clamp(this.pitch + this.vpitch, -1.5, 1.5);
      if (Math.abs(this.vyaw) < 1e-5) this.vyaw = 0;
      if (Math.abs(this.vpitch) < 1e-5) this.vpitch = 0;
      moving = true;
    }
    return moving;
  }

  right(): V3 {
    return [Math.cos(this.yaw), 0, -Math.sin(this.yaw)];
  }
  up(): V3 {
    const sp = Math.sin(this.pitch), cp = Math.cos(this.pitch);
    return [-Math.sin(this.yaw) * sp, cp, -Math.cos(this.yaw) * sp];
  }

  update(aspect: number): void {
    const yaw = this.yaw + this.parallax[0];
    const pitch = clamp(this.pitch + this.parallax[1], -1.55, 1.55);
    const cp = Math.cos(pitch);
    this.eye = [
      this.target[0] + this.dist * Math.sin(yaw) * cp,
      this.target[1] + this.dist * Math.sin(pitch),
      this.target[2] + this.dist * Math.cos(yaw) * cp,
    ];
    lookAt(this.view, this.eye, this.target, [0, 1, 0]);
    if (this.ortho) {
      const h = this.dist * Math.tan((this.fov * Math.PI) / 360);
      orthographic(this.proj, -h * aspect, h * aspect, -h, h, 0.01, 200);
    } else {
      perspective(this.proj, (this.fov * Math.PI) / 180, aspect, 0.01, 200);
    }
  }

  /** Pixel scale so size_px = size_world * pxScale / depth (or * pxScale in ortho). */
  pxScale(viewportH: number): number {
    if (this.ortho) return viewportH / (2 * this.dist * Math.tan((this.fov * Math.PI) / 360));
    return this.proj[5] * viewportH * 0.5;
  }

  /** Project to CSS pixels; returns [x, y, depth] or null when behind the camera. */
  project(p: V3, w: number, h: number, out: Float32Array | number[] = [0, 0, 0]): typeof out | null {
    const v = this.view, P = this.proj;
    const x = v[0] * p[0] + v[4] * p[1] + v[8] * p[2] + v[12];
    const y = v[1] * p[0] + v[5] * p[1] + v[9] * p[2] + v[13];
    const z = v[2] * p[0] + v[6] * p[1] + v[10] * p[2] + v[14];
    const cx = P[0] * x + P[4] * y + P[8] * z + P[12];
    const cy = P[1] * x + P[5] * y + P[9] * z + P[13];
    const cw = P[3] * x + P[7] * y + P[11] * z + P[15];
    if (cw <= 1e-4) return null;
    out[0] = (cx / cw * 0.5 + 0.5) * w;
    out[1] = (1 - (cy / cw * 0.5 + 0.5)) * h;
    out[2] = -z;
    return out;
  }
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function lookAt(out: Float32Array, eye: V3, c: V3, up: V3): void {
  let zx = eye[0] - c[0], zy = eye[1] - c[1], zz = eye[2] - c[2];
  let l = Math.hypot(zx, zy, zz) || 1;
  zx /= l; zy /= l; zz /= l;
  let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
  l = Math.hypot(xx, xy, xz) || 1;
  xx /= l; xy /= l; xz /= l;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  out.set([xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0, -(xx * eye[0] + xy * eye[1] + xz * eye[2]), -(yx * eye[0] + yy * eye[1] + yz * eye[2]), -(zx * eye[0] + zy * eye[1] + zz * eye[2]), 1]);
}

function perspective(out: Float32Array, fovy: number, aspect: number, near: number, far: number): void {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  out.set([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
}

function orthographic(out: Float32Array, l: number, r: number, b: number, t: number, n: number, f: number): void {
  const lr = 1 / (l - r), bt = 1 / (b - t), nf = 1 / (n - f);
  out.set([-2 * lr, 0, 0, 0, 0, -2 * bt, 0, 0, 0, 0, 2 * nf, 0, (l + r) * lr, (t + b) * bt, (f + n) * nf, 1]);
}
