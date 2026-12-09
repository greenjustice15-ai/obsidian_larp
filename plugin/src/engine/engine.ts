// Synapse engine: orchestrates data -> worker (Rust/WASM) -> WebGL2 renderer, the render
// loop (on demand, 0 fps when idle), interaction, settings and the view chrome.
// Obsidian-independent: the Obsidian view and the dev harness both implement `Host`.

import { Renderer, FrameUniforms } from "./gl/renderer";
import { Camera, V3 } from "./camera";
import { WorkerClient } from "./worker-client";
import { SHAPES, KIND, EDGE, CLASS, BaseResult, ShapeResult, PackedInput } from "./core-abi";
import { SCHEMA_BY_KEY, SHAPE_OPTS, accentOf, Settings, coerce, defaults, sectionDefaults, SectionId, validate, SETTINGS_VERSION, migrate } from "./settings/schema";
import { BUILTIN_PRESETS, Preset, applyPreset, snapshot, exportPreset, importPreset } from "./settings/presets";
import type { GraphData, Host, LayoutCache, NodeInfo, Scope, Store, OpenHow } from "./types";
import {
  adjacency, Adjacency, buildEdges, clusterNames, computeBirth, computeGroups, computeStyle, computeTimeState,
  FLAG, Groups, hashSeed, BASE_SIZE, folderKeyFn,
} from "./style";
import { runQuery } from "./search";
import { coreParams } from "./params";
import { resolveTheme, Theme } from "./theme/themes";
import { hexToRgb, rgbToHex } from "./theme/color";
import { el, svgEl, clear } from "./ui/dom";
import { Drawer } from "./ui/drawer";
import { Toolbar, HintBar, Legend, HoverCard, Timeline, Labels, Satellites, Satellite, Loading, messageState, LabelItem, Popover, popTitle, popItem, Dpad, FlyItem } from "./ui/chrome";
import { keyColors, folderColorKeys } from "./style";
import type { Bookmark, CameraPose } from "./types";

const QUALITY: Record<string, { dpr: number; points: number; edges: number }> = {
  low: { dpr: 1, points: 30000, edges: 8000 },
  medium: { dpr: 1.25, points: 80000, edges: 25000 },
  high: { dpr: 2, points: 200000, edges: 60000 },
  ultra: { dpr: 3, points: 400000, edges: 150000 },
  auto: { dpr: 2, points: 200000, edges: 60000 },
};
const STAGGER: Record<string, number> = { none: 0, cluster: 1, birth: 2, distance: 3, random: 4 };
const EASE: Record<string, number> = { linear: 0, cubic: 1, quint: 2, sine: 3 };
const VIEWS: Record<string, { yaw: number; pitch: number }> = {
  front: { yaw: 0, pitch: 0.06 },
  side: { yaw: Math.PI / 2, pitch: 0.06 },
  top: { yaw: 0, pitch: 1.5 },
  threeq: { yaw: 0.62, pitch: 0.28 },
};
/** Start view per shape for the "auto" setting. */
const SHAPE_VIEWS: Record<string, { yaw: number; pitch: number }> = {
  brain: VIEWS.side,
  sphere: VIEWS.threeq,
  galaxy: { yaw: 0.35, pitch: 0.95 },
  force: VIEWS.front,
  shells: VIEWS.threeq,
  cloud: { yaw: 0.35, pitch: 0.18 },
};
const LAYOUT_APPLY = new Set(["layout", "shape"]);

interface ShapeEntry {
  res: ShapeResult;
  stagger: string;
}

export class Engine {
  readonly root: HTMLElement;
  private canvas: HTMLCanvasElement;
  private renderer: Renderer | null = null;
  private camera = new Camera();
  private worker: WorkerClient | null = null;
  private s: Settings;
  private win: Window;
  private doc: Document;
  private theme!: Theme;
  private additive = true;

  // data
  private data: GraphData | null = null;
  private base: BaseResult | null = null;
  private adj: Adjacency | null = null;
  private names: string[] = [];
  private groups: Groups | null = null;
  private n = 0;
  private D = 0;
  private shapeCache = new Map<string, ShapeEntry>();
  private curShape = "brain";
  private prevShape = "";
  private birth: Float32Array = new Float32Array(0);
  private posA: Float32Array = new Float32Array(0);
  private posB: Float32Array = new Float32Array(0);
  private dust: Float32Array = new Float32Array(0);
  private style: Float32Array = new Float32Array(0);
  private state = new Uint8Array(0);
  private timeState = new Uint8Array(0);
  private clusterFrom: V3[] = [];
  private clusterTo: V3[] = [];
  private clusterSize: number[] = [];
  private hubs: number[] = [];
  private edgeCount = 0;
  private linkCount = 0;

  // animation
  private morphT = 1;
  private morphDur = 1.2;
  private styleMix = 1;
  private growT = 1;
  private growing = false;
  private growDir = 1;
  private growSpeedMul = 1;
  private growIntro = false;
  private time = 0;
  private lastFrame = 0;
  /** Next frame time allowed by the fps cap (accumulates, so 60 fps also hold on 144 Hz screens). */
  private nextDue = 0;
  private raf = 0;
  private paused = false;
  private visible = true;
  private focused = true;
  private lastInput = 0;
  private idleTimer = 0;
  private tween: { from: Record<string, number>; to: Record<string, number>; t: number } | null = null;
  private frameTimes: number[] = [];
  private autoLevel = 0;
  private fps = 0;
  private fpsFrames = 0;
  private fpsT0 = 0;

  // interaction state
  private hover = -1;
  private selected = -1;
  private search: Float32Array | null = null;
  private isolate = -1;
  private hiddenGroups = new Set<number>();
  private lasso: Set<number> | null = null;
  private satFocus: Set<number> | null = null;
  private drag: { mode: "orbit" | "pan" | "pin" | "lasso"; x: number; y: number; lx: number; ly: number; moved: boolean; node: number; button: number; pts: number[]; pinPos?: V3 } | null = null;
  private clickTimer = 0;
  private cardTimer = 0;
  private previewTimer = 0;
  private pickPending = false;
  private lastMouse: PointerEvent | null = null;
  private cleanView = false;
  private saveTimer = 0;
  private applyTimer = 0;
  private pending = new Set<string>();
  private reducedMq: MediaQueryList | null = null;
  private disposed = false;
  private busy = false;
  private queuedShape: string | null = null;
  private satellites: Satellite[] = [];
  /** False when the layout came from the cache or an incremental update: the worker then
   *  holds no (or stale) base state and must recompute it before it can build a new shape. */
  private workerFresh = false;

  // ui
  private toolbar!: Toolbar;
  private hint!: HintBar;
  private legend!: Legend;
  private card!: HoverCard;
  private timeline!: Timeline;
  private labels!: Labels;
  private sats!: Satellites;
  private drawer!: Drawer;
  private loading!: Loading;
  private statsEl!: HTMLElement;
  private toastEl!: HTMLElement;
  private lassoSvg!: SVGSVGElement;
  private lassoPath!: SVGPolylineElement;
  private message: HTMLElement | null = null;
  private cleanup: (() => void)[] = [];
  private pop!: Popover;
  private dpad!: Dpad;

  // navigation (camera pad / keys): held actions and their smoothed velocities
  private held = new Map<string, number>();
  private nav = [0, 0, 0, 0]; // pan x, pan y, rotate, zoom
  private panDrag = false;
  // time-lapse
  private timelapseOpen = false;
  private recorder: MediaRecorder | null = null;
  private recCanvas: HTMLCanvasElement | null = null;
  private recChunks: Blob[] = [];
  private lastLabels: { text: string; x: number; y: number; left: boolean; kind: string }[] = [];
  // visited notes (paths), back / forward
  private history: string[] = [];
  private histIdx = -1;
  /** 1 = hub (size boost, glow in "hubs only" mode, labels in "hubs" mode) */
  private hubMask = new Uint8Array(0);
  private focusActive = false;

