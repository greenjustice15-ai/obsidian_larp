// Mirror of the raw wasm ABI in core/src/lib.rs. Keep indices in sync.

export const P = {
  SEED: 0,
  RESOLUTION: 1,
  SIM_BLEND: 2,
  SIM_K: 3,
  DUST_PER_NODE: 4,
  MAX_DUST: 5,
  ORPHAN: 6,
  GAP: 7,
  FISSURE: 8,
  SULCI: 9,
  CEREBELLUM: 10,
  STEM: 11,
  SHELL_THICK: 12,
  ARMS: 13,
  SPREAD: 14,
  THICK: 15,
  REPULSION: 16,
  LINK: 17,
  GRAVITY: 18,
  DAMPING: 19,
  ITER: 20,
  GROUP_MODE: 21,
  DIM3: 22,
  W_FRONTAL: 23,
  MIN_CLUSTER: 29,
  MAX_CLUSTERS: 30,
  TWIST: 31,
  SPHERE_JITTER: 32,
  TAG_W: 33,
  DUST_SPREAD: 34,
  SHELL_SPACING: 35,
  CLOUD_CORE: 36,
  CLOUD_SPACING: 37,
  COUNT: 38,
} as const;

export const OUT = {
  LABELS: 0,
  PAGERANK: 1,
  SIM_PAIRS: 2,
  SIM_W: 3,
  DUST_OWNER: 4,
  NODES: 5,
  DUST: 6,
  STAGGER: 7,
  TIMINGS: 8,
  CLUSTER_POS: 9,
  DUST_KIND: 10,
  CLASS: 11,
  TERMS: 12,
} as const;

export const SHAPES = ["brain", "sphere", "galaxy", "force", "shells", "cloud"] as const;
export type ShapeId = (typeof SHAPES)[number];

/** Node kinds shared with Rust (anything but NOTE/CANVAS is placed in the stem). */
export const KIND = { NOTE: 0, ATTACHMENT: 1, TAG: 2, FOLDER: 3, UNRESOLVED: 4, CANVAS: 5 } as const;
/** Edge kinds (renderer). Rust only distinguishes link-like (0,1) from structural (2,3). */
export const EDGE = { LINK: 0, MUTUAL: 1, TAG: 2, FOLDER: 3, SIMILAR: 4 } as const;
export const CLASS = { MAIN: 0, ORPHAN: 1, AUX: 2 } as const;

export interface PackedInput {
  n: number;
  kinds: Uint8Array;
  groups: Int32Array;
  birth: Float32Array;
  weight: Float32Array;
  subs: Uint16Array;
  edgePairs: Uint32Array;
  edgeW: Float32Array;
  edgeKind: Uint8Array;
  text?: Uint8Array;
  textOff?: Uint32Array;
  dense?: Float32Array;
  denseDim?: number;
}

export interface BaseResult {
  k: number;
  labels: Uint32Array;
  pagerank: Float32Array;
  simPairs: Uint32Array;
  simW: Float32Array;
  dustOwner: Uint32Array;
  dustKind: Uint8Array;
  cls: Uint8Array;
  clusterPos: Float32Array;
  terms: string[];
  timings: Float32Array;
}

export interface ShapeResult {
  shape: number;
  nodes: Float32Array;
  dust: Float32Array;
  stagger: Float32Array;
  ms: number;
}

interface Exports {
  memory: WebAssembly.Memory;
  sy_alloc(len: number): number;
  sy_free(ptr: number, len: number): void;
  sy_new(): number;
  sy_drop(h: number): void;
  sy_set_nodes(h: number, n: number, kinds: number, groups: number, birth: number, weight: number, subs: number): void;
  sy_set_edges(h: number, m: number, pairs: number, w: number, kinds: number): void;
  sy_set_text(h: number, bytes: number, len: number, off: number): void;
  sy_set_dense(h: number, dim: number, data: number): void;
  sy_set_params(h: number, p: number, len: number): void;
  sy_run_base(h: number): number;
  sy_run_shape(h: number, shape: number): number;
  sy_stagger(h: number, mode: number): void;
  sy_out_ptr(h: number, id: number): number;
  sy_out_len(h: number, id: number): number;
}

type TA = Uint8Array | Uint16Array | Uint32Array | Int32Array | Float32Array;

