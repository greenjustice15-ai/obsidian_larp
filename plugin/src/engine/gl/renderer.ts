// WebGL2 renderer: instanced point sprites (nodes from textures, dust from attributes),
// instanced curved edge quads, hairline decor lines, star points and an optional
// half/quarter-res bloom pass. All animation runs in shaders from uniforms.

import { Program, stages, UVal } from "./program";
import commonSrc from "./shaders/common.glsl";
import pointsVert from "./shaders/points.vert.glsl";
import pointsFrag from "./shaders/points.frag.glsl";
import edgesVert from "./shaders/edges.vert.glsl";
import edgesFrag from "./shaders/edges.frag.glsl";
import linesSrc from "./shaders/lines.glsl";
import postSrc from "./shaders/post.glsl";

export const TEX_W = 1024;
const HEAD = "#version 300 es\nprecision highp float;\nprecision highp int;\n";
export const EDGE_SEGS = 10;

export interface FrameUniforms {
  shared: Record<string, UVal>;
  points: Record<string, UVal>;
  edges: Record<string, UVal>;
  additive: boolean;
  dustCount: number;
  edgeCount: number;
  drawEdges: boolean;
  drawDust: boolean;
  decorAlpha: number;
  decorColor: number[];
  starAlpha: number;
  bloom: { on: boolean; strength: number; threshold: number; scale: number };
}