  constructor(container: HTMLElement, private host: Host, private store: Store, private scope: Scope) {
    this.win = host.win;
    this.doc = host.doc;
    this.s = store.settings;
    this.root = el("div", { cls: "synapse-root", attr: { tabindex: "0" } }, container);
    el("div", { cls: "sy-bg" }, this.root);
    // aria-labelledby instead of aria-label: Obsidian turns aria-label into a hover tooltip
    const sr = el("span", { cls: "sy-sr", text: "Synapse graph of your vault", attr: { id: "sy-label-" + Math.random().toString(36).slice(2) } }, this.root);
    this.canvas = el("canvas", { cls: "sy-canvas", attr: { "aria-labelledby": sr.id, role: "img" } }, this.root);
    el("div", { cls: "sy-vignette" }, this.root);
    el("div", { cls: "sy-grain" }, this.root);
    this.labels = new Labels(this.root);
    this.sats = new Satellites(this.root, host.setIcon.bind(host));
    this.lassoSvg = svgEl("svg", { class: "sy-lasso" }, this.root);
    this.lassoPath = svgEl("polyline", { points: "" }, this.lassoSvg);
    const ui = el("div", { cls: "sy-ui" }, this.root);
    const setIcon = host.setIcon.bind(host);
    this.toolbar = new Toolbar(ui, {
      search: (q, submit) => this.runSearch(q, submit),
      suggest: (q) => this.suggest(q),
      flyTo: (i) => this.flyToNode(i),
      scope: (m) => void this.setScope(m),
      button: (id, anchor) => this.toolbarAction(id, anchor),
    }, setIcon);
    this.pop = new Popover(ui);
    this.dpad = new Dpad(ui, { hold: (a, on) => this.hold(a, on), tap: (a) => this.navTap(a) }, setIcon);
    this.legend = new Legend(ui);
    this.card = new HoverCard(ui);
    this.timeline = new Timeline(ui, {
      setPeriod: (a, b) => {
        this.set("periodFrom", a);
        this.set("periodTo", b);
        this.timeline.setPeriod(a, b);
      },
      play: () => this.toggleGrowth(),
      reverse: () => {
        this.growDir = -this.growDir;
        this.updateTimeline();
      },
      speed: (x) => (this.growSpeedMul = x),
      scrub: (t) => {
        this.growT = t;
        this.requestRender();
      },
      record: () => this.toggleRecording(),
    }, setIcon);
    this.hint = new HintBar(ui);
    this.statsEl = el("div", { cls: "sy-stats" }, ui);
    this.toastEl = el("div", { cls: "sy-toast sy-glass", attr: { role: "status" } }, ui);
    this.drawer = new Drawer(ui, {
      settings: () => this.s,
      set: (k, v) => this.set(k, v),
      resetSection: (id) => this.resetSection(id),
      presets: () => this.allPresets(),
      defaultPreset: () => this.store.defaultPreset,
      applyPreset: (id) => this.applyPresetById(id),
      savePreset: (name, id) => this.savePreset(name, id),
      deletePreset: (id) => {
        this.store.presets = this.store.presets.filter((p) => p.id !== id);
        this.saveSoon();
        this.drawer.refreshPresets();
      },
      setDefaultPreset: (id) => {
        this.store.defaultPreset = id;
        this.saveSoon();
      },
      exportPreset: (id) => {
        const p = this.allPresets().find((x) => x.id === id);
        return p ? exportPreset(p) : "";
      },
      importPreset: (json) => {
        try {
          const p = importPreset(json);
          this.store.presets.push(p);
          this.saveSoon();
          return `Imported “${p.name}”.`;
        } catch (e) {
          return `Import failed: ${(e as Error).message}`;
        }
      },
      exportSettings: () => JSON.stringify({ synapseSettings: SETTINGS_VERSION, settings: this.s, presets: this.store.presets }, null, 2),
      importSettings: (json) => this.importSettings(json),
      recompute: () => void this.recompute(),
      clearCache: () => {
        void this.host.saveCache(null);
        this.toast("Layout cache cleared.");
      },
      setIcon,
      keys: (src) => this.colorKeys(src),
      autoColors: (src) => keyColors(this.colorKeys(src), this.s, {}),
    });
    this.loading = new Loading(this.root);
    try {
      this.renderer = new Renderer(this.canvas);
    } catch (e) {
      console.error(e);
      this.message = messageState(this.root, "WebGL2 is not available", "Synapse needs a GPU with WebGL2. Check that hardware acceleration is enabled in Obsidian (Settings → Appearance → Advanced) and restart.");
    }
    this.canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.toast("GPU context lost – waiting for it to come back…");
    });
    this.canvas.addEventListener("webglcontextrestored", () => {
      try {
        this.renderer?.dispose();
      } catch {
        /* already lost */
      }
      this.renderer = new Renderer(this.canvas);
      if (this.data && this.base) this.reinstall();
    });
    this.bindEvents();
    this.applyTheme();
    this.curShape = this.shapeSetting();
    this.applyCameraSettings(true);
    this.hint.setHints(this.s.shortcuts);
    this.layoutToolbar();
    this.toolbar.setDim(this.s.dimension);
  }

  // ===================================================================== lifecycle
  async start(): Promise<void> {
    if (!this.renderer) return;
    try {
      this.loading.show("reading vault");
      const wasm = await this.host.wasm();
      this.worker = new WorkerClient(wasm, this.win);
      await this.worker.whenReady();
      await this.reload("open");
    } catch (e) {
      console.error("Synapse:", e);
      this.loading.hide();
      this.showMessage("Something went wrong", String((e as Error).message ?? e));
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.raf) this.win.cancelAnimationFrame(this.raf);
    this.win.clearTimeout(this.idleTimer);
    this.win.clearTimeout(this.saveTimer);
    this.win.clearTimeout(this.applyTimer);
    this.flushSave();
    for (const c of this.cleanup) c();
    this.worker?.dispose();
    this.renderer?.dispose();
    this.root.remove();
  }

  private showMessage(title: string, body: string): void {
    this.message?.remove();
    this.message = messageState(this.root, title, body);
  }

  private shapeSetting(): string {
    return this.scope.mode === "local" ? this.s.localShape : this.s.shape;
  }

  private quality() {
    if (this.s.quality === "custom") return { dpr: this.s.dprCap, points: this.s.maxPoints, edges: this.s.maxEdges };
    return QUALITY[this.s.quality] ?? QUALITY.high;
  }

  get reducedMotion(): boolean {
    if (this.s.reducedMotion === "on") return true;
    if (this.s.reducedMotion === "off") return false;
    return !!this.reducedMq?.matches;
  }

  // ===================================================================== data pipeline
  /** (Re)load vault data. `reason` decides whether incremental updates or the cache may be used. */
  async reload(reason: "open" | "vault" | "settings" | "center"): Promise<void> {
    if (!this.worker || this.disposed) return;
    const data = await this.host.getData(this.s, this.scope, (st) => {
      if (reason === "open" || reason === "settings") this.loading.show(st);
    });
    if (this.disposed) return;
    if (!data.nodes.length) {
      this.loading.hide();
      this.data = null;
      this.showMessage(
        this.scope.mode === "local" ? "No note in focus" : "Nothing to show yet",
        this.scope.mode === "local" ? "Open a note to see its neighbourhood." : "Write a few notes (or loosen the filters in the settings drawer) and they will appear here as points of light.",
      );
      return;
    }
    this.message?.remove();
    this.message = null;
    // incremental update when only a small part changed
    if (reason === "vault" && this.data && this.base) {
      const frac = changedFraction(this.data, data);
      if (frac === 0 && this.data.signature === data.signature) return;
      if (frac < this.s.autoRecompute) {
        const t0 = performance.now();
        this.incremental(this.data.nodes.map((x) => x.id), this.base, this.currentShapeRes(), data);
        this.toast(`Updated ${Math.round(performance.now() - t0)} ms`, 1200);
        return;
      }
    }
    // cache
    const cacheable = this.scope.mode === "global" && this.s.cacheLayout;
    if (reason === "open" && cacheable) {
      const c = await this.host.loadCache().catch(() => null);
      if (c && c.paramsKey === this.paramsKey() && c.shape === this.curShape) {
        const restored = restoreCache(c);
        if (c.signature === data.signature) {
          this.install(data, restored.base, restored.shape, { first: true });
          return;
        }
        const frac = changedFractionIds(c.ids, data);
        if (frac < this.s.autoRecompute) {
          this.incremental(c.ids, restored.base, restored.shape.res, data, true);
          void this.saveCache();
          return;
        }
      }
    }
    await this.compute(data, reason === "open" || reason === "center");
  }

  private paramsKey(): string {
    const o: Record<string, unknown> = { q: this.quality().points };
    for (const d of Object.values(SCHEMA_BY_KEY)) if (LAYOUT_APPLY.has(d.apply) && d.key !== "shape" && d.key !== "usePins") o[d.key] = this.s[d.key];
    return JSON.stringify(o);
  }

  private pack(data: GraphData): PackedInput {
    const n = data.nodes.length;
    const s = this.s;
    const kinds = new Uint8Array(n);
    const groups = new Int32Array(n).fill(-1);
    const weight = new Float32Array(n);
    const subs = new Uint16Array(n);
    let maxW = 1;
    data.nodes.forEach((nd) => (maxW = Math.max(maxW, Math.log1p(nd.words))));
    if (s.groupBy !== "community") {
      const topFolder = folderKeyFn(data.nodes);
      const map = new Map<string, number>();
      data.nodes.forEach((nd, i) => {
        let key: string;
        if (s.groupBy === "folder") key = topFolder(nd);
        else if (s.groupBy === "folderDeep") key = nd.folder || "(root)";
        else if (s.groupBy === "tag") key = nd.tags[0] ?? "";
        else {
          const v = nd.props[s.groupProp];
          key = v === undefined || v === null ? "" : String(Array.isArray(v) ? v[0] : v);
        }
        if (!key) return;
        let g = map.get(key);
        if (g === undefined) map.set(key, (g = map.size));
        groups[i] = g;
      });
    }
    data.nodes.forEach((nd, i) => {
      kinds[i] = nd.kind;
      weight[i] = Math.log1p(nd.words) / maxW;
      subs[i] = s.subPoints ? Math.min(nd.headings, s.subPointMax) : 0;
    });
    const birth = computeBirth(s, data);
    const m = data.edgeA.length;
    const pairs = new Uint32Array(m * 2);
    const w = new Float32Array(m);
    const k = new Uint8Array(m);
    for (let i = 0; i < m; i++) {
      pairs[i * 2] = data.edgeA[i];
      pairs[i * 2 + 1] = data.edgeB[i];
      const kind = data.edgeKind[i];
      w[i] = kind === EDGE.MUTUAL ? 2 : 1;
      k[i] = kind === EDGE.LINK || kind === EDGE.MUTUAL ? 0 : 1;
    }
    const inp: PackedInput = { n, kinds, groups, birth, weight, subs, edgePairs: pairs, edgeW: w, edgeKind: k };
    if (data.dense && data.denseDim) {
      inp.dense = data.dense;
      inp.denseDim = data.denseDim;
    } else if (data.texts && data.texts.length === n) {
      const enc = new TextEncoder();
      const parts = data.texts.map((t) => enc.encode(t.length > 20000 ? t.slice(0, 20000) : t));
      const off = new Uint32Array(n + 1);
      let tot = 0;
      parts.forEach((p, i) => {
        off[i] = tot;
        tot += p.length;
      });
      off[n] = tot;
      const buf = new Uint8Array(tot);
      parts.forEach((p, i) => buf.set(p, off[i]));
      inp.text = buf;
      inp.textOff = off;
    }
    return inp;
  }

  private params(hasText: boolean): Float32Array {
    return coreParams(this.s, hasText, this.quality().points);
  }

  private async compute(data: GraphData, first: boolean): Promise<void> {
    if (!this.worker) return;
    this.busy = true;
    try {
      // optional local embeddings (Ollama)
      if (this.s.simMethod === "ollama" && this.host.embed && data.texts?.length && this.s.simK > 0) {
        this.loading.show("clustering");
        this.toast("Requesting embeddings from Ollama…");
        const emb = await this.host.embed(data.texts, this.s, (d, t) => this.toast(`Embeddings ${d}/${t}`)).catch(() => null);
        if (emb) {
          data.dense = emb.data;
          data.denseDim = emb.dim;
        } else this.toast("Ollama not reachable – using TF-IDF.", 3000);
      }
      this.loading.show("clustering");
      const input = this.pack(data);
      const params = this.params(!!input.text || !!input.dense);
      const base = await this.worker.base(input, params);
      this.loading.show("laying out");
      const res = await this.worker.shape(SHAPES.indexOf(this.curShape as never), STAGGER[this.s.morphStagger] ?? 1, params);
      this.loading.show("uploading");
      this.install(data, base, { res, stagger: this.s.morphStagger }, { first, morph: !first && this.n === data.nodes.length });
      this.workerFresh = true;
      void this.saveCache();
    } finally {
      this.busy = false;
    }
  }

  async recompute(): Promise<void> {
    this.shapeCache.clear();
    await this.reload("settings");
  }

  private currentShapeRes(): ShapeResult {
    return this.shapeCache.get(this.curShape)!.res;
  }

  /** Apply a changed vault without a full relayout: survivors keep their place, new notes spawn next to neighbours. */
  private incremental(oldIds: string[], ob: BaseResult, os: ShapeResult, data: GraphData, first = false): void {
    const n = data.nodes.length;
    const oldIndex = new Map<string, number>();
    oldIds.forEach((id, i) => oldIndex.set(id, i));
    const map = new Int32Array(n).fill(-1);
    data.nodes.forEach((nd, i) => (map[i] = oldIndex.get(nd.id) ?? -1));
    const adj = adjacency(n, data);
    const labels = new Uint32Array(n);
    const pagerank = new Float32Array(n);
    const cls = new Uint8Array(n);
    const nodes = new Float32Array(n * 3);
    let minPr = 1;
    for (let i = 0; i < ob.pagerank.length; i++) minPr = Math.min(minPr, ob.pagerank[i]);
    const kmax = Math.max(1, ob.k);
    const rnd = (i: number, k: number) => hashSeed(i * 3 + k) - 0.5;
    for (let i = 0; i < n; i++) {
      const o = map[i];
      const deg = adj.off[i + 1] - adj.off[i];
      cls[i] = data.nodes[i].kind !== KIND.NOTE && data.nodes[i].kind !== KIND.CANVAS ? CLASS.AUX : deg === 0 ? CLASS.ORPHAN : CLASS.MAIN;
      if (o >= 0) {
        labels[i] = ob.labels[o];
        pagerank[i] = ob.pagerank[o];
        nodes.set(os.nodes.subarray(o * 3, o * 3 + 3), i * 3);
      }
    }
    for (let i = 0; i < n; i++) {
      if (map[i] >= 0) continue;
      // label = most common among old neighbours; position = strongest (highest pagerank) old neighbour + jitter
      const votes = new Map<number, number>();
      let best = -1;
      for (let q = adj.off[i]; q < adj.off[i + 1]; q++) {
        const j = adj.nb[q];
        if (map[j] < 0) continue;
        votes.set(labels[j], (votes.get(labels[j]) ?? 0) + 1);
        if (best < 0 || pagerank[j] > pagerank[best]) best = j;
      }
      let lab = 0, bv = -1;
      for (const [l, v] of votes) if (v > bv) { bv = v; lab = l; }
      labels[i] = Math.min(lab, kmax - 1);
      pagerank[i] = minPr;
      if (best >= 0) for (let a = 0; a < 3; a++) nodes[i * 3 + a] = nodes[best * 3 + a] + rnd(i, a) * 0.08;
      else {
        const c = ob.clusterPos;
        for (let a = 0; a < 3; a++) nodes[i * 3 + a] = (c[labels[i] * 3 + a] ?? 0) * 0.8 + rnd(i, a) * 0.2;
      }
    }
    // dust: keep survivors', add for newcomers (preallocated typed arrays: this runs on every vault edit)
    const inv = new Int32Array(oldIds.length).fill(-1);
    map.forEach((o, i) => o >= 0 && (inv[o] = i));
    const perNew = Math.round(this.s.dustPerNode);
    let newcomers = 0;
    for (let i = 0; i < n; i++) if (map[i] < 0) newcomers++;
    const cap = ob.dustOwner.length + newcomers * perNew;
    const owners = new Uint32Array(cap);
    const kinds = new Uint8Array(cap);
    const dpos = new Float32Array(cap * 3);
    const stagger = new Float32Array(n + cap);
    let D = 0;
    for (let j = 0; j < ob.dustOwner.length; j++) {
      const ni = inv[ob.dustOwner[j]];
      if (ni < 0) continue;
      owners[D] = ni;
      kinds[D] = ob.dustKind[j];
      dpos[D * 3] = os.dust[j * 3];
      dpos[D * 3 + 1] = os.dust[j * 3 + 1];
      dpos[D * 3 + 2] = os.dust[j * 3 + 2];
      stagger[n + D] = os.stagger[oldIds.length + j] ?? 0;
      D++;
    }
    for (let i = 0; i < n; i++) {
      if (map[i] >= 0) continue;
      for (let q = 0; q < perNew; q++) {
        owners[D] = i;
        for (let a = 0; a < 3; a++) dpos[D * 3 + a] = nodes[i * 3 + a] + rnd(i * 131 + q, a) * 0.07;
        stagger[n + D] = hashSeed(i + q);
        D++;
      }
    }
    for (let i = 0; i < n; i++) stagger[i] = map[i] >= 0 ? os.stagger[map[i]] : hashSeed(i);
    // similarity edges between survivors
    const sp: number[] = [];
    const sw: number[] = [];
    for (let e = 0; e < ob.simW.length; e++) {
      const a = inv[ob.simPairs[e * 2]], b = inv[ob.simPairs[e * 2 + 1]];
      if (a >= 0 && b >= 0) {
        sp.push(a, b);
        sw.push(ob.simW[e]);
      }
    }
    const base: BaseResult = {
      k: ob.k,
      labels,
      pagerank,
      simPairs: new Uint32Array(sp),
      simW: new Float32Array(sw),
      dustOwner: owners.subarray(0, D),
      dustKind: kinds.subarray(0, D),
      cls,
      clusterPos: ob.clusterPos,
      terms: ob.terms,
      timings: ob.timings,
    };
    const res: ShapeResult = { shape: os.shape, nodes, dust: dpos.subarray(0, D * 3), stagger: stagger.subarray(0, n + D), ms: 0 };
    this.install(data, base, { res, stagger: this.s.morphStagger }, { first, keepCamera: !first });
  }

  // ===================================================================== install / GPU upload
  private install(data: GraphData, base: BaseResult, entry: ShapeEntry, o: { first?: boolean; morph?: boolean; keepCamera?: boolean }): void {
    const r = this.renderer;
    if (!r) return;
    this.workerFresh = false;
    const prevN = this.n;
    const prevNodes = o.morph && prevN === data.nodes.length ? this.currentNodePositions() : null;
    this.data = data;
    this.base = base;
    this.n = data.nodes.length;
    this.D = base.dustOwner.length;
    this.adj = adjacency(this.n, data);
    this.names = clusterNames(data, base);
    this.linkCount = 0;
    for (let i = 0; i < data.edgeKind.length; i++) if (data.edgeKind[i] === EDGE.LINK || data.edgeKind[i] === EDGE.MUTUAL) this.linkCount++;
    const seeds = new Float32Array(this.n);
    for (let i = 0; i < this.n; i++) seeds[i] = hashSeed(i);
    r.setNodeCount(this.n, seeds);
    this.posA = new Float32Array(this.n * 4);
    this.posB = new Float32Array(this.n * 4);
    this.dust = new Float32Array(this.D * 10);
    for (let j = 0; j < this.D; j++) {
      this.dust[j * 10 + 7] = base.dustOwner[j];
      this.dust[j * 10 + 8] = hashSeed(j + 7919);
      this.dust[j * 10 + 9] = base.dustKind[j] === 1 ? 2 : 1;
    }
    this.birth = computeBirth(this.s, data);
    this.state = new Uint8Array(this.n * 4);
    this.timeState = new Uint8Array(this.n * 4);
    this.hover = this.selected = -1;
    this.lasso = null;
    this.isolate = -1;
    this.hiddenGroups.clear();
    this.hubs = [...Array(this.n).keys()].sort((a, b) => base.pagerank[b] - base.pagerank[a]);
    this.shapeCache.clear();
    this.shapeCache.set(this.curShape, entry);
    this.recolor(false);
    this.rebuildEdges();
    this.recomputeTimeState();
    this.setPositions(entry.res, prevNodes);
    if (o.first && !o.keepCamera) this.fitCamera(false);
    this.buildDecor();
    this.buildStars();
    this.updateChrome();
    if (this.search) this.runSearch(this.toolbar.search.value, false);
    this.loading.hide();
    if (o.first && this.s.introGrowth && !this.reducedMotion && this.scope.mode === "global") {
      this.growT = 0;
      this.growing = true;
      this.growDir = 1;
      this.growIntro = true;
    } else if (o.first) {
      this.growT = 1;
    }
    this.requestRender();
  }

  /** Re-upload everything after a GPU context restore. */
  private reinstall(): void {
    if (!this.data || !this.base) return;
    const entry = this.shapeCache.get(this.curShape)!;
    this.install(this.data, this.base, entry, { keepCamera: true });
  }

  private currentNodePositions(): Float32Array {
    const out = new Float32Array(this.n * 3);
    const amt = this.s.morphStaggerAmt, sw = this.s.morphSwirl, ease = EASE[this.s.morphEase] ?? 1;
    for (let i = 0; i < this.n; i++) evalMorph(this.posA, this.posB, i * 4, this.posA[i * 4 + 3], this.morphT, amt, sw, ease, out, i * 3);
    return out;
  }

  private currentDustPositions(): Float32Array {
    const out = new Float32Array(this.D * 3);
    const amt = this.s.morphStaggerAmt, sw = this.s.morphSwirl, ease = EASE[this.s.morphEase] ?? 1;
    const a = new Float32Array(4), b = new Float32Array(4);
    for (let j = 0; j < this.D; j++) {
      const o = j * 10;
      a[0] = this.dust[o]; a[1] = this.dust[o + 1]; a[2] = this.dust[o + 2];
      b[0] = this.dust[o + 4]; b[1] = this.dust[o + 5]; b[2] = this.dust[o + 6];
      evalMorph(a, b, 0, this.dust[o + 3], this.morphT, amt, sw, ease, out, j * 3);
    }
    return out;
  }

  /** Set target positions; animate from the currently displayed positions when `fromNodes` is given or a morph is requested. */
  private setPositions(res: ShapeResult, fromNodes: Float32Array | null, animate = !!fromNodes): void {
    const r = this.renderer!;
    const n = this.n;
    const fromN = fromNodes ?? (animate ? this.currentNodePositions() : null);
    const fromD = animate && this.dust.length === this.D * 10 && this.morphT >= 0 ? this.currentDustPositions() : null;
    const pins = this.s.usePins ? this.store.pins[this.curShape] ?? {} : {};
    for (let i = 0; i < n; i++) {
      const pin = pins[this.data!.nodes[i].id];
      const tx = pin ? pin[0] : res.nodes[i * 3], ty = pin ? pin[1] : res.nodes[i * 3 + 1], tz = pin ? pin[2] : res.nodes[i * 3 + 2];
      this.posB[i * 4] = tx;
      this.posB[i * 4 + 1] = ty;
      this.posB[i * 4 + 2] = tz;
      this.posB[i * 4 + 3] = this.birth[i];
      this.posA[i * 4] = fromN ? fromN[i * 3] : tx;
      this.posA[i * 4 + 1] = fromN ? fromN[i * 3 + 1] : ty;
      this.posA[i * 4 + 2] = fromN ? fromN[i * 3 + 2] : tz;
      this.posA[i * 4 + 3] = res.stagger[i] ?? 0;
    }
    const D = Math.min(this.D, res.dust.length / 3);
    for (let j = 0; j < D; j++) {
      const o = j * 10;
      const tx = res.dust[j * 3], ty = res.dust[j * 3 + 1], tz = res.dust[j * 3 + 2];
      this.dust[o] = fromD ? fromD[j * 3] : tx;
      this.dust[o + 1] = fromD ? fromD[j * 3 + 1] : ty;
      this.dust[o + 2] = fromD ? fromD[j * 3 + 2] : tz;
      this.dust[o + 3] = res.stagger[n + j] ?? 0;
      this.dust[o + 4] = tx;
      this.dust[o + 5] = ty;
      this.dust[o + 6] = tz;
    }
    r.uploadPosA(this.posA);
    r.uploadPosB(this.posB);
    r.uploadDust(this.dust, D);
    // cluster label anchors
    const k = this.base!.k;
    const prevTo = this.clusterTo;
    const sum: V3[] = Array.from({ length: k }, () => [0, 0, 0]);
    const cnt = new Array<number>(k).fill(0);
    for (let i = 0; i < n; i++) {
      if (this.base!.cls[i] !== CLASS.MAIN) continue;
      const c = this.base!.labels[i];
      cnt[c]++;
      for (let a = 0; a < 3; a++) sum[c][a] += this.posB[i * 4 + a];
    }
    this.clusterTo = sum.map((v, c) => (cnt[c] ? (v.map((x) => x / cnt[c]) as V3) : v));
    this.clusterFrom = animate && prevTo.length === k ? prevTo : this.clusterTo;
    this.clusterSize = cnt;
    this.morphDur = Math.max(0.05, this.reducedMotion ? 0.2 : this.s.morphDuration);
    this.morphT = animate ? 0 : 1;
    this.requestRender();
  }

  private recolor(animate: boolean): void {
    if (!this.data || !this.base || !this.renderer) return;
    const old = this.style;
    this.groups = computeGroups(this.s, this.data, this.base, this.names, this.theme.light && this.s.autoAdapt, { folders: this.host.vaultFolders?.() ?? [], tags: this.host.vaultTags?.() ?? [] });
    this.computeHubs();
    this.style = computeStyle(this.s, this.data, this.base, this.groups, this.theme.light && this.s.autoAdapt, this.doc, this.hubMask);
    if (animate && old.length === this.style.length && !this.reducedMotion) {
      this.renderer.uploadStyle(this.style, this.blendedStyle(old));
      this.styleMix = 0;
    } else {
      this.renderer.uploadStyle(this.style, this.style);
      this.styleMix = 1;
    }
    this.renderLegend();
    this.timeline.setData(this.data.nodes, this.groups.gradient ? [] : this.timelineColors());
    this.timeline.setPeriod(this.s.periodFrom, this.s.periodTo);
    this.requestRender();
  }

  private prevStyle: Float32Array = new Float32Array(0);
  private blendedStyle(old: Float32Array): Float32Array {
    // if a colour transition is running, start from where it currently is
    if (this.styleMix >= 1 || this.prevStyle.length !== old.length) {
      this.prevStyle = old;
      return old;
    }
    const out = new Float32Array(old.length);
    for (let i = 0; i < old.length; i++) out[i] = this.prevStyle[i] + (old[i] - this.prevStyle[i]) * this.styleMix;
    this.prevStyle = out;
    return out;
  }

  private timelineColors(): string[] {
    const g = this.groups!;
    return g.colors.slice(0, 8).map((c) => rgbToHex(c));
  }

  private rebuildEdges(): void {
    if (!this.data || !this.base || !this.renderer) return;
    const { buf, count } = buildEdges(this.s, this.data, this.base, this.quality().edges);
    this.renderer.uploadEdges(buf, count);
    this.edgeCount = count;
    this.requestRender();
  }

  private recomputeTimeState(): void {
    if (!this.data) return;
    computeTimeState(this.s, this.data, this.timeState);
    this.rebuildState();
  }

  /** Merge time state + interaction flags into the GPU state texture. */
  private rebuildState(): void {
    if (!this.data || !this.renderer || !this.groups) return;
    const n = this.n;
    const st = this.state;
    const g = this.groups;
    // focus mode: only the neighbourhood (up to focusDepth steps) of the hovered / selected note
    const fc = this.s.focusMode ? (this.hover >= 0 ? this.hover : this.selected) : -1;
    let near: Uint8Array | null = null;
    if (fc >= 0 && this.adj) {
      near = new Uint8Array(n);
      near[fc] = 1;
      let frontier = [fc];
      for (let d = 0; d < this.s.focusDepth && frontier.length; d++) {
        const next: number[] = [];
        for (const c of frontier)
          for (let q: number = this.adj.off[c]; q < this.adj.off[c + 1]; q++) {
            const j: number = this.adj.nb[q];
            if (!near[j]) {
              near[j] = 1;
              next.push(j);
            }
          }
        frontier = next;
      }
    }
    this.focusActive = !!near;
    const focusActive = !!this.search || this.isolate >= 0 || !!this.lasso || !!this.satFocus || !!near;
    const glowAll = this.s.glowMode !== "hubs";
    for (let i = 0; i < n; i++) {
      let f = 0;
      if (this.timeState[i * 4 + 3]) f |= FLAG.HIDDEN;
      if (!g.gradient && this.hiddenGroups.has(g.id[i])) f |= FLAG.HIDDEN;
      if (focusActive) {
        let m = true;
        if (this.search && this.search[i] <= 0) m = false;
        if (this.isolate >= 0 && (g.gradient || g.id[i] !== this.isolate)) m = false;
        if (this.lasso && !this.lasso.has(i)) m = false;
        if (this.satFocus && !this.satFocus.has(i)) m = false;
        if (near && !near[i]) m = false;
        if (m) f |= FLAG.MATCH;
      }
      if (i === this.selected) f |= FLAG.SELECTED;
      st[i * 4] = f;
      st[i * 4 + 1] = this.timeState[i * 4 + 1];
      st[i * 4 + 2] = this.timeState[i * 4 + 2];
      st[i * 4 + 3] = glowAll || this.hubMask[i] || i === this.selected || i === this.hover ? 255 : 0;
    }
    const mark = (c: number) => {
      if (c < 0 || !this.adj) return;
      st[c * 4] |= c === this.hover ? FLAG.HOVER : 0;
      for (let q = this.adj.off[c]; q < this.adj.off[c + 1]; q++) st[this.adj.nb[q] * 4] |= FLAG.NEIGHBOR;
    };
    mark(this.hover);
    if (this.selected >= 0) mark(this.selected);
    this.renderer.uploadState(st);
    this.requestRender();
  }

  // ===================================================================== shapes & morphing
  async setShape(id: string): Promise<void> {
    if (!SHAPES.includes(id as never) || !this.worker) return;
    if (this.scope.mode === "local") this.s.localShape = id;
    else this.s.shape = id;
    this.saveSoon();
    this.drawer.sync();
    if (this.pop.openId === "shape") this.pop.close();
    if (!this.data || !this.base) {
      this.curShape = id;
      return;
    }
    if (this.busy) {
      this.queuedShape = id;
      return;
    }
    this.busy = true;
    try {
      if (await this.refreshWorker(id)) return;
      let entry = this.shapeCache.get(id);
      if (!entry || entry.stagger !== this.s.morphStagger) {
        const params = this.params(!!this.data.texts || !!this.data.dense);
        const res = await this.worker.shape(SHAPES.indexOf(id as never), STAGGER[this.s.morphStagger] ?? 1, params);
        if (res.nodes.length !== this.n * 3) return; // data changed meanwhile
        entry = { res, stagger: this.s.morphStagger };
        this.shapeCache.set(id, entry);
      }
      this.prevShape = this.curShape;
      this.curShape = id;
      this.setPositions(entry.res, null, true);
      this.buildDecor();
      this.fitCamera(true, this.s.defaultView === "auto" ? this.startView(id) : undefined);
      void this.saveCache();
    } finally {
      this.busy = false;
      if (this.queuedShape) {
        const q = this.queuedShape;
        this.queuedShape = null;
        if (q !== this.curShape) void this.setShape(q);
      }
    }
  }

  /** Rebuild the worker base state, then install shape `id` as a morph. Returns false if not needed. */
  private async refreshWorker(id: string): Promise<boolean> {
    if (this.workerFresh || !this.worker || !this.data) return false;
    const params = this.params(!!this.data.texts || !!this.data.dense);
    const base = await this.worker.base(this.pack(this.data), params);
    const res = await this.worker.shape(SHAPES.indexOf(id as never), STAGGER[this.s.morphStagger] ?? 1, params);
    this.prevShape = this.curShape;
    this.curShape = id;
    this.install(this.data, base, { res, stagger: this.s.morphStagger }, { morph: true, keepCamera: true });
    this.workerFresh = true;
    this.fitCamera(true, this.s.defaultView === "auto" ? this.startView(id) : undefined);
    void this.saveCache();
    return true;
  }

  morphNext(): void {
    const i = SHAPES.indexOf(this.curShape as never);
    void this.setShape(SHAPES[(i + 1) % SHAPES.length]);
  }

  /** Recompute the current shape (shape parameters changed) and morph to it. */
  private async reshape(): Promise<void> {
    if (!this.worker || !this.data) return;
    this.shapeCache.clear();
    const id = this.curShape;
    if (await this.refreshWorker(id)) return;
    const params = this.params(!!this.data.texts || !!this.data.dense);
    const res = await this.worker.shape(SHAPES.indexOf(id as never), STAGGER[this.s.morphStagger] ?? 1, params);
    if (res.nodes.length !== this.n * 3) return;
    this.shapeCache.set(id, { res, stagger: this.s.morphStagger });
    this.prevShape = id;
    this.setPositions(res, null, true);
    this.buildDecor();
    void this.saveCache();
  }

  // ===================================================================== growth replay
  toggleGrowth(): void {
    if (!this.data) return;
    this.growIntro = false;
    if (this.growing) this.growing = false;
    else {
      if (this.growDir > 0 && this.growT >= 1) this.growT = 0;
      if (this.growDir < 0 && this.growT <= 0) this.growT = 1;
      this.growing = true;
    }
    this.updateTimeline();
    this.requestRender();
  }

  private updateTimeline(): void {
    this.timeline.setPlayhead(this.growT, this.growing || this.growT < 1, this.growing, this.growDir < 0);
  }

  // ===================================================================== camera
  private applyCameraSettings(initial = false): void {
    const s = this.s;
    this.camera.ortho = s.projection === "ortho" || s.dimension === "2d";
    this.camera.fov = s.fov;
    this.camera.locked2d = s.dimension === "2d";
    if (initial) {
      const v = this.startView();
      this.camera.yaw = v.yaw;
      this.camera.pitch = v.pitch;
    }
    if (s.dimension === "2d") {
      this.camera.pitch = 0;
      this.camera.yaw = 0;
    }
    this.camera.dist = Math.min(s.zoomMax, Math.max(s.zoomMin, this.camera.dist));
  }

  private startView(shape = this.curShape): { yaw: number; pitch: number } {
    if (this.s.defaultView === "auto") return SHAPE_VIEWS[shape] ?? VIEWS.front;
    return VIEWS[this.s.defaultView] ?? VIEWS.front;
  }

  setView(v: string): void {
    if (v === "reset") {
      this.fitCamera(true, this.startView());
      return;
    }
    if (this.s.dimension === "2d" && v !== "front") return;
    const d = VIEWS[v];
    if (d) this.camera.flyTo({ yaw: d.yaw, pitch: d.pitch }, this.reducedMotion ? 0 : this.s.focusDuration);
    this.requestRender();
  }

  private fitCamera(animate: boolean, view?: { yaw: number; pitch: number }): void {
    if (!this.n) return;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    const add = (x: number, y: number, z: number) => {
      lo[0] = Math.min(lo[0], x); lo[1] = Math.min(lo[1], y); lo[2] = Math.min(lo[2], z);
      hi[0] = Math.max(hi[0], x); hi[1] = Math.max(hi[1], y); hi[2] = Math.max(hi[2], z);
    };
    for (let i = 0; i < this.n; i++) add(this.posB[i * 4], this.posB[i * 4 + 1], this.posB[i * 4 + 2]);
    const step = Math.max(1, Math.floor(this.D / 4000));
    for (let j = 0; j < this.D; j += step) add(this.dust[j * 10 + 4], this.dust[j * 10 + 5], this.dust[j * 10 + 6]);
    const c: V3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
    const r = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2;
    const aspect = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight) || 1.6;
    const hy = (hi[1] - lo[1]) / 2 + 0.1, hx = Math.max(hi[0] - lo[0], hi[2] - lo[2]) / 2 + 0.1;
    const half = Math.max(hy, hx / aspect, r * 0.6);
    const dist = Math.min(this.s.zoomMax, Math.max(this.s.zoomMin, (half / Math.tan((this.s.fov * Math.PI) / 360)) * 1.25 + r * 0.3));
    const to: { target: V3; dist: number; yaw?: number; pitch?: number } = { target: c, dist };
    if (view) {
      to.yaw = view.yaw;
      to.pitch = view.pitch;
    }
    this.camera.flyTo(to, animate && !this.reducedMotion ? Math.max(this.s.focusDuration, this.morphDur * 0.8) : 0);
    this.requestRender();
  }

  focusNode(i: number, remember = true): void {
    if (i < 0 || i >= this.n) return;
    if (remember) this.visit(this.data!.nodes[i].id);
    const p: V3 = [this.posB[i * 4], this.posB[i * 4 + 1], this.posB[i * 4 + 2]];
    this.camera.flyTo({ target: p, dist: Math.max(this.s.zoomMin, 1.3) }, this.reducedMotion ? 0 : this.s.focusDuration);
    this.selected = i;
    this.rebuildState();
  }

  // ===================================================================== decor
  private buildDecor(): void {
    if (!this.renderer || !this.data) return;
    const s = this.s;
    const v: number[] = [];
    const line = (a: V3, b: V3, al: number) => v.push(a[0], a[1], a[2], al, b[0], b[1], b[2], al);
    for (let r = 0; r < s.sphereRings; r++) {
      const R = 1.22 + r * 0.11;
      const tilt = (r % 2 ? -1 : 1) * (0.18 + r * 0.12);
      const ticks = Math.round(36 + 240 * s.sphereTicks);
      const rot = (p: V3): V3 => [p[0], p[1] * Math.cos(tilt) - p[2] * Math.sin(tilt), p[1] * Math.sin(tilt) + p[2] * Math.cos(tilt)];
      for (let t = 0; t < ticks; t++) {
        const a = (t / ticks) * Math.PI * 2;
        const long = t % 5 === 0;
        const L = long ? 0.07 : 0.035;
        const p0: V3 = [Math.cos(a) * R, 0, Math.sin(a) * R];
        const p1: V3 = [Math.cos(a) * (R + L), 0, Math.sin(a) * (R + L)];
        line(rot(p0), rot(p1), long ? 0.9 : 0.55);
      }
    }
    // satellites
    this.satellites = this.computeSatellites();
    this.satellites.forEach((sat) => {
      line(sat.pos, sat.stemEnd, 0.5);
      const e = sat.stemEnd;
      line([e[0] - 0.02, e[1], e[2]], [e[0] + 0.02, e[1], e[2]], 0.8);
    });
    this.renderer.uploadDecor(new Float32Array(v));
    this.sats.build(
      this.satellites,
      (sat) => {
        if (sat.targets.length === 1) this.host.open(this.data!.nodes[sat.targets[0]], "same");
        else {
          this.satFocus = this.satFocus && this.satFocus.size === sat.targets.length ? null : new Set(sat.targets);
          this.rebuildState();
        }
      },
      (sat) => {
        if (this.satFocus && sat === null) return;
        this.hover = sat && sat.targets.length === 1 ? sat.targets[0] : -1;
        this.rebuildState();
      },
    );
  }

  private computeSatellites(): Satellite[] {
    const s = this.s, data = this.data!;
    const count = s.satellites as number;
    if (!count) return [];
    const items: { label: string; icon: string; targets: number[] }[] = [];
    const folderCount = new Map<string, number[]>();
    const tagCount = new Map<string, number[]>();
    const topFolder = folderKeyFn(data.nodes);
    data.nodes.forEach((nd, i) => {
      if (nd.kind !== KIND.NOTE && nd.kind !== KIND.CANVAS) return;
      const f = topFolder(nd);
      if (f !== "(root)") (folderCount.get(f) ?? folderCount.set(f, []).get(f)!).push(i);
      for (const t of nd.tags) (tagCount.get(t) ?? tagCount.set(t, []).get(t)!).push(i);
    });
    const top = (m: Map<string, number[]>) => [...m.entries()].sort((a, b) => b[1].length - a[1].length);
    if (s.satelliteSource === "pinnedFolders") {
      data.nodes.forEach((nd, i) => nd.bookmarked && items.push({ label: nd.title, icon: "bookmark", targets: [i] }));
      for (const [f, ids] of top(folderCount)) items.push({ label: f, icon: "folder", targets: ids });
    } else if (s.satelliteSource === "tags") {
      for (const [t, ids] of top(tagCount)) items.push({ label: "#" + t, icon: "hash", targets: ids });
    } else if (s.satelliteSource === "folders") {
      for (const [f, ids] of top(folderCount)) items.push({ label: f, icon: "folder", targets: ids });
    } else {
      for (const raw of s.satelliteCustom as string[]) {
        const q = raw.trim();
        if (!q) continue;
        if (q.startsWith("#")) {
          const ids = tagCount.get(q.slice(1)) ?? [];
          if (ids.length) items.push({ label: q, icon: "hash", targets: ids });
        } else if (q.endsWith("/")) {
          const f = q.slice(0, -1);
          const ids = data.nodes.map((nd, i) => ((nd.folder + "/").startsWith(f + "/") ? i : -1)).filter((i) => i >= 0);
          if (ids.length) items.push({ label: f, icon: "folder", targets: ids });
        } else {
          const i = data.nodes.findIndex((nd) => nd.id === q || nd.id === q + ".md" || nd.title === q);
          if (i >= 0) items.push({ label: data.nodes[i].title, icon: "file-text", targets: [i] });
        }
      }
    }
    const list = items.slice(0, count);
    return list.map((it, i) => {
      const a = -Math.PI / 2 + ((i + 0.5) / list.length) * Math.PI * 2;
      const R = 1.62;
      const y = 0.55 + 0.22 * Math.sin(a * 2 + 0.6);
      const pos: V3 = [Math.cos(a) * R, y, Math.sin(a) * R];
      return { ...it, pos, stemEnd: [pos[0], -0.25 + 0.1 * Math.cos(a), pos[2]] };
    });
  }

  private buildStars(): void {
    if (!this.renderer) return;
    const N = Math.round(1400 * (this.s.starDensity ?? 1));
    const v = new Float32Array(N * 4);
    for (let i = 0; i < N; i++) {
      const u = hashSeed(i * 3 + 1) * 2 - 1, t = hashSeed(i * 3 + 2) * Math.PI * 2;
      const r = 40 + hashSeed(i * 3 + 3) * 30;
      const q = Math.sqrt(1 - u * u);
      v.set([q * Math.cos(t) * r, u * r, q * Math.sin(t) * r, 0.15 + Math.pow(hashSeed(i * 7 + 5), 3) * 0.85], i * 4);
    }
    this.renderer.uploadStars(v);
  }

  // ===================================================================== settings
  set(key: string, value: unknown): void {
    const def = SCHEMA_BY_KEY[key];
    if (!def) return;
    const v = coerce(def, value);
    if (v === undefined) return;
    if (JSON.stringify(this.s[key]) === JSON.stringify(v)) return;
    this.s[key] = v;
    this.saveSoon();
    if (key === "shape") {
      if (this.scope.mode === "global") void this.setShape(v as string);
      return;
    }
    if (key === "localShape") {
      if (this.scope.mode === "local") void this.setShape(v as string);
      return;
    }
    this.pending.add(def.apply);
    if (key === "dimension") {
      this.toolbar.setDim(v as string);
      this.applyCameraSettings();
    }
    if (["projection", "fov", "zoomMin", "zoomMax"].includes(key)) this.applyCameraSettings();
    if (key === "shortcuts") this.hint.setHints(v as Record<string, string>);
    if (key === "morphStagger") this.shapeCache.forEach((e) => (e.stagger = "")); // forces fresh stagger next morph
    if (key === "bloomScale") this.renderer?.resetTargets();
    const heavy = this.pending.has("data") || this.pending.has("layout") || this.pending.has("shape");
    this.win.clearTimeout(this.applyTimer);
    if (heavy) this.applyTimer = this.win.setTimeout(() => this.applyPending(), 300);
    else this.applyPending();
    this.syncToolbar();
  }

  private applyPending(): void {
    const p = new Set(this.pending);
    this.pending.clear();
    if (p.has("data")) {
      this.shapeCache.clear();
      void this.reload("settings");
      p.delete("layout");
      p.delete("shape");
    } else if (p.has("layout")) {
      if (this.data) void this.compute(this.data, false);
      p.delete("shape");
    } else if (p.has("shape")) {
      void this.reshape();
    }
    if (p.has("ui")) this.applyTheme();
    if (p.has("style")) {
      this.birth = this.data ? computeBirth(this.s, this.data) : this.birth;
      for (let i = 0; i < this.n; i++) this.posB[i * 4 + 3] = this.birth[i];
      if (this.n) this.renderer?.uploadPosB(this.posB);
      this.recolor(true);
      this.rebuildState();
    }
    if (p.has("edges")) this.rebuildEdges();
    if (p.has("state")) this.recomputeTimeState();
    if (p.has("decor")) this.buildDecor();
    if (p.has("ui")) this.updateChrome();
    this.requestRender();
  }

  private resetSection(id: SectionId): void {
    const d = sectionDefaults(id);
    for (const k in d) this.set(k, d[k]);
    this.drawer.sync();
  }

  private allPresets(): Preset[] {
    return [...BUILTIN_PRESETS, ...this.store.presets];
  }

  applyPresetById(id: string): void {
    const p = this.allPresets().find((x) => x.id === id);
    if (!p) return;
    const next = applyPreset(this.s, p);
    // numeric render values tween smoothly
    const from: Record<string, number> = {}, to: Record<string, number> = {};
    for (const k in next) {
      const d = SCHEMA_BY_KEY[k];
      if (d?.type === "slider" && d.apply === "render" && next[k] !== this.s[k]) {
        from[k] = this.s[k];
        to[k] = next[k];
      }
    }
    for (const k in next) if (k !== "shape" && k !== "localShape") this.set(k, next[k]);
    this.tween = Object.keys(from).length && !this.reducedMotion ? { from, to, t: 0 } : null;
    if (this.scope.mode === "global" && next.shape !== this.curShape) void this.setShape(next.shape);
    this.drawer.sync();
    this.toast(`Preset “${p.name}”`);
  }

  private savePreset(name: string, overwriteId?: string): void {
    const values = snapshot(this.s);
    if (overwriteId) {
      const p = this.store.presets.find((x) => x.id === overwriteId);
      if (p) p.values = values;
    } else this.store.presets.push({ id: "user-" + Date.now().toString(36), name, values });
    this.saveSoon();
    this.drawer.refreshPresets();
  }

  private importSettings(json: string): string | null {
    try {
      const o = JSON.parse(json);
      const raw = o.settings ?? o;
      const migrated = migrate(raw, typeof o.synapseSettings === "number" ? o.synapseSettings : SETTINGS_VERSION);
      const next = validate(migrated, defaults());
      for (const k in next) this.set(k, next[k]);
      if (Array.isArray(o.presets)) {
        for (const p of o.presets) {
          try {
            this.store.presets.push(importPreset(JSON.stringify({ name: p.name, values: p.values })));
          } catch {
            /* skip invalid */
          }
        }
      }
      this.drawer.sync();
      return "Settings imported.";
    } catch (e) {
      return `Import failed: ${(e as Error).message}`;
    }
  }

  private saveSoon(): void {
    this.win.clearTimeout(this.saveTimer);
    this.saveTimer = this.win.setTimeout(() => this.flushSave(), 400);
  }
  private flushSave(): void {
    this.host.save(this.store);
  }

  private async saveCache(): Promise<void> {
    if (this.scope.mode !== "global" || !this.s.cacheLayout || !this.data || !this.base) return;
    const e = this.shapeCache.get(this.curShape);
    if (!e) return;
    await this.host.saveCache(makeCache(this.data, this.base, e.res, this.curShape, this.paramsKey())).catch(() => {});
  }

  // ===================================================================== theme & chrome
  private applyTheme(): void {
    const t = resolveTheme(this.s, this.doc);
    const lightChanged = this.theme && this.theme.light !== t.light;
    this.theme = t;
    this.additive = !(t.light && this.s.autoAdapt);
    const st = this.root.style;
    st.setProperty("--sy-bg", t.bg);
    st.setProperty("--sy-haze", t.haze);
    st.setProperty("--sy-panel", t.panel);
    st.setProperty("--sy-border", t.border);
    st.setProperty("--sy-text", t.text);
    st.setProperty("--sy-muted", t.muted);
    st.setProperty("--sy-accent", accentOf(this.s));
    st.setProperty("--sy-vignette", String(this.s.vignette));
    this.root.dataset.bg = this.s.background;
    this.root.classList.toggle("is-light", t.light);
    this.root.classList.toggle("has-grain", !!this.s.grain);
    this.labels.style(this.s);
    if (lightChanged) this.recolor(true);
  }

  private updateChrome(): void {
    const s = this.s;
    this.root.classList.toggle("is-clean", this.cleanView);
    this.timeline.root.style.display = s.histogram || this.timelapseOpen ? "" : "none";
    this.hint.root.style.display = s.hintBar ? "" : "none";
    this.dpad.place(s.dpadPos, s.dpadOn);
    this.root.dataset.dpad = s.dpadOn ? s.dpadPos : "";
    this.root.style.setProperty("--sy-label-opacity", String(s.labelOpacity));
    this.statsEl.style.display = s.stats ? "" : "none";
    if (!s.labelsOn) this.labels.clearAll();
    if (!s.hoverCard) this.card.hide();
    this.renderLegend();
    this.hint.setStats(this.n, this.linkCount, this.D);
    this.layoutToolbar();
    this.updateTimeline();
    this.labels.style(s);
  }

  private renderLegend(): void {
    if (!this.groups) return;
    this.legend.render(
      this.groups,
      this.s,
      this.isolate,
      this.hiddenGroups,
      (i) => {
        if (this.s.legendClick === "hide") {
          if (this.hiddenGroups.has(i)) this.hiddenGroups.delete(i);
          else this.hiddenGroups.add(i);
        } else this.isolate = this.isolate === i ? -1 : i;
        this.renderLegend();
        this.rebuildState();
      },
      (i) => {
        if (this.s.legendClick === "hide" || this.isolate >= 0) return;
        this.satFocus = i < 0 ? null : new Set(this.groups!.id.reduce<number[]>((acc, g, n) => (g === i && acc.push(n), acc), []));
        this.rebuildState();
      },
    );
  }

  private toast(msg: string, ms = 2200): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add("is-on");
    this.win.setTimeout(() => this.toastEl.classList.remove("is-on"), ms);
  }

  // ===================================================================== search & selection
  runSearch(q: string, submit: boolean): void {
    if (!this.data) return;
    this.search = runQuery(q, this.data.nodes);
    this.rebuildState();
    if (this.search) {
      let best = -1, bs = 0, cnt = 0;
      for (let i = 0; i < this.n; i++) {
        if (this.search[i] > 0) cnt++;
        if (this.search[i] > bs) { bs = this.search[i]; best = i; }
      }
      this.toast(cnt ? `${cnt} match${cnt === 1 ? "" : "es"}${submit ? "" : " · Enter to fly there"}` : "No matches", 1600);
      if (submit && best >= 0) this.focusNode(best);
    }
  }

  focusSearch(): void {
    this.toolbar.search.focus();
    this.toolbar.search.select();
  }

  private clearAll(): void {
    this.search = null;
    this.toolbar.search.value = "";
    this.lasso = null;
    this.isolate = -1;
    this.satFocus = null;
    this.selected = -1;
    this.renderLegend();
    this.rebuildState();
  }

  // ===================================================================== events
  private on<K extends keyof HTMLElementEventMap>(t: HTMLElement, ev: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions): void {
    t.addEventListener(ev, fn as EventListener, opts);
    this.cleanup.push(() => t.removeEventListener(ev, fn as EventListener, opts));
  }

  private bindEvents(): void {
    const c = this.canvas;
    this.on(c, "pointerdown", (e) => this.onDown(e));
    this.on(c, "pointermove", (e) => this.onMove(e));
    this.on(c, "pointerup", (e) => this.onUp(e));
    this.on(c, "pointerleave", () => {
      if (!this.drag) this.setHover(-1, null);
    });
    this.on(c, "wheel", (e) => this.onWheel(e), { passive: false });
    this.on(c, "dblclick", (e) => this.onDbl(e));
    this.on(c, "contextmenu", (e) => this.onContext(e));
    this.on(this.root, "keydown", (e) => this.onKey(e));
    this.on(this.root, "keyup", (e) => {
      const map = this.s.shortcuts as Record<string, string>;
      for (const a of NAV_HOLD) if (map[a] && (map[a] === e.key || map[a].toLowerCase() === e.key.toLowerCase())) this.hold(a, false);
    });
    this.on(this.root, "blur", () => this.held.clear());
    const ro = new (this.win as unknown as typeof globalThis).ResizeObserver(() => {
      // until the user touches the camera, keep the whole cloud framed when the pane resizes
      if (!this.lastInput && this.n) this.fitCamera(false);
      this.requestRender();
    });
    ro.observe(this.root);
    this.cleanup.push(() => ro.disconnect());
    const io = new (this.win as unknown as typeof globalThis).IntersectionObserver((ents) => this.setVisible(ents[0]?.isIntersecting ?? true));
    io.observe(this.root);
    this.cleanup.push(() => io.disconnect());
    const vis = () => this.setVisible(this.doc.visibilityState !== "hidden" && this.root.isConnected);
    this.doc.addEventListener("visibilitychange", vis);
    this.cleanup.push(() => this.doc.removeEventListener("visibilitychange", vis));
    const blur = () => {
      this.focused = false;
      if (this.s.pauseUnfocused) this.updatePause();
    };
    const focus = () => {
      this.focused = true;
      this.updatePause();
      this.requestRender();
    };
    this.win.addEventListener("blur", blur);
    this.win.addEventListener("focus", focus);
    this.cleanup.push(() => {
      this.win.removeEventListener("blur", blur);
      this.win.removeEventListener("focus", focus);
    });
    this.reducedMq = this.win.matchMedia?.("(prefers-reduced-motion: reduce)") ?? null;
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.updatePause();
  }

  private updatePause(): void {
    const p = !this.visible;
    if (p === this.paused) return;
    this.paused = p;
    if (!p) this.requestRender();
  }

  private noteInput(): void {
    this.lastInput = performance.now();
    if (this.s.autoRotate) {
      this.win.clearTimeout(this.idleTimer);
      this.idleTimer = this.win.setTimeout(() => this.requestRender(), this.s.rotateIdle * 1000 + 30);
    }
  }

  private local(e: MouseEvent): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private modHeld(e: MouseEvent, m: string): boolean {
    return m === "shift" ? e.shiftKey : m === "alt" ? e.altKey : m === "ctrl" ? e.ctrlKey || e.metaKey : false;
  }

  private onDown(e: PointerEvent): void {
    this.root.focus({ preventScroll: true });
    this.noteInput();
    const [x, y] = this.local(e);
    this.canvas.setPointerCapture(e.pointerId);
    let mode: "orbit" | "pan" | "pin" | "lasso" = "orbit";
    let node = -1;
    if (e.button === 2 || e.button === 1) mode = "pan";
    else if (this.panDrag && !(this.s.lassoMod !== "off" && this.modHeld(e, this.s.lassoMod))) {
      node = this.pick(x, y);
      mode = node >= 0 && this.s.dragPin ? "pin" : "pan";
    }
    else if (this.s.lassoMod !== "off" && this.modHeld(e, this.s.lassoMod)) mode = "lasso";
    else {
      node = this.pick(x, y);
      if (node >= 0 && this.s.dragPin) mode = "pin";
    }
    if (e.button === 1) node = this.pick(x, y);
    this.drag = { mode, x, y, lx: x, ly: y, moved: false, node, button: e.button, pts: [x, y] };
    if (mode === "lasso") this.lassoPath.setAttribute("points", `${x},${y}`);
  }

  private onMove(e: PointerEvent): void {
    const [x, y] = this.local(e);
    this.lastMouse = e;
    const d = this.drag;
    if (!d) {
      if (this.s.parallax > 0) {
        const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
        this.camera.parallax = [-(x / w - 0.5) * 0.12 * this.s.parallax, (y / h - 0.5) * 0.08 * this.s.parallax];
        this.requestRender();
      }
      if (!this.pickPending) {
        this.pickPending = true;
        this.win.requestAnimationFrame(() => {
          this.pickPending = false;
          if (this.drag || !this.lastMouse) return;
          const [mx, my] = this.local(this.lastMouse);
          this.setHover(this.pick(mx, my), this.lastMouse);
        });
      }
      return;
    }
    this.noteInput();
    const dx = x - d.lx, dy = y - d.ly;
    if (Math.abs(x - d.x) + Math.abs(y - d.y) > 4) d.moved = true;
    d.lx = x;
    d.ly = y;
    if (!d.moved) return;
    const h = Math.max(1, this.canvas.clientHeight);
    switch (d.mode) {
      case "orbit":
        this.camera.orbit(dx * 0.006 * this.s.orbitSpeed * (this.s.invertX ? -1 : 1), dy * 0.006 * this.s.orbitSpeed * (this.s.invertY ? -1 : 1));
        break;
      case "pan":
        this.camera.pan((dx / h) * this.s.panSpeed, (dy / h) * this.s.panSpeed);
        break;
      case "pin":
        this.dragNode(d.node, dx, dy, d);
        break;
      case "lasso":
        d.pts.push(x, y);
        this.lassoPath.setAttribute("points", ptsStr(d.pts));
        break;
    }
    this.setHover(-1, null);
    this.requestRender();
  }

  private onUp(e: PointerEvent): void {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    try {
      this.canvas.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (d.mode === "lasso") {
      this.lassoPath.setAttribute("points", "");
      if (d.pts.length >= 6) this.finishLasso(d.pts);
      return;
    }
    if (d.mode === "pin" && d.moved && d.pinPos) {
      const id = this.data!.nodes[d.node].id;
      (this.store.pins[this.curShape] ??= {})[id] = d.pinPos;
      this.saveSoon();
      void this.saveCache();
      this.toast("Pinned. Disable “Keep pinned positions” to release.", 1800);
      return;
    }
    if (d.moved) return;
    if (d.button === 1 && d.node >= 0) {
      if (this.s.middleClickAction === "tab") this.host.open(this.data!.nodes[d.node], "tab");
      return;
    }
    if (d.button !== 0) return;
    const node = d.node >= 0 ? d.node : this.pick(d.x, d.y);
    this.click(node, e);
  }

  private click(node: number, e: MouseEvent): void {
    if (node < 0) {
      if (this.selected >= 0 || this.lasso) {
        this.selected = -1;
        this.lasso = null;
        this.rebuildState();
      }
      return;
    }
    const nd = this.data!.nodes[node];
    const act = (a: string, how: OpenHow) => {
      if (a === "none") return;
      if (a === "flyOpen") {
        this.flyToNode(node);
        this.openNode(nd, how);
      } else if (a === "open" || a === "tab" || a === "split" || a === "window") this.openNode(nd, a === "open" ? how : (a as OpenHow));
      else if (a === "select") {
        this.selected = this.selected === node ? -1 : node;
        this.rebuildState();
      } else if (a === "focus") this.focusNode(node);
    };
    if (e.ctrlKey || e.metaKey) return act(this.s.ctrlClickAction, "tab");
    if (e.altKey) return act(this.s.altClickAction, "split");
    if (this.s.dblClickAction !== "none") {
      this.win.clearTimeout(this.clickTimer);
      this.clickTimer = this.win.setTimeout(() => act(this.s.clickAction, "same"), 230);
    } else act(this.s.clickAction, "same");
  }

  private openNode(nd: NodeInfo, how: OpenHow): void {
    if (nd.kind === KIND.TAG) {
      this.toolbar.search.value = "tag:" + nd.id.slice(1);
      this.runSearch(this.toolbar.search.value, false);
      return;
    }
    if (nd.kind === KIND.FOLDER) {
      this.toolbar.search.value = "folder:" + nd.id.replace(/\/$/, "");
      this.runSearch(this.toolbar.search.value, false);
      return;
    }
    this.host.open(nd, how);
  }

  private onDbl(e: MouseEvent): void {
    this.win.clearTimeout(this.clickTimer);
    const [x, y] = this.local(e);
    const node = this.pick(x, y);
    if (node < 0) {
      this.setView("reset");
      return;
    }
    if (this.s.dblClickAction === "focus") this.focusNode(node);
    else if (this.s.dblClickAction === "open") this.openNode(this.data!.nodes[node], "same");
  }

  private onContext(e: MouseEvent): void {
    e.preventDefault();
    const [x, y] = this.local(e);
    if (Math.abs(x - (this.drag?.x ?? x)) > 4) return;
    const node = this.pick(x, y);
    if (node >= 0) {
      const nd = this.data!.nodes[node];
      if (nd.kind === KIND.NOTE || nd.kind === KIND.CANVAS || nd.kind === KIND.ATTACHMENT) this.host.contextMenu(nd, e);
    }
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    this.noteInput();
    const k = Math.exp((e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY) * 0.0012 * this.s.zoomSpeed * (this.s.invertZoom ? -1 : 1));
    this.camera.zoom(k, this.s.zoomMin, this.s.zoomMax);
    this.requestRender();
  }

  private onKey(e: KeyboardEvent): void {
    const t = e.target as HTMLElement;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const map = this.s.shortcuts as Record<string, string>;
    const action = Object.keys(map).find((a) => map[a] && (map[a] === e.key || map[a].toLowerCase() === e.key.toLowerCase()));
    if (!action) return;
    e.preventDefault();
    this.noteInput();
    if (NAV_HOLD.has(action)) {
      if (!e.repeat) this.hold(action, true);
      return;
    }
    switch (action) {
      case "labels":
      case "focusMode":
        return this.toolbarAction(action === "labels" ? "labels" : "focus");
      case "bookmark":
        return this.saveViewBookmark();
      case "back":
        return this.historyStep(-1);
      case "forward":
        return this.historyStep(1);
      case "fit":
      case "panMode":
        return this.navTap(action);
      case "nextShape":
        return this.morphNext();
      case "grow":
        return this.toggleGrowth();
      case "search":
        return this.focusSearch();
      case "cleanView":
        this.cleanView = !this.cleanView;
        return this.updateChrome();
      case "settings":
        return this.drawer.toggle();
      case "legend":
        return this.set("legendOn", !this.s.legendOn);
      case "resetCamera":
        return this.setView("reset");
      case "focusSelected":
        return this.focusNode(this.selected >= 0 ? this.selected : this.hover);
      case "toggle2d":
        return this.set("dimension", this.s.dimension === "2d" ? "3d" : "2d");
      case "clear":
        return this.clearAll();
      default:
        if (action.startsWith("shape")) void this.setShape(SHAPES[+action.slice(5) - 1]);
    }
  }

  private dragNode(i: number, dx: number, dy: number, d: NonNullable<Engine["drag"]>): void {
    if (i < 0) return;
    const cur: V3 = d.pinPos ?? [this.posB[i * 4], this.posB[i * 4 + 1], this.posB[i * 4 + 2]];
    const eye = this.camera.eye;
    const depth = Math.hypot(cur[0] - eye[0], cur[1] - eye[1], cur[2] - eye[2]);
    const k = (2 * depth * Math.tan((this.s.fov * Math.PI) / 360)) / Math.max(1, this.canvas.clientHeight);
    const r = this.camera.right(), u = this.camera.up();
    const p: V3 = [cur[0] + (r[0] * dx - u[0] * dy) * k, cur[1] + (r[1] * dx - u[1] * dy) * k, cur[2] + (r[2] * dx - u[2] * dy) * k];
    d.pinPos = p;
    for (const arr of [this.posA, this.posB]) {
      arr[i * 4] = p[0];
      arr[i * 4 + 1] = p[1];
      arr[i * 4 + 2] = p[2];
    }
    this.renderer?.setNodePos(i, p[0], p[1], p[2], this.posA[i * 4 + 3], this.posB[i * 4 + 3]);
  }

  private finishLasso(pts: number[]): void {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const set = new Set<number>();
    const pos = this.currentNodePositions();
    const out = [0, 0, 0];
    for (let i = 0; i < this.n; i++) {
      if (!this.camera.project([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], w, h, out)) continue;
      if (pointInPoly(out[0], out[1], pts)) set.add(i);
    }
    this.lasso = set.size ? set : null;
    this.rebuildState();
    this.toast(set.size ? `${set.size} selected · Esc to clear` : "Nothing selected", 2000);
  }

  /** Nearest visible node under the cursor, or -1. */
  private pick(x: number, y: number): number {
    if (!this.data || !this.n) return -1;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const pos = this.morphT < 1 ? this.currentNodePositions() : null;
    const pxs = this.camera.pxScale(h) * this.s.sizeScale;
    const out = [0, 0, 0];
    let best = -1, bd = Infinity;
    const growCut = this.growT < 1 ? this.growT : 2;
    for (let i = 0; i < this.n; i++) {
      if (this.state[i * 4] & FLAG.HIDDEN) continue;
      if (this.birth[i] > growCut) continue;
      const px = pos ? pos[i * 3] : this.posB[i * 4], py = pos ? pos[i * 3 + 1] : this.posB[i * 4 + 1], pz = pos ? pos[i * 3 + 2] : this.posB[i * 4 + 2];
      if (!this.camera.project([px, py, pz], w, h, out)) continue;
      const dx = out[0] - x, dy = out[1] - y;
      const d2 = dx * dx + dy * dy;
      const sizePx = this.camera.ortho ? this.style[i * 4 + 3] * pxs : (this.style[i * 4 + 3] * pxs) / Math.max(out[2], 0.01);
      const rad = Math.max(7, sizePx * 0.6 + 3);
      if (d2 < rad * rad && d2 < bd) {
        bd = d2;
        best = i;
      }
    }
    return best;
  }

  private setHover(i: number, e: PointerEvent | null): void {
    if (i === this.hover) {
      if (i >= 0 && e && this.card.root.classList.contains("is-on")) this.positionCard(i, e);
      return;
    }
    this.hover = i;
    this.canvas.style.cursor = i >= 0 ? "pointer" : "";
    this.win.clearTimeout(this.cardTimer);
    this.win.clearTimeout(this.previewTimer);
    this.card.hide();
    this.rebuildState();
    if (i < 0 || !e) return;
    const nd = this.data!.nodes[i];
    if (this.s.hoverCard) this.cardTimer = this.win.setTimeout(() => this.hover === i && this.positionCard(i, e), this.s.hoverDelay);
    if (this.s.hoverPreview && (nd.kind === KIND.NOTE || nd.kind === KIND.CANVAS)) {
      this.previewTimer = this.win.setTimeout(() => {
        if (this.hover === i && this.lastMouse) this.host.hoverPreview(nd, this.lastMouse, this.canvas);
      }, this.s.hoverPreviewDelay);
    }
  }

  private positionCard(i: number, e: PointerEvent): void {
    const [x, y] = this.local(e);
    const nd = this.data!.nodes[i];
    const g = this.groups!;
    const group = g.gradient ? this.names[this.base!.labels[i]] : g.names[g.id[i]];
    const col = rgbToHex([this.style[i * 4], this.style[i * 4 + 1], this.style[i * 4 + 2]]);
    this.card.show(nd, this.s.hoverFields, group ?? "", col, x, y, this.root.getBoundingClientRect());
  }

  // ===================================================================== render loop
  requestRender(): void {
    if (this.raf || this.paused || this.disposed || !this.renderer) return;
    this.raf = this.win.requestAnimationFrame((t) => this.frame(t));
  }

  private continuous(): boolean {
    const s = this.s;
    return (
      this.morphT < 1 ||
      this.styleMix < 1 ||
      this.growing ||
      !!this.tween ||
      this.camera.animating ||
      this.held.size > 0 ||
      this.nav.some((v) => Math.abs(v) > 1e-3) ||
      !!this.recorder ||
      // ambient motion stops while Obsidian is in the background; transitions always finish
      (!(s.pauseUnfocused && !this.focused) && this.ambient())
    );
  }

  private ambient(): boolean {
    const s = this.s;
    return (
      (s.autoRotate && !this.reducedMotion && !this.drag && performance.now() - this.lastInput > s.rotateIdle * 1000) ||
      (s.twinkle > 0 && !this.reducedMotion) ||
      (s.edgePulses && s.edgesOn && !this.reducedMotion) ||
      (s.heatOn && s.heatPulse && !this.reducedMotion)
    );
  }

  private num(k: string): number {
    if (this.tween && k in this.tween.to) {
      const t = this.tween.t;
      const e = 1 - Math.pow(1 - t, 3);
      return this.tween.from[k] + (this.tween.to[k] - this.tween.from[k]) * e;
    }
    return this.s[k] as number;
  }

  private frame(now: number): void {
    // a direct call (benchmarks) must not leave a second requestAnimationFrame chain running
    if (this.raf) this.win.cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.disposed || !this.renderer) return;
    const s = this.s;
    const cap = +s.fpsCap;
    const cont = this.continuous();
    if (cont && cap > 0) {
      const iv = 1000 / cap;
      // (a deadline further away than one interval is stale, e.g. after frames driven with other clocks)
      if (now < this.nextDue - 1 && this.nextDue - now <= iv) {
        this.raf = this.win.requestAnimationFrame((t) => this.frame(t));
        return;
      }
      this.nextDue = now - this.nextDue > iv ? now + iv : this.nextDue + iv;
    }
    const rawDt = this.lastFrame ? Math.min(0.1, (now - this.lastFrame) / 1000) : 1 / 60;
    this.lastFrame = now;
    const dt = rawDt * s.animSpeed;
    this.time += dt;
    // auto quality on continuous frames
    if (cont && s.quality === "auto") this.trackFrame(rawDt * 1000);
    // animations
    if (this.morphT < 1) this.morphT = Math.min(1, this.morphT + dt / this.morphDur);
    if (this.styleMix < 1) this.styleMix = Math.min(1, this.styleMix + dt / 0.6);
    if (this.tween) {
      this.tween.t = Math.min(1, this.tween.t + dt / 0.6);
      if (this.tween.t >= 1) this.tween = null;
    }
    if (this.growing) {
      const dur = this.growIntro ? s.introDuration : s.growthDuration / this.growSpeedMul;
      this.growT += (this.growDir * dt) / Math.max(0.1, dur);
      if (this.growT >= 1 || this.growT <= 0) {
        this.growT = Math.min(1, Math.max(0, this.growT));
        this.growing = false;
        this.growIntro = false;
      }
      this.updateTimeline();
    }
    this.camera.ease = s.camEase;
    this.stepNav(rawDt);
    this.camera.step(dt, s.inertia);
    if (s.autoRotate && !this.reducedMotion && !this.drag && !this.camera.locked2d && now - this.lastInput > s.rotateIdle * 1000) {
      const sp = (s.rotateSpeed * Math.PI) / 180;
      if (s.rotateAxis === "vertical") this.camera.yaw += sp * dt;
      else this.camera.pitch = Math.sin(this.time * sp) * 0.9;
    }
    // render
    const dprCap = this.quality().dpr;
    const lvl = s.quality === "auto" ? this.autoLevel : 0;
    const dpr = Math.min(this.win.devicePixelRatio || 1, lvl >= 1 ? Math.min(dprCap, 1.25) : dprCap);
    const cw = this.canvas.clientWidth, ch = this.canvas.clientHeight;
    if (cw < 2 || ch < 2) return;
    this.renderer.resize(cw, ch, dpr);
    this.camera.update(cw / ch);
    const f = this.uniforms(dpr, lvl);
    this.renderer.render(f);
    this.afterRender(cw, ch);
    if (this.recorder) this.drawRecordingFrame();
    // fps
    this.fpsFrames++;
    if (now - this.fpsT0 > 500) {
      this.fps = (this.fpsFrames * 1000) / (now - this.fpsT0);
      this.fpsFrames = 0;
      this.fpsT0 = now;
    }
    if (s.stats) this.updateStats(dpr);
    if (this.continuous()) this.requestRender();
    else this.updatePause();
  }

  private trackFrame(ms: number): void {
    this.frameTimes.push(ms);
    if (this.frameTimes.length < 90) return;
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    this.frameTimes = [];
    // slow = clearly below the frame-rate cap (a 30 fps cap alone must not lower the quality)
    const cap = +this.s.fpsCap;
    if (avg > Math.max(21, cap > 0 ? 1300 / cap : 0) && this.autoLevel < 4) {
      this.autoLevel++;
      this.toast(`Auto quality: level ${this.autoLevel}`, 1200);
    } else if (avg < 12 && this.autoLevel > 0) this.autoLevel--;
  }

  /** Frame counters exposed for tests and the stats overlay. */
  debugStats() {
    return { fps: this.fps, nodes: this.n, dust: this.D, edges: this.edgeCount, gpuBytes: this.renderer?.gpuBytes ?? 0, base: this.worker?.lastMs.base ?? 0, shape: this.worker?.lastMs.shape ?? 0, shapeName: this.curShape, raf: this.raf !== 0, autoLevel: this.autoLevel, frames: this.frameCount };
  }
  private frameCount = 0;

  private uniforms(dpr: number, lvl: number): FrameUniforms {
    this.frameCount++;
    const s = this.s, cam = this.camera, r = this.renderer!;
    const h = r.height;
    const focus = !!this.search || this.isolate >= 0 || !!this.lasso || !!this.satFocus || this.focusActive;
    const near = Math.max(0.05, cam.dist - 1.6), far = cam.dist + 1.8;
    const origin: number[] = this.curShape === "brain" ? [0, -2.05, -0.48] : [0, 0, 0];
    const kc = [s.edgeLinkColor, s.edgeMutualColor, s.edgeTagColor, s.edgeFolderColor, s.edgeSimilarColor].flatMap((c: string) => hexToRgb(c));
    const ka = [s.edgeLinkAlpha, s.edgeMutualAlpha, s.edgeTagAlpha, s.edgeFolderAlpha, s.edgeSimilarAlpha];
    const decorW = this.curShape === "sphere" ? easeIO(this.morphT) : this.prevShape === "sphere" && this.morphT < 1 ? 1 - easeIO(this.morphT) : 0;
    let dustCount = this.D;
    let edgeCount = this.edgeCount;
    if (lvl >= 3) dustCount = Math.floor(this.D * (lvl >= 4 ? 0.25 : 0.5));
    if (lvl >= 4) edgeCount = Math.floor(edgeCount * 0.5);
    if (cam.dist > s.edgeLodDist) edgeCount = Math.floor(edgeCount * 0.5);
    const bright = this.num("brightness");
    return {
      additive: this.additive,
      dustCount,
      edgeCount,
      drawEdges: s.edgesOn,
      drawDust: true,
      decorAlpha: decorW * 0.6,
      decorColor: hexToRgb(this.theme.light ? "#30405a" : "#c9d6ff"),
      starAlpha: s.stars && !this.theme.light ? s.starBright : 0,
      bloom: { on: s.bloom && lvl < 2, strength: this.num("bloomStrength"), threshold: this.num("bloomThreshold"), scale: +s.bloomScale },
      shared: {
        uView: cam.view,
        uProj: cam.proj,
        uViewport: [r.width, r.height],
        uMorph: this.morphT,
        uStaggerAmt: this.num("morphStaggerAmt"),
        uSwirl: this.num("morphSwirl"),
        uEase: EASE[s.morphEase] ?? 1,
        uGrow: this.growT,
        uGrowWin: this.num("growthWindow"),
        uGrowOrigin: origin,
        uStyleMix: this.styleMix,
        uFocus: focus ? 1 : 0,
        uDimAlpha: this.num("dimAlpha"),
        uDepthRange: [near, far],
        uTime: this.time,
      },
      points: {
        uPxScale: cam.pxScale(h),
        uOrtho: cam.ortho,
        uSizeScale: this.num("sizeScale"),
        uMinPx: this.num("minPx") * dpr,
        uMaxPx: this.num("maxPx") * dpr,
        uDustSize: this.num("dustSize"),
        uDustAlpha: this.num("dustAlpha"),
        uSubSize: this.num("subSize"),
        uGlowRadius: this.num("glowRadius"),
        uGlowIntensity: this.num("glowIntensity"),
        uCoreBright: this.num("coreBright"),
        uTwinkle: this.reducedMotion ? 0 : this.num("twinkle"),
        uDepthFade: this.num("depthFade"),
        uDepthSize: this.num("depthSize"),
        uHoverScale: this.num("hoverScale"),
        uHeatGlow: s.heatOn ? this.num("heatIntensity") : 0,
        uHeatPulse: s.heatOn && s.heatPulse && !this.reducedMotion ? 1 : 0,
        uFadeOld: s.fadeOn ? this.num("fadeAmount") : 0,
        uBrightness: bright,
        uSaturation: this.num("saturation"),
        uContrast: this.num("contrast"),
        uHoverColor: hexToRgb(s.hoverColor),
        uSelectRing: this.num("selectRing"),
        uBaseSize: BASE_SIZE,
        uDustVar: this.num("dustVariation"),
        uSprite: ["soft", "hard", "ring", "diamond", "cross"].indexOf(s.sprite),
      },
      edges: {
        uWidth: this.num("edgeWidth") * dpr,
        uOpacity: this.num("edgeOpacity"),
        uColorMode: ["gradient", "uniform", "kind", "cluster"].indexOf(s.edgeColorMode),
        uEdgeColor: hexToRgb(s.edgeColor),
        uKindColor: kc,
        uKindAlpha: ka,
        uCurve: ["straight", "arc", "bundled"].indexOf(s.edgeShape),
        uCurveAmt: this.num("edgeCurve"),
        uOnlyActive: s.edgesOnlyActive || this.focusActive,
        uHighlight: this.num("edgeHighlight"),
        uDepthFade: this.num("edgeDepthFade"),
        uBrightness: bright,
        uPulses: s.edgePulses && !this.reducedMotion,
        uPulseSpeed: this.num("pulseSpeed"),
        uPulseDensity: this.num("pulseDensity"),
        uPulseLen: this.num("pulseLength"),
      },
    };
  }

  private afterRender(w: number, h: number): void {
    const s = this.s;
    const out = [0, 0, 0];
    // labels
    if (s.labelsOn && this.data && this.base && !this.cleanView) {
      const items: LabelItem[] = [];
      const e = easeIO(this.morphT);
      if (s.clusterLabels) {
        const order = [...this.clusterSize.keys()].filter((c) => this.clusterSize[c] >= 3).sort((a, b) => this.clusterSize[b] - this.clusterSize[a]).slice(0, 24);
        for (const c of order) {
          const a = this.clusterFrom[c] ?? this.clusterTo[c], b = this.clusterTo[c];
          if (!b) continue;
          const p: V3 = [a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e, a[2] + (b[2] - a[2]) * e];
          if (!this.camera.project(p, w, h, out)) continue;
          items.push({ key: "c" + c, text: (this.names[c] ?? "").toUpperCase(), sub: String(this.clusterSize[c]), x: out[0], y: out[1], prio: 1000 + this.clusterSize[c], kind: "cluster" });
        }
      }
      const right = s.labelPlace === "right";
      const cands = this.labelCandidates();
      if (cands.length) {
        const pos = this.morphT < 1 ? this.currentNodePositions() : null;
        for (const i of cands) {
          if (this.state[i * 4] & FLAG.HIDDEN || this.birth[i] > (this.growT < 1 ? this.growT : 2)) continue;
          // in focus mode only the visible neighbourhood is labelled
          if (this.focusActive && !(this.state[i * 4] & (FLAG.MATCH | FLAG.HOVER | FLAG.SELECTED))) continue;
          const p: V3 = pos ? [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]] : [this.posB[i * 4], this.posB[i * 4 + 1], this.posB[i * 4 + 2]];
          if (!this.camera.project(p, w, h, out) || out[0] < 0 || out[1] < 0 || out[0] > w || out[1] > h) continue;
          items.push({ key: "h" + i, text: this.data.nodes[i].title, x: right ? out[0] + 7 : out[0], y: right ? out[1] : out[1] - 12, prio: this.base.pagerank[i] * 100 + (this.hubMask[i] ? 10 : 0), kind: "hub", left: right });
        }
      }
      if (this.hover >= 0 && !this.card.root.classList.contains("is-on")) {
        const i = this.hover;
        const right = s.labelPlace === "right";
        if (this.camera.project([this.posB[i * 4], this.posB[i * 4 + 1], this.posB[i * 4 + 2]], w, h, out)) items.push({ key: "h" + i, text: this.data.nodes[i].title, x: right ? out[0] + 8 : out[0], y: right ? out[1] : out[1] - 14, prio: 1e9, kind: "hub", left: right });
      }
      this.lastLabels = this.labels.update(items, s.labelCollide);
    }
    // satellites
    const decorW = this.curShape === "sphere" ? easeIO(this.morphT) : this.prevShape === "sphere" && this.morphT < 1 ? 1 - easeIO(this.morphT) : 0;
    for (let i = 0; i < this.sats.count; i++) {
      const sat = this.satellites[i];
      if (!sat || !this.camera.project(sat.pos, w, h, out)) {
        this.sats.place(i, -100, -100, 0);
        continue;
      }
      this.sats.place(i, out[0], out[1], this.cleanView ? 0 : decorW);
    }
  }

  private updateStats(dpr: number): void {
    const st = this.debugStats();
    clear(this.statsEl);
    const line = (k: string, v: string) => {
      const r = el("div", { cls: "sy-stat" }, this.statsEl);
      el("span", { text: k }, r);
      el("span", { text: v }, r);
    };
    line("fps", this.fps.toFixed(0));
    line("nodes", st.nodes.toLocaleString("en-US"));
    line("particles", st.dust.toLocaleString("en-US"));
    line("edges", st.edges.toLocaleString("en-US"));
    line("wasm", `${st.base.toFixed(0)} + ${st.shape.toFixed(0)} ms`);
    line("gpu", `${(st.gpuBytes / 1048576).toFixed(1)} MB`);
    line("dpr", dpr.toFixed(2) + (st.autoLevel ? `  auto ${st.autoLevel}` : ""));
  }

  // ===================================================================== export
  async exportPng(scale = 2, transparent = false): Promise<Blob | null> {
    const r = this.renderer;
    if (!r || !this.data) return null;
    const cw = this.canvas.clientWidth, ch = this.canvas.clientHeight;
    const k = Math.max(1, Math.min(4, scale));
    r.resize(cw, ch, k);
    this.camera.update(cw / ch);
    r.render(this.uniforms(k, 0));
    const gl = r.gl;
    const W = r.width, H = r.height;
    const px = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const out = this.doc.createElement("canvas");
    out.width = W;
    out.height = H;
    const ctx = out.getContext("2d")!;
    if (!transparent) {
      const g = ctx.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H / 2, Math.max(W, H) * 0.7);
      g.addColorStop(0, this.s.background === "gradient" ? this.theme.haze : this.theme.bg);
      g.addColorStop(1, this.theme.bg);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    const img = ctx.createImageData(W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const si = ((H - 1 - y) * W + x) * 4, di = (y * W + x) * 4;
        const a = px[si + 3];
        const inv = a > 0 ? 255 / a : 0;
        img.data[di] = Math.min(255, px[si] * inv);
        img.data[di + 1] = Math.min(255, px[si + 1] * inv);
        img.data[di + 2] = Math.min(255, px[si + 2] * inv);
        img.data[di + 3] = a;
      }
    }
    const tmp = this.doc.createElement("canvas");
    tmp.width = W;
    tmp.height = H;
    tmp.getContext("2d")!.putImageData(img, 0, 0);
    ctx.drawImage(tmp, 0, 0);
    // labels
    if (this.s.labelsOn) {
      ctx.font = `${this.s.labelSize * k}px ${getComputedStyle(this.labels.root).getPropertyValue("--sy-label-font") || "monospace"}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = this.s.labelColor;
      for (const e of Array.from(this.labels.root.children) as HTMLElement[]) {
        if (e.style.opacity === "0") continue;
        const m = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(e.style.transform);
        if (m) ctx.fillText(e.querySelector(".sy-label-t")?.textContent ?? e.textContent ?? "", +m[1] * k, +m[2] * k);
      }
    }
    this.requestRender();
    const blob = await new Promise<Blob | null>((res) => out.toBlob(res, "image/png"));
    if (blob) await this.host.savePng(blob, `synapse-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.png`);
    return blob;
  }

  // ===================================================================== toolbar
  get scopeMode(): "global" | "local" {
    return this.scope.mode;
  }

  private layoutToolbar(): void {
    const s = this.s;
    this.toolbar.layout(s.toolbarButtons, s.flySearch, s.scopeSwitch);
    this.toolbar.setScope(this.scope.mode);
    this.toolbar.setDim(s.dimension);
    this.syncToolbar();
  }

  private syncToolbar(): void {
    const s = this.s;
    const tb = this.toolbar;
    tb.setPressed("labels", !!s.labelsOn);
    tb.setPressed("focus", !!s.focusMode);
    tb.setPressed("heat", !!s.heatOn);
    tb.setPressed("timelapse", this.timelapseOpen);
    tb.setPressed("legend", !!s.legendOn);
    tb.setPressed("settings", this.drawer.open);
    tb.setPressed("bookmarks", this.pop.openId === "bookmarks");
    tb.setPressed("history", this.pop.openId === "history");
    tb.setPressed("shape", this.pop.openId === "shape");
    this.dpad.setPressed("panMode", this.panDrag);
  }

  /** Toolbar buttons (also used by commands and keys). */
  toolbarAction(id: string, anchor?: HTMLElement): void {
    const s = this.s;
    const a = anchor ?? this.toolbar.button(id) ?? this.toolbar.root;
    switch (id) {
      case "labels":
        this.set("labelsOn", !s.labelsOn);
        break;
      case "focus":
        this.set("focusMode", !s.focusMode);
        this.toast(s.focusMode ? "Focus mode: hover or select a note" : "Focus mode off", 1400);
        break;
      case "heat":
        this.set("heatOn", !s.heatOn);
        break;
      case "timelapse":
        this.toggleTimelapse();
        break;
      case "bookmarks":
        this.pop.toggle("bookmarks", a, (r) => this.buildBookmarks(r));
        break;
      case "history":
        this.pop.toggle("history", a, (r) => this.buildHistory(r));
        break;
      case "shape":
        this.pop.toggle("shape", a, (r) => {
          popTitle(r, "Shape");
          for (const [sid, label] of SHAPE_OPTS) popItem(r, label, { checked: sid === this.curShape, onClick: () => void this.setShape(sid) });
        });
        break;
      case "legend":
        this.set("legendOn", !s.legendOn);
        break;
      case "png":
        void this.exportPng(s.exportScale, s.exportTransparent);
        break;
      case "dim":
        this.set("dimension", s.dimension === "2d" ? "3d" : "2d");
        break;
      case "settings":
        this.drawer.toggle();
        break;
    }
    this.syncToolbar();
  }

  // ----- fly-to search
  private suggest(q: string): FlyItem[] {
    if (!this.data) return [];
    const needle = q.toLowerCase();
    const scored: [number, number][] = [];
    const nodes = this.data.nodes;
    for (let i = 0; i < nodes.length; i++) {
      const k = nodes[i].kind;
      if (k !== KIND.NOTE && k !== KIND.CANVAS) continue;
      const sc = fuzzyScore(needle, nodes[i].title.toLowerCase());
      if (sc > 0) scored.push([sc + (this.base?.pagerank[i] ?? 0) * 0.5, i]);
    }
    scored.sort((a, b) => b[0] - a[0]);
    return scored.slice(0, 8).map(([, i]) => ({
      i,
      title: nodes[i].title,
      sub: nodes[i].folder,
      color: rgbToHex([this.style[i * 4], this.style[i * 4 + 1], this.style[i * 4 + 2]]),
    }));
  }

  /** Fly to a note and select it. */
  flyToNode(i: number): void {
    if (i < 0 || i >= this.n) return;
    this.focusNode(i);
  }

  // ----- global / local
  async setScope(mode: "global" | "local"): Promise<void> {
    if (mode === this.scope.mode) return;
    this.scope.mode = mode;
    // a note selected in the graph wins over the note open in the editor
    const sel = this.selected >= 0 ? this.data?.nodes[this.selected] : undefined;
    if (mode === "local") this.scope.center = (sel?.kind === KIND.NOTE ? sel.id : null) ?? this.host.activeNote?.() ?? this.scope.center ?? null;
    this.host.scopeChanged?.(mode);
    this.toolbar.setScope(mode);
    this.curShape = this.shapeSetting();
    this.shapeCache.clear();
    this.lastInput = 0;
    await this.reload("settings");
    // the other scope has a very different extent: frame it instead of keeping the old distance
    if (this.data && !this.disposed) this.fitCamera(true);
  }

  // ----- hubs & labels
  private computeHubs(): void {
    if (!this.data || !this.base) return;
    const n = this.n, s = this.s;
    const m = new Uint8Array(n);
    if (s.hubMode === "threshold") {
      for (let i = 0; i < n; i++) {
        const nd = this.data.nodes[i];
        if (nd.links + nd.backlinks > s.hubThreshold) m[i] = 1;
      }
    } else for (const i of this.hubs.slice(0, s.hubCount)) m[i] = 1;
    this.hubMask = m;
  }

  /** Notes that may get a label this frame, most important first (level of detail). */
  private labelCandidates(): number[] {
    const s = this.s;
    const max = s.labelMax as number;
    switch (s.labelMode) {
      case "never":
        return [];
      case "always":
        return this.hubs.slice(0, max);
      case "zoom": {
        // the closer the camera, the more labels (quadratic in the zoom factor)
        const k = Math.max(0, s.labelZoom / Math.max(0.3, this.camera.dist));
        return this.hubs.slice(0, Math.max(3, Math.min(max, Math.round(max * 0.15 * k * k))));
      }
      default: {
        if (this.camera.dist > s.labelZoom) return [];
        if (s.hubMode === "threshold") return this.hubs.filter((i) => this.hubMask[i]).slice(0, max);
        return this.hubs.slice(0, Math.min(max, s.hubLabels));
      }
    }
  }

  // ----- camera pad / keyboard navigation
  /** Start / stop a held navigation action. Short taps still move a noticeable step. */
  hold(action: string, on: boolean): void {
    if (on) {
      this.held.set(action, performance.now());
      this.noteInput();
      this.requestRender();
      return;
    }
    const t0 = this.held.get(action);
    if (t0 === undefined) return;
    const left = 180 - (performance.now() - t0);
    if (left > 0) this.win.setTimeout(() => this.held.get(action) === t0 && this.held.delete(action), left);
    else this.held.delete(action);
    this.requestRender();
  }

  navTap(action: string): void {
    this.noteInput();
    if (action === "fit") this.fitCamera(true, this.startView());
    else if (action === "panMode") {
      this.panDrag = !this.panDrag;
      this.toast(this.panDrag ? "Drag moves the camera" : "Drag rotates the camera", 1400);
    } else if (NAV_HOLD.has(action)) {
      this.hold(action, true);
      this.hold(action, false);
    }
    this.syncToolbar();
    this.requestRender();
  }

  private stepNav(dt: number): void {
    const h = this.held;
    if (!h.size && !this.nav.some((v) => Math.abs(v) > 1e-3)) return;
    const s = this.s;
    const target = [
      (h.has("panRight") ? 1 : 0) - (h.has("panLeft") ? 1 : 0),
      (h.has("panUp") ? 1 : 0) - (h.has("panDown") ? 1 : 0),
      (h.has("rotRight") ? 1 : 0) - (h.has("rotLeft") ? 1 : 0),
      (h.has("zoomIn") ? 1 : 0) - (h.has("zoomOut") ? 1 : 0),
    ];
    // exponential smoothing towards the target velocity ("Smoothing" setting)
    const rate = 4 + 40 * (1 - s.navEase);
    const a = 1 - Math.exp(-dt * rate);
    for (let k = 0; k < 4; k++) {
      this.nav[k] += (target[k] - this.nav[k]) * a;
      if (!h.size && Math.abs(this.nav[k]) < 1e-3) this.nav[k] = 0;
    }
    const [px, py, rot, zm] = this.nav;
    if (px || py) this.camera.pan(px * dt * 0.7 * s.panSpeed, -py * dt * 0.7 * s.panSpeed);
    if (rot && !this.camera.locked2d) this.camera.yaw -= rot * dt * 1.3 * s.orbitSpeed;
    if (zm) this.camera.zoom(Math.exp(-zm * dt * 0.9 * s.zoomSpeed), s.zoomMin, s.zoomMax);
  }

  // ----- history
  /** Remember a visited note (graph clicks, fly-to, and notes opened in Obsidian). */
  visit(path: string): void {
    if (this.history[this.histIdx] === path) return;
    this.history = this.history.slice(0, this.histIdx + 1).filter((p) => p !== path);
    this.history.push(path);
    const max = this.s.historyMax as number;
    if (this.history.length > max) this.history = this.history.slice(-max);
    this.histIdx = this.history.length - 1;
    if (this.pop.openId === "history") this.pop.refresh((r) => this.buildHistory(r));
  }

  historyStep(d: number): void {
    const j = this.histIdx + d;
    if (j < 0 || j >= this.history.length || !this.data) return;
    this.histIdx = j;
    const i = this.data.nodes.findIndex((n) => n.id === this.history[j]);
    if (i >= 0) this.focusNode(i, false);
    else this.toast("That note is not in this graph.", 1400);
    if (this.pop.openId === "history") this.pop.refresh((r) => this.buildHistory(r));
  }

  private buildHistory(r: HTMLElement): void {
    const setIcon = this.host.setIcon.bind(this.host);
    popTitle(r, "History");
    const nav = el("div", { cls: "sy-pop-nav" }, r);
    const mk = (icon: string, label: string, d: number, dis: boolean) => {
      const b = el("button", { cls: "sy-tbtn", attr: { "aria-label": label, title: label } }, nav);
      setIcon(b, icon);
      b.disabled = dis;
      b.onclick = () => this.historyStep(d);
    };
    mk("arrow-left", "Back", -1, this.histIdx <= 0);
    mk("arrow-right", "Forward", 1, this.histIdx >= this.history.length - 1);
    if (!this.history.length) {
      popItem(r, "Nothing visited yet", { disabled: true, onClick: () => {} });
      return;
    }
    for (let j = this.history.length - 1; j >= Math.max(0, this.history.length - 15); j--) {
      const path = this.history[j];
      const i = this.data?.nodes.findIndex((n) => n.id === path) ?? -1;
      const title = i >= 0 ? this.data!.nodes[i].title : path.split("/").pop()!.replace(/\.md$/, "");
      popItem(r, title, {
        checked: j === this.histIdx,
        color: i >= 0 ? rgbToHex([this.style[i * 4], this.style[i * 4 + 1], this.style[i * 4 + 2]]) : undefined,
        onClick: () => this.historyStep(j - this.histIdx),
      });
    }
  }

  // ----- bookmarks
  private get bookmarks(): Bookmark[] {
    return (this.store.bookmarks ??= []);
  }

  private pose(): CameraPose {
    const c = this.camera;
    return { yaw: c.yaw, pitch: c.pitch, dist: c.dist, target: [...c.target] as [number, number, number] };
  }

  saveViewBookmark(): void {
    const n = this.bookmarks.filter((b) => b.kind === "view").length + 1;
    const shape = SHAPE_OPTS.find((o) => o[0] === this.curShape)?.[1] ?? this.curShape;
    this.bookmarks.push({ id: Math.random().toString(36).slice(2, 10), name: `View ${n} · ${shape}`, kind: "view", cam: this.pose(), shape: this.curShape });
    this.saveSoon();
    this.toast("View saved to bookmarks.", 1200);
    if (this.pop.openId === "bookmarks") this.pop.refresh((r) => this.buildBookmarks(r));
  }

  private saveNoteBookmark(i: number): void {
    const nd = this.data?.nodes[i];
    if (!nd || this.bookmarks.some((b) => b.kind === "note" && b.path === nd.id)) return;
    this.bookmarks.push({ id: Math.random().toString(36).slice(2, 10), name: nd.title, kind: "note", path: nd.id });
    this.saveSoon();
  }

  private gotoBookmark(b: Bookmark): void {
    if (b.kind === "note" && b.path) {
      const i = this.data?.nodes.findIndex((n) => n.id === b.path) ?? -1;
      if (i >= 0) this.flyToNode(i);
      else this.toast("That note is not in this graph.", 1400);
      return;
    }
    if (b.cam) {
      const go = () => this.camera.flyTo({ ...b.cam!, target: [...b.cam!.target] as V3 }, this.reducedMotion ? 0 : this.s.focusDuration);
      if (b.shape && b.shape !== this.curShape && (SHAPES as readonly string[]).includes(b.shape)) void this.setShape(b.shape).then(go);
      else go();
      this.requestRender();
    }
  }

  private buildBookmarks(r: HTMLElement): void {
    const setIcon = this.host.setIcon.bind(this.host);
    popTitle(r, "Bookmarks");
    popItem(r, "Save current view", { onClick: () => this.saveViewBookmark() });
    const sel = this.selected >= 0 ? this.selected : -1;
    popItem(r, sel >= 0 ? `Save “${this.data!.nodes[sel].title}”` : "Save selected note", {
      disabled: sel < 0,
      onClick: () => {
        this.saveNoteBookmark(sel);
        this.pop.refresh((x) => this.buildBookmarks(x));
      },
    });
    if (this.bookmarks.length) popTitle(r, "Saved");
    for (const b of this.bookmarks) {
      popItem(r, b.name, {
        sub: b.kind === "view" ? "view" : "note",
        onClick: () => this.gotoBookmark(b),
        setIcon,
        onDelete: () => {
          this.store.bookmarks = this.bookmarks.filter((x) => x.id !== b.id);
          this.saveSoon();
          this.pop.refresh((x) => this.buildBookmarks(x));
        },
      });
    }
  }

  // ----- folder / tag colour keys for the settings editors
  private colorKeys(src: "folders" | "tags"): string[] {
    if (src === "folders") {
      const f = this.host.vaultFolders?.() ?? this.data?.nodes.filter((n) => n.kind === KIND.NOTE).map((n) => n.folder) ?? [];
      return folderColorKeys(f);
    }
    const tags = this.host.vaultTags?.() ?? [...new Set(this.data?.nodes.flatMap((n) => n.tags) ?? [])];
    return [...tags].sort((a, b) => a.localeCompare(b));
  }

  // ----- time-lapse
  toggleTimelapse(): void {
    this.timelapseOpen = !this.timelapseOpen;
    if (this.timelapseOpen) {
      this.growT = 0;
      this.growDir = 1;
      this.growing = true;
      this.updateTimeline();
    } else if (this.recorder) this.stopRecording();
    this.updateChrome();
    this.syncToolbar();
    this.requestRender();
  }

  private toggleRecording(): void {
    if (this.recorder) return this.stopRecording();
    const Rec = (this.win as unknown as { MediaRecorder?: typeof MediaRecorder }).MediaRecorder;
    if (!Rec) return this.toast("Video recording is not available here.");
    const c = this.doc.createElement("canvas");
    c.width = this.canvas.width;
    c.height = this.canvas.height;
    const stream = (c as HTMLCanvasElement & { captureStream(fps?: number): MediaStream }).captureStream(30);
    const type = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((t) => Rec.isTypeSupported(t));
    if (!type) return this.toast("No supported video format.");
    this.recCanvas = c;
    this.recChunks = [];
    const rec = new Rec(stream, { mimeType: type, videoBitsPerSecond: 8_000_000 });
    rec.ondataavailable = (e) => e.data.size && this.recChunks.push(e.data);
    rec.onstop = () => {
      const blob = new Blob(this.recChunks, { type: "video/webm" });
      this.recChunks = [];
      void this.host.savePng(blob, `synapse-timelapse-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.webm`);
      this.toast("Time-lapse saved as video.", 2000);
    };
    this.recorder = rec;
    rec.start(250);
    // replay from the beginning while recording
    this.growT = 0;
    this.growDir = 1;
    this.growing = true;
    this.timeline.setRecording(true);
    this.toast("Recording… stops at the end of the replay.", 1600);
    this.requestRender();
  }

  private stopRecording(): void {
    const r = this.recorder;
    this.recorder = null;
    this.recCanvas = null;
    this.timeline.setRecording(false);
    if (r && r.state !== "inactive") r.stop();
  }

  /** Copy the rendered frame (and the visible labels) into the recording canvas. */
  private drawRecordingFrame(): void {
    const c = this.recCanvas;
    if (!c) return;
    if (c.width !== this.canvas.width || c.height !== this.canvas.height) {
      c.width = this.canvas.width;
      c.height = this.canvas.height;
    }
    const g = c.getContext("2d");
    if (!g) return;
    g.fillStyle = this.theme.bg;
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(this.canvas, 0, 0);
    const k = c.width / Math.max(1, this.canvas.clientWidth);
    g.font = `${this.s.labelSize * k}px ${getComputedStyle(this.labels.root).getPropertyValue("--sy-label-font") || "sans-serif"}`;
    g.fillStyle = this.s.labelColor;
    g.textBaseline = "middle";
    for (const l of this.lastLabels) {
      g.textAlign = l.left ? "left" : "center";
      g.fillText(l.text, l.x * k, l.y * k);
    }
    if (!this.growing && this.growT >= 1) this.stopRecording();
  }

  // ===================================================================== external hooks
  vaultChanged(): void {
    if (this.data) void this.reload("vault");
  }

  setCenter(path: string | null): void {
    if (this.scope.mode !== "local") return;
    if (this.scope.center === path) return;
    this.scope.center = path;
    void this.reload("center");
  }
}

// ===================================================================== helpers
function easeIO(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeF(mode: number, t: number): number {
  if (mode === 0) return t;
  if (mode === 1) return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  if (mode === 2) return t < 0.5 ? 16 * t ** 5 : 1 - Math.pow(-2 * t + 2, 5) / 2;
  return -(Math.cos(Math.PI * t) - 1) / 2;
}

/** CPU mirror of morphPos() in common.glsl. */
function evalMorph(A: Float32Array, B: Float32Array, o: number, s: number, T: number, amt: number, swirl: number, ease: number, out: Float32Array, oo: number): void {
  let t = Math.min(1, Math.max(0, (T - s * amt) / Math.max(1 - amt, 1e-3)));
  t = easeF(ease, t);
  const dx = B[o] - A[o], dy = B[o + 1] - A[o + 1], dz = B[o + 2] - A[o + 2];
  let x = A[o] + dx * t, y = A[o + 1] + dy * t, z = A[o + 2] + dz * t;
  const l = Math.hypot(dx, dy, dz);
  if (swirl > 0 && l > 1e-4) {
    // side = normalize(cross(d/l, up))
    let sx = -dz / l + 1e-4, sy = 1e-4, sz = dx / l + 1e-4;
    const sl = Math.hypot(sx, sy, sz) || 1;
    sx /= sl; sy /= sl; sz /= sl;
    const k = Math.sin(Math.PI * t) * swirl * l * 0.5;
    x += sx * k; y += sy * k; z += sz * k;
  }
  out[oo] = x;
  out[oo + 1] = y;
  out[oo + 2] = z;
}

function ptsStr(p: number[]): string {
  let s = "";
  for (let i = 0; i < p.length; i += 2) s += `${p[i].toFixed(1)},${p[i + 1].toFixed(1)} `;
  return s;
}

function pointInPoly(x: number, y: number, p: number[]): boolean {
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const xi = p[i], yi = p[i + 1], xj = p[j], yj = p[j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi) inside = !inside;
  }
  return inside;
}

function changedFraction(a: GraphData, b: GraphData): number {
  return changedFractionIds(a.nodes.map((n) => n.id), b);
}

function changedFractionIds(oldIds: string[], b: GraphData): number {
  const old = new Set(oldIds);
  let added = 0, kept = 0;
  for (const n of b.nodes) {
    if (old.has(n.id)) kept++;
    else added++;
  }
  const removed = oldIds.length - kept;
  return (added + removed) / Math.max(1, oldIds.length);
}

// ---- cache (base64 typed arrays) ----
function b64(a: ArrayBufferView): string {
  const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
const f32 = (s: string) => {
  const u = unb64(s);
  return new Float32Array(u.buffer, 0, u.byteLength / 4);
};
const u32 = (s: string) => {
  const u = unb64(s);
  return new Uint32Array(u.buffer, 0, u.byteLength / 4);
};

function makeCache(d: GraphData, b: BaseResult, r: ShapeResult, shape: string, paramsKey: string): LayoutCache {
  return {
    signature: d.signature,
    paramsKey,
    shape,
    ids: d.nodes.map((n) => n.id),
    nodes: b64(r.nodes),
    dust: b64(r.dust),
    stagger: b64(r.stagger),
    labels: b64(b.labels),
    pagerank: b64(b.pagerank),
    cls: b64(b.cls),
    dustOwner: b64(b.dustOwner),
    dustKind: b64(b.dustKind),
    simPairs: b64(b.simPairs),
    simW: b64(b.simW),
    clusterPos: b64(b.clusterPos),
    k: b.k,
    terms: b.terms,
  };
}

function restoreCache(c: LayoutCache): { base: BaseResult; shape: ShapeEntry } {
  const base: BaseResult = {
    k: c.k,
    labels: u32(c.labels),
    pagerank: f32(c.pagerank),
    cls: unb64(c.cls),
    dustOwner: u32(c.dustOwner),
    dustKind: unb64(c.dustKind),
    simPairs: u32(c.simPairs),
    simW: f32(c.simW),
    clusterPos: f32(c.clusterPos),
    terms: c.terms,
    timings: new Float32Array(5),
  };
  const res: ShapeResult = { shape: SHAPES.indexOf(c.shape as never), nodes: f32(c.nodes), dust: f32(c.dust), stagger: f32(c.stagger), ms: 0 };
  return { base, shape: { res, stagger: "" } };
}

const NAV_HOLD = new Set(["panUp", "panDown", "panLeft", "panRight", "rotLeft", "rotRight", "zoomIn", "zoomOut"]);

/** Subsequence match with bonuses for word starts and consecutive characters (0 = no match). */
function fuzzyScore(q: string, t: string): number {
  if (!q) return 0;
  const direct = t.indexOf(q);
  if (direct >= 0) return 100 - direct + (direct === 0 ? 50 : 0) - t.length * 0.1;
  let score = 0, ti = 0, run = 0;
  for (const ch of q) {
    const j = t.indexOf(ch, ti);
    if (j < 0) return 0;
    run = j === ti ? run + 1 : 0;
    score += 1 + run * 2 + (j === 0 || t[j - 1] === " " || t[j - 1] === "-" ? 3 : 0);
    ti = j + 1;
  }
  return score - t.length * 0.05;
}