/** Thin wrapper over the wasm instance (runs inside the worker, or in Node for benchmarks). */
export class Core {
  private x: Exports;
  private h: number;

  static async create(bytes: ArrayBuffer | Uint8Array): Promise<Core> {
    const now = typeof performance !== "undefined" ? () => performance.now() : () => Date.now();
    const { instance } = await WebAssembly.instantiate(bytes as BufferSource, { env: { sy_now: now } });
    return new Core(instance.exports as unknown as Exports);
  }

  private constructor(x: Exports) {
    this.x = x;
    this.h = x.sy_new();
  }

  private withBufs<R>(arrs: (TA | undefined)[], fn: (ptrs: number[]) => R): R {
    const ptrs: number[] = [];
    const lens: number[] = [];
    for (const a of arrs) {
      if (!a || a.byteLength === 0) {
        ptrs.push(0);
        lens.push(0);
        continue;
      }
      const p = this.x.sy_alloc(a.byteLength);
      new Uint8Array(this.x.memory.buffer, p, a.byteLength).set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
      ptrs.push(p);
      lens.push(a.byteLength);
    }
    try {
      return fn(ptrs);
    } finally {
      ptrs.forEach((p, i) => p && this.x.sy_free(p, lens[i]));
    }
  }

  private outBytes(id: number): Uint8Array {
    const p = this.x.sy_out_ptr(this.h, id);
    const l = this.x.sy_out_len(this.h, id);
    return new Uint8Array(this.x.memory.buffer, p, l).slice();
  }
  private outF32(id: number): Float32Array {
    const b = this.outBytes(id);
    return new Float32Array(b.buffer, 0, b.byteLength / 4);
  }
  private outU32(id: number): Uint32Array {
    const b = this.outBytes(id);
    return new Uint32Array(b.buffer, 0, b.byteLength / 4);
  }

  setInput(inp: PackedInput): void {
    const h = this.h;
    this.withBufs([inp.kinds, inp.groups, inp.birth, inp.weight, inp.subs], ([k, g, b, w, s]) =>
      this.x.sy_set_nodes(h, inp.n, k, g, b, w, s),
    );
    this.withBufs([inp.edgePairs, inp.edgeW, inp.edgeKind], ([p, w, k]) =>
      this.x.sy_set_edges(h, inp.edgeKind.length, p, w, k),
    );
    if (inp.text && inp.textOff) {
      const len = inp.text.byteLength;
      this.withBufs([inp.text, inp.textOff], ([t, o]) => this.x.sy_set_text(h, t, len, o));
    }
    if (inp.dense && inp.denseDim) {
      const dim = inp.denseDim;
      this.withBufs([inp.dense], ([d]) => this.x.sy_set_dense(h, dim, d));
    }
  }

  setParams(p: Float32Array): void {
    this.withBufs([p], ([ptr]) => this.x.sy_set_params(this.h, ptr, p.length));
  }

  runBase(): BaseResult {
    const k = this.x.sy_run_base(this.h);
    const terms = new TextDecoder().decode(this.outBytes(OUT.TERMS));
    return {
      k,
      labels: this.outU32(OUT.LABELS),
      pagerank: this.outF32(OUT.PAGERANK),
      simPairs: this.outU32(OUT.SIM_PAIRS),
      simW: this.outF32(OUT.SIM_W),
      dustOwner: this.outU32(OUT.DUST_OWNER),
      dustKind: this.outBytes(OUT.DUST_KIND),
      cls: this.outBytes(OUT.CLASS),
      clusterPos: this.outF32(OUT.CLUSTER_POS),
      terms: terms ? terms.split("\n").slice(0, k) : [],
      timings: this.outF32(OUT.TIMINGS),
    };
  }

  runShape(shape: number, staggerMode: number): ShapeResult {
    this.x.sy_run_shape(this.h, shape);
    this.x.sy_stagger(this.h, staggerMode);
    const t = this.outF32(OUT.TIMINGS);
    return {
      shape,
      nodes: this.outF32(OUT.NODES),
      dust: this.outF32(OUT.DUST),
      stagger: this.outF32(OUT.STAGGER),
      ms: t[4] ?? 0,
    };
  }

  dispose(): void {
    this.x.sy_drop(this.h);
  }
}