interface Target {
  fb: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

export class Renderer {
  readonly gl: WebGL2RenderingContext;
  private pPoints: Program;
  private pEdges: Program;
  private pLines: Program;
  private pBright: Program;
  private pBlur: Program;
  private pComp: Program;
  private texPosA: WebGLTexture;
  private texPosB: WebGLTexture;
  private texStyle: WebGLTexture;
  private texStyleOld: WebGLTexture;
  private texState: WebGLTexture;
  private vaoNodes: WebGLVertexArrayObject;
  private vaoDust: WebGLVertexArrayObject;
  private vaoEdges: WebGLVertexArrayObject;
  private vaoDecor: WebGLVertexArrayObject;
  private vaoStars: WebGLVertexArrayObject;
  private vaoQuad: WebGLVertexArrayObject;
  private bufNodeInst: WebGLBuffer;
  private bufDust: WebGLBuffer;
  private bufEdges: WebGLBuffer;
  private bufDecor: WebGLBuffer;
  private bufStars: WebGLBuffer;
  private texH = 1;
  nodeCount = 0;
  dustCount = 0;
  edgeCount = 0;
  private decorCount = 0;
  private starCount = 0;
  private scene: Target | null = null;
  private ping: Target | null = null;
  private pong: Target | null = null;
  private halfFloat = false;
  width = 1;
  height = 1;
  gpuBytes = 0;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
    });
    if (!gl) throw new Error("WebGL2 is not available");
    this.gl = gl;
    this.halfFloat = !!gl.getExtension("EXT_color_buffer_float") || !!gl.getExtension("EXT_color_buffer_half_float");
    const common = commonSrc;
    this.pPoints = new Program(gl, HEAD + common + pointsVert, HEAD + pointsFrag, "points");
    this.pEdges = new Program(gl, HEAD + common + edgesVert, HEAD + edgesFrag, "edges");
    const ls = stages(linesSrc);
    this.pLines = new Program(gl, HEAD + ls.vert, HEAD + ls.frag, "lines");
    const ps = stages(postSrc);
    this.pBright = new Program(gl, HEAD + ps.vert, HEAD + ps.bright, "bright");
    this.pBlur = new Program(gl, HEAD + ps.vert, HEAD + ps.blur, "blur");
    this.pComp = new Program(gl, HEAD + ps.vert, HEAD + ps.composite, "composite");

    this.texPosA = this.makeTex(true);
    this.texPosB = this.makeTex(true);
    this.texStyle = this.makeTex(true);
    this.texStyleOld = this.makeTex(true);
    this.texState = this.makeTex(false);

    // shared quad corners for sprites
    const corners = new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]);
    const bufCorners = this.buffer(corners);
    // edge segment mesh
    const seg: number[] = [];
    for (let s = 0; s < EDGE_SEGS; s++) {
      const t0 = s / EDGE_SEGS;
      const t1 = (s + 1) / EDGE_SEGS;
      seg.push(t0, -1, t1, -1, t1, 1, t0, -1, t1, 1, t0, 1);
    }
    const bufSeg = this.buffer(new Float32Array(seg));
    this.bufNodeInst = gl.createBuffer()!;
    this.bufDust = gl.createBuffer()!;
    this.bufEdges = gl.createBuffer()!;
    this.bufDecor = gl.createBuffer()!;
    this.bufStars = gl.createBuffer()!;

    const P = this.pPoints;
    // nodes VAO: corners + (owner, seed, kind) per instance
    this.vaoNodes = gl.createVertexArray()!;
    gl.bindVertexArray(this.vaoNodes);
    this.attrib(P.attr("aCorner"), bufCorners, 2, 8, 0, 0);
    this.attrib(P.attr("aOwner"), this.bufNodeInst, 1, 12, 0, 1);
    this.attrib(P.attr("aSeed"), this.bufNodeInst, 1, 12, 4, 1);
    this.attrib(P.attr("aKind"), this.bufNodeInst, 1, 12, 8, 1);
    this.constAttr(P.attr("aPosA"), 4);
    this.constAttr(P.attr("aPosB"), 3);
    // dust VAO: posA(4) posB(3) owner seed kind = 10 floats
    this.vaoDust = gl.createVertexArray()!;
    gl.bindVertexArray(this.vaoDust);
    this.attrib(P.attr("aCorner"), bufCorners, 2, 8, 0, 0);
    this.attrib(P.attr("aPosA"), this.bufDust, 4, 40, 0, 1);
    this.attrib(P.attr("aPosB"), this.bufDust, 3, 40, 16, 1);
    this.attrib(P.attr("aOwner"), this.bufDust, 1, 40, 28, 1);
    this.attrib(P.attr("aSeed"), this.bufDust, 1, 40, 32, 1);
    this.attrib(P.attr("aKind"), this.bufDust, 1, 40, 36, 1);
    // edges VAO
    const E = this.pEdges;
    this.vaoEdges = gl.createVertexArray()!;
    gl.bindVertexArray(this.vaoEdges);
    this.attrib(E.attr("aSeg"), bufSeg, 2, 8, 0, 0);
    this.attrib(E.attr("aEdge"), this.bufEdges, 4, 20, 0, 1);
    this.attrib(E.attr("aSeed"), this.bufEdges, 1, 20, 16, 1);
    // decor lines + stars: pos(3) alpha(1)
    const L = this.pLines;
    this.vaoDecor = gl.createVertexArray()!;
    gl.bindVertexArray(this.vaoDecor);
    this.attrib(L.attr("aPos"), this.bufDecor, 3, 16, 0, 0);
    this.attrib(L.attr("aAlpha"), this.bufDecor, 1, 16, 12, 0);
    this.vaoStars = gl.createVertexArray()!;
    gl.bindVertexArray(this.vaoStars);
    this.attrib(L.attr("aPos"), this.bufStars, 3, 16, 0, 0);
    this.attrib(L.attr("aAlpha"), this.bufStars, 1, 16, 12, 0);
    // fullscreen quad
    this.vaoQuad = gl.createVertexArray()!;
    gl.bindVertexArray(this.vaoQuad);
    const bq = this.buffer(new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]));
    this.attrib(this.pComp.attr("aPos"), bq, 2, 8, 0, 0);
    gl.bindVertexArray(null);
  }

  private buffer(data: Float32Array): WebGLBuffer {
    const gl = this.gl;
    const b = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    return b;
  }

  private attrib(loc: number, buf: WebGLBuffer, size: number, stride: number, offset: number, divisor: number): void {
    if (loc < 0) return;
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset);
    gl.vertexAttribDivisor(loc, divisor);
  }

  private constAttr(loc: number, size: number): void {
    if (loc < 0) return;
    this.gl.disableVertexAttribArray(loc);
    if (size === 4) this.gl.vertexAttrib4f(loc, 0, 0, 0, 0);
    else this.gl.vertexAttrib3f(loc, 0, 0, 0);
  }

  private makeTex(float: boolean): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1, 1, 0, gl.RGBA, gl.FLOAT, new Float32Array(4));
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    return t;
  }

  /** Allocate node textures + instance buffer for n nodes. */
  setNodeCount(n: number, seeds: Float32Array): void {
    const gl = this.gl;
    this.nodeCount = n;
    this.texH = Math.max(1, Math.ceil(n / TEX_W));
    const floats = TEX_W * this.texH * 4;
    for (const t of [this.texPosA, this.texPosB, this.texStyle, this.texStyleOld]) {
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, TEX_W, this.texH, 0, gl.RGBA, gl.FLOAT, new Float32Array(floats));
    }
    gl.bindTexture(gl.TEXTURE_2D, this.texState);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, TEX_W, this.texH, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(floats));
    const inst = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      inst[i * 3] = i;
      inst[i * 3 + 1] = seeds[i] ?? 0;
      inst[i * 3 + 2] = 0;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufNodeInst);
    gl.bufferData(gl.ARRAY_BUFFER, inst, gl.STATIC_DRAW);
    this.updateGpuBytes();
  }

  private uploadTex(tex: WebGLTexture, data: Float32Array | Uint8Array): void {
    const gl = this.gl;
    const need = TEX_W * this.texH * 4;
    let d = data;
    if (data.length < need) {
      d = data instanceof Float32Array ? new Float32Array(need) : new Uint8Array(need);
      d.set(data);
    }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (d instanceof Float32Array) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEX_W, this.texH, gl.RGBA, gl.FLOAT, d);
    else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEX_W, this.texH, gl.RGBA, gl.UNSIGNED_BYTE, d);
  }

  uploadPosA(d: Float32Array): void {
    this.uploadTex(this.texPosA, d);
  }
  uploadPosB(d: Float32Array): void {
    this.uploadTex(this.texPosB, d);
  }
  uploadStyle(d: Float32Array, old?: Float32Array): void {
    this.uploadTex(this.texStyle, d);
    if (old) this.uploadTex(this.texStyleOld, old);
  }
  uploadState(d: Uint8Array): void {
    this.uploadTex(this.texState, d);
  }

  /** Update one node's from+to position (drag-to-pin). */
  setNodePos(i: number, x: number, y: number, z: number, stagger: number, birth: number): void {
    const gl = this.gl;
    const xy = [i % TEX_W, Math.floor(i / TEX_W)];
    gl.bindTexture(gl.TEXTURE_2D, this.texPosA);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, xy[0], xy[1], 1, 1, gl.RGBA, gl.FLOAT, new Float32Array([x, y, z, stagger]));
    gl.bindTexture(gl.TEXTURE_2D, this.texPosB);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, xy[0], xy[1], 1, 1, gl.RGBA, gl.FLOAT, new Float32Array([x, y, z, birth]));
  }

  /** Dust buffer: 10 floats per particle (posA xyz, stagger, posB xyz, owner, seed, kind). */
  uploadDust(d: Float32Array, count: number): void {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufDust);
    gl.bufferData(gl.ARRAY_BUFFER, d, gl.DYNAMIC_DRAW);
    this.dustCount = count;
    this.updateGpuBytes();
  }

  /** Edges: 5 floats per edge (from, to, kind, weight, seed). */
  uploadEdges(d: Float32Array, count: number): void {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufEdges);
    gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW);
    this.edgeCount = count;
    this.updateGpuBytes();
  }

  /** Decor hairlines (GL_LINES), 4 floats per vertex (xyz, alpha). */
  uploadDecor(d: Float32Array): void {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufDecor);
    gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW);
    this.decorCount = d.length / 4;
  }

  uploadStars(d: Float32Array): void {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufStars);
    gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW);
    this.starCount = d.length / 4;
  }

  private updateGpuBytes(): void {
    this.gpuBytes = TEX_W * this.texH * (16 * 4 + 4) + this.dustCount * 40 + this.edgeCount * 20 + this.nodeCount * 12;
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round(cssH * dpr));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.freeTargets();
  }

  private freeTargets(): void {
    const gl = this.gl;
    for (const t of [this.scene, this.ping, this.pong]) {
      if (t) {
        gl.deleteFramebuffer(t.fb);
        gl.deleteTexture(t.tex);
      }
    }
    this.scene = this.ping = this.pong = null;
  }

  private target(w: number, h: number): Target {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (this.halfFloat) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fb, tex, w, h };
  }

  private bindTextures(p: Program): void {
    const gl = this.gl;
    const list: [string, WebGLTexture][] = [
      ["uPosA", this.texPosA],
      ["uPosB", this.texPosB],
      ["uStyle", this.texStyle],
      ["uStyleOld", this.texStyleOld],
      ["uState", this.texState],
    ];
    list.forEach(([name, t], i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, t);
      p.set({ [name]: i });
    });
    p.set({ uTexW: TEX_W });
  }

  render(f: FrameUniforms): void {
    const gl = this.gl;
    const bloom = f.bloom.on && f.additive;
    if (bloom) {
      if (!this.scene) {
        this.scene = this.target(this.width, this.height);
        const bw = Math.max(1, Math.round(this.width * f.bloom.scale));
        const bh = Math.max(1, Math.round(this.height * f.bloom.scale));
        this.ping = this.target(bw, bh);
        this.pong = this.target(bw, bh);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene.fb);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl.viewport(0, 0, this.width, this.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    if (f.additive) gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const shared = f.shared;
    // stars
    if (this.starCount > 0 && f.starAlpha > 0) {
      const L = this.pLines;
      L.use();
      L.set({ uView: shared.uView, uProj: shared.uProj, uColor: [0.8, 0.85, 1.0], uAlpha: f.starAlpha, uPointSize: 2.0, uRound: true });
      gl.bindVertexArray(this.vaoStars);
      gl.drawArrays(gl.POINTS, 0, this.starCount);
    }
    // decor
    if (this.decorCount > 0 && f.decorAlpha > 0.003) {
      const L = this.pLines;
      L.use();
      L.set({ uView: shared.uView, uProj: shared.uProj, uColor: f.decorColor, uAlpha: f.decorAlpha, uPointSize: 1, uRound: false });
      gl.bindVertexArray(this.vaoDecor);
      gl.drawArrays(gl.LINES, 0, this.decorCount);
    }
    // edges
    if (f.drawEdges && this.edgeCount > 0 && this.nodeCount > 0) {
      const E = this.pEdges;
      E.use();
      this.bindTextures(E);
      E.set(shared);
      E.set(f.edges);
      E.set({ uAdditive: f.additive });
      gl.bindVertexArray(this.vaoEdges);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, EDGE_SEGS * 6, Math.min(f.edgeCount, this.edgeCount));
    }
    // dust then nodes (nodes on top)
    if (this.nodeCount > 0) {
      const P = this.pPoints;
      P.use();
      this.bindTextures(P);
      P.set(shared);
      P.set(f.points);
      P.set({ uAdditive: f.additive });
      if (f.drawDust && this.dustCount > 0) {
        P.set({ uNodePass: false });
        gl.bindVertexArray(this.vaoDust);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, Math.min(f.dustCount, this.dustCount));
      }
      P.set({ uNodePass: true });
      gl.bindVertexArray(this.vaoNodes);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.nodeCount);
    }
    gl.bindVertexArray(null);

    if (bloom && this.scene && this.ping && this.pong) {
      gl.disable(gl.BLEND);
      const pw = this.ping.w;
      const ph = this.ping.h;
      gl.bindVertexArray(this.vaoQuad);
      // bright pass
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.ping.fb);
      gl.viewport(0, 0, pw, ph);
      this.pBright.use();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.scene.tex);
      this.pBright.set({ uTex: 0, uThreshold: f.bloom.threshold });
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      // blur x2
      this.pBlur.use();
      for (let i = 0; i < 2; i++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.pong.fb);
        gl.bindTexture(gl.TEXTURE_2D, this.ping.tex);
        this.pBlur.set({ uTex: 0, uDir: [(1 + i) / pw, 0] });
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.ping.fb);
        gl.bindTexture(gl.TEXTURE_2D, this.pong.tex);
        this.pBlur.set({ uTex: 0, uDir: [0, (1 + i) / ph] });
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
      // composite
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.width, this.height);
      this.pComp.use();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.scene.tex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.ping.tex);
      this.pComp.set({ uScene: 0, uBloom: 1, uBloomStrength: f.bloom.strength });
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.bindVertexArray(null);
    }
  }

  /** Invalidate bloom targets (e.g. when the bloom resolution changes). */
  resetTargets(): void {
    this.freeTargets();
  }

  dispose(): void {
    const gl = this.gl;
    this.freeTargets();
    for (const p of [this.pPoints, this.pEdges, this.pLines, this.pBright, this.pBlur, this.pComp]) p.dispose();
    for (const t of [this.texPosA, this.texPosB, this.texStyle, this.texStyleOld, this.texState]) gl.deleteTexture(t);
    for (const b of [this.bufNodeInst, this.bufDust, this.bufEdges, this.bufDecor, this.bufStars]) gl.deleteBuffer(b);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
