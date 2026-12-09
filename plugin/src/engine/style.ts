// Pure CPU-side computations: colours, sizes, births, per-node state, edges, groups.
import type { Settings, ColorRule } from "./settings/schema";
import type { GraphData, NodeInfo } from "./types";
import type { BaseResult } from "./core-abi";
import { EDGE, KIND } from "./core-abi";
import { categorical, gradient, separate } from "./theme/palettes";
import { cssToRgb, RGB, scaleLightness, rgbToHex, hexToRgb } from "./theme/color";

export const BASE_SIZE = 0.012;
const DAY = 86400000;

export interface Groups {
  /** group id per node (-1 = gradient mode) */
  id: Int32Array;
  names: string[];
  sizes: number[];
  colors: RGB[];
  gradient: boolean;
  gradientLabels?: [string, string];
}

/** CSR adjacency over the data edges (undirected), used for neighbours / local graph / hover. */
export interface Adjacency {
  off: Uint32Array;
  nb: Uint32Array;
}

export function adjacency(n: number, d: GraphData): Adjacency {
  const deg = new Uint32Array(n);
  for (let i = 0; i < d.edgeA.length; i++) {
    deg[d.edgeA[i]]++;
    deg[d.edgeB[i]]++;
  }
  const off = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) off[i + 1] = off[i] + deg[i];
  const fill = off.slice(0, n);
  const nb = new Uint32Array(off[n]);
  for (let i = 0; i < d.edgeA.length; i++) {
    const a = d.edgeA[i], b = d.edgeB[i];
    nb[fill[a]++] = b;
    nb[fill[b]++] = a;
  }
  return { off, nb };
}

/** Folder levels shared by (almost) every note; they carry no information for colouring. */
export function folderPrefix(folders: string[]): string[] {
  const files = folders.map((f) => ({ folder: f }));
  let prefix: string[] = [];
  for (let depth = 0; depth < 6; depth++) {
    const count = new Map<string, number>();
    let deeper = 0;
    for (const n of files) {
      const seg = n.folder ? n.folder.split("/") : [];
      if (seg.length <= depth || prefix.some((p, i) => seg[i] !== p)) continue;
      deeper++;
      count.set(seg[depth], (count.get(seg[depth]) ?? 0) + 1);
    }
    let best = "", bc = 0;
    for (const [k, v] of count) if (v > bc) { bc = v; best = k; }
    // skip a level only if (almost) all notes share it
    if (!best || bc < files.length * 0.9 || deeper < files.length * 0.9) break;
    prefix = [...prefix, best];
  }
  return prefix;
}

/**
 * "Top folder" relative to the vault's own structure: folder levels shared by (almost) every
 * note are skipped, so a vault that keeps everything under one folder still gets useful
 * groups.
 */
export function folderKeyFn(nodes: NodeInfo[]): (n: NodeInfo, extra?: number) => string {
  const prefix = folderPrefix(nodes.filter((n) => n.kind === 0 || n.kind === 5).map((n) => n.folder ?? ""));
  const base = prefix.length;
  return (n: NodeInfo, extra = 0) => {
    if (!n.folder) return "(root)";
    const seg = n.folder.split("/");
    if (seg.length <= base || prefix.some((p, i) => seg[i] !== p)) return seg.slice(0, 1 + extra).join("/");
    return seg.slice(base, base + 1 + extra).join("/");
  };
}

/**
 * Full path of the folder that decides a note's folder colour: the first level below the
 * shared prefix (e.g. "Notes/Astronomy" when everything lives under "Notes/"). The graph and
 * the sidebar pills both use this, so their colours always agree.
 */
export function colorFolderFn(prefix: string[]): (folder: string) => string {
  const base = prefix.length;
  return (folder: string) => {
    if (!folder) return "(root)";
    const seg = folder.split("/");
    if (seg.length <= base || prefix.some((p, i) => seg[i] !== p)) return seg[0];
    return seg.slice(0, base + 1).join("/");
  };
}

/** Folder colour keys of a set of folders (distinct, sorted). */
export function folderColorKeys(folders: string[]): string[] {
  const fn = colorFolderFn(folderPrefix(folders));
  return [...new Set(folders.map(fn))].filter((k) => k !== "(root)").sort((a, b) => a.localeCompare(b));
}

/**
 * Stable colour per key: user override first, otherwise a palette colour by the key's place in
 * the sorted list (golden-ratio stepping so neighbours in the alphabet don't get similar hues).
 */
export function keyColors(keys: string[], s: Settings, overrides: Record<string, string>): Record<string, string> {
  const sorted = [...new Set(keys)].sort((a, b) => a.localeCompare(b));
  const k = Math.max(1, sorted.length);
  const pal = categorical(s.palette as string, k, s.customPalette as string[]);
  // golden-ratio order spreads neighbours (alphabetically) around the palette; ranking the
  // fractions turns it into a permutation, so no two keys share a colour
  const frac = sorted.map((_, i) => (i * 0.6180339887) % 1);
  const slot = new Array<number>(k);
  [...frac.keys()].sort((a, b) => frac[a] - frac[b]).forEach((i, r) => (slot[i] = r));
  const out: Record<string, string> = {};
  sorted.forEach((key, i) => {
    out[key] = overrides[key] ?? rgbToHex(pal[(k > 2 ? slot[i] : i) % k]);
  });
  return out;
}

/** Display name for each layout cluster: dominant top folder, else top terms, else hub title. */
export function clusterNames(data: GraphData, base: BaseResult): string[] {
  const k = base.k;
  const names: string[] = [];
  const fk = folderKeyFn(data.nodes);
  const folderCount: Map<string, number>[] = Array.from({ length: k }, () => new Map());
  const deepCount: Map<string, number>[] = Array.from({ length: k }, () => new Map());
  const size = new Array<number>(k).fill(0);
  const hub = new Array<number>(k).fill(-1);
  data.nodes.forEach((nd, i) => {
    const c = base.labels[i];
    size[c]++;
    const f = fk(nd);
    folderCount[c].set(f, (folderCount[c].get(f) ?? 0) + 1);
    const g = fk(nd, 1);
    if (g !== f) deepCount[c].set(g, (deepCount[c].get(g) ?? 0) + 1);
    if (hub[c] < 0 || base.pagerank[i] > base.pagerank[hub[c]]) hub[c] = i;
  });
  for (let c = 0; c < k; c++) {
    let best = "";
    let bc = 0;
    for (const [f, v] of folderCount[c]) if (v > bc) { bc = v; best = f; }
    // prefer a more specific sub-folder when it still dominates the cluster
    let dbest = "", dc = 0;
    for (const [f, v] of deepCount[c]) if (v > dc && f.startsWith(best + "/")) { dc = v; dbest = f; }
    if (dbest && dc >= size[c] * 0.45) { best = dbest.split("/").pop()!; bc = dc; }
    if (best && best !== "(root)" && bc >= size[c] * 0.45) names.push(best);
    else if (base.terms[c] && base.terms[c].trim()) names.push(base.terms[c].trim().split(" ").slice(0, 2).join(" · "));
    else names.push(hub[c] >= 0 ? data.nodes[hub[c]].title : `Group ${c + 1}`);
  }
  // disambiguate duplicates
  const seen = new Map<string, number>();
  return names.map((n) => {
    const c = (seen.get(n) ?? 0) + 1;
    seen.set(n, c);
    return c > 1 ? `${n} ${c}` : n;
  });
}

export function computeGroups(s: Settings, data: GraphData, base: BaseResult, clusterNameList: string[], lightTheme: boolean, vaultKeys?: { folders: string[]; tags: string[] }): Groups {
  const n = data.nodes.length;
  const id = new Int32Array(n);
  const pal = s.palette as string;
  const custom = s.customPalette as string[];
  const dark = (c: RGB) => (lightTheme ? scaleLightness(c, 0.72) : c);
  if (s.colorBy === "date" || s.colorBy === "degree") {
    id.fill(-1);
    const vals = data.nodes.map((nd, i) => (s.colorBy === "date" ? nd.date : nd.links + nd.backlinks + base.pagerank[i] * 0.001));
    const ranks = rankNormalize(vals);
    const colors = ranks.map((t) => dark(gradient(pal, t, custom)));
    const lo = s.colorBy === "date" ? fmtDate(Math.min(...vals.filter((v) => v > 0))) : "few links";
    const hi = s.colorBy === "date" ? fmtDate(Math.max(...vals)) : "many links";
    return { id, names: [], sizes: [], colors, gradient: true, gradientLabels: [lo, hi] };
  }
  let keyOf: (nd: NodeInfo, i: number) => string;
  // folder / tag colours come from one shared, stable assignment (also used by the sidebar)
  let fixed: Record<string, string> | null = null;
  let display = (k: string) => k;
  switch (s.colorBy) {
    case "folder": {
      const allFolders = vaultKeys?.folders.length ? vaultKeys.folders : data.nodes.filter((n) => n.kind === 0 || n.kind === 5).map((n) => n.folder);
      const fn = colorFolderFn(folderPrefix(allFolders));
      keyOf = (nd) => fn(nd.folder);
      fixed = keyColors(folderColorKeys(allFolders), s, s.folderColors ?? {});
      display = (k) => k.split("/").pop() ?? k;
      break;
    }
    case "folderDeep":
      keyOf = (nd) => nd.folder || "(root)";
      break;
    case "tag": {
      keyOf = (nd) => nd.tags[0] ?? "(untagged)";
      const tags = vaultKeys?.tags.length ? vaultKeys.tags : [...new Set(data.nodes.flatMap((n) => n.tags))];
      fixed = keyColors(tags, s, s.tagColors ?? {});
      display = (k) => (k === "(untagged)" ? k : "#" + k);
      break;
    }
    case "property":
      keyOf = (nd) => {
        const v = nd.props[s.colorProp];
        return v === undefined || v === null || v === "" ? "(none)" : String(Array.isArray(v) ? v[0] : v);
      };
      break;
    default:
      keyOf = (_nd, i) => clusterNameList[base.labels[i]] ?? "—";
  }
  const map = new Map<string, number>();
  const names: string[] = [];
  const sizes: number[] = [];
  data.nodes.forEach((nd, i) => {
    const key = keyOf(nd, i);
    let g = map.get(key);
    if (g === undefined) {
      g = names.length;
      map.set(key, g);
      names.push(key);
      sizes.push(0);
    }
    id[i] = g;
    sizes[g]++;
  });
  // sort groups by size so legend/colours are stable
  const order = [...names.keys()].sort((a, b) => sizes[b] - sizes[a] || names[a].localeCompare(names[b]));
  const remap = new Int32Array(names.length);
  order.forEach((g, r) => (remap[g] = r));
  for (let i = 0; i < n; i++) id[i] = remap[id[i]];
  const sNames = order.map((g) => display(names[g]));
  const sSizes = order.map((g) => sizes[g]);
  // group adjacency for neighbour separation
  const adjMap = new Map<number, number>();
  const k = sNames.length;
  for (let e = 0; e < data.edgeA.length; e++) {
    const a = id[data.edgeA[e]], b = id[data.edgeB[e]];
    if (a === b) continue;
    const key = Math.min(a, b) * k + Math.max(a, b);
    adjMap.set(key, (adjMap.get(key) ?? 0) + 1);
  }
  // also spatial neighbours: consecutive layout clusters are often adjacent on the shape
  const adj: [number, number, number][] = [];
  for (const [key, w] of adjMap) adj.push([Math.floor(key / k), key % k, w]);
  if (fixed) {
    const fx = fixed;
    const grey: RGB = [0.55, 0.58, 0.64];
    const colors = order.map((g) => dark(fx[names[g]] ? hexToRgb(fx[names[g]]) : grey));
    return { id, names: sNames, sizes: sSizes, colors, gradient: false };
  }
  const palette = categorical(pal, Math.max(k, 1), custom);
  const slot = separate(palette, sSizes, adj, !!s.separation);
  const colors = slot.map((c) => dark(palette[c]));
  return { id, names: sNames, sizes: sSizes, colors, gradient: false };
}

function rankNormalize(v: number[]): number[] {
  const idx = [...v.keys()].sort((a, b) => v[a] - v[b]);
  const out = new Array<number>(v.length);
  const n = Math.max(1, v.length - 1);
  idx.forEach((i, r) => (out[i] = r / n));
  return out;
}

export function fmtDate(ms: number): string {
  if (!isFinite(ms) || ms <= 0) return "—";
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function globToRegex(g: string): RegExp {
  let r = "";
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === "*") {
      if (g[i + 1] === "*") {
        r += ".*";
        i++;
        if (g[i + 1] === "/") i++;
      } else r += "[^/]*";
    } else if (c === "?") r += "[^/]";
    else r += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp("^" + r + "$", "i");
}
export { globToRegex };

function ruleMatcher(r: ColorRule): ((n: NodeInfo) => boolean) | null {
  const p = r.pattern.trim();
  if (!p || !r.enabled) return null;
  switch (r.type) {
    case "folder": {
      const f = p.replace(/^\/+|\/+$/g, "").toLowerCase();
      return (n) => (n.folder.toLowerCase() + "/").startsWith(f + "/");
    }
    case "tag": {
      const t = p.replace(/^#/, "").toLowerCase();
      return (n) => n.tags.some((x) => x.toLowerCase() === t || x.toLowerCase().startsWith(t + "/"));
    }
    case "property": {
      const [k, v] = p.split("=").map((x) => x.trim());
      return (n) => {
        const pv = n.props[k];
        if (v === undefined) return pv !== undefined;
        return Array.isArray(pv) ? pv.map(String).includes(v) : String(pv) === v;
      };
    }
    case "regex":
      try {
        const re = new RegExp(p, "i");
        return (n) => re.test(n.id);
      } catch {
        return null;
      }
    case "glob": {
      const re = globToRegex(p);
      return (n) => re.test(n.id);
    }
  }
  return null;
}

/** style texture data: rgb + world size per node */
export function computeStyle(s: Settings, data: GraphData, base: BaseResult, groups: Groups, lightTheme: boolean, doc: Document, hubMask?: Uint8Array): Float32Array {
  const n = data.nodes.length;
  const out = new Float32Array(n * 4);
  const rules = ((s.colorRules as ColorRule[]) ?? []).map((r) => ({ m: ruleMatcher(r), c: cssToRgb(r.color, doc) })).filter((r) => r.m && r.c);
  // size metric
  const now = Date.now();
  const metric = data.nodes.map((nd, i) => {
    switch (s.sizeBy) {
      case "degree":
        return Math.log1p(nd.links + nd.backlinks);
      case "pagerank":
        return Math.sqrt(base.pagerank[i] ?? 0);
      case "words":
        return Math.log1p(nd.words);
      case "recency":
        return Math.exp(-Math.max(0, now - nd.mtime) / (30 * DAY));
      case "property": {
        const v = Number(nd.props[s.sizeProp]);
        return isFinite(v) ? v : 0;
      }
      default:
        return 0.5;
    }
  });
  let lo = Infinity, hi = -Infinity;
  for (const m of metric) {
    lo = Math.min(lo, m);
    hi = Math.max(hi, m);
  }
  const span = hi - lo > 1e-9 ? hi - lo : 1;
  const hubs = new Set<number>();
  if (hubMask) {
    for (let i = 0; i < n; i++) if (hubMask[i]) hubs.add(i);
  } else if (s.hubCount > 0) {
    [...Array(n).keys()].sort((a, b) => (base.pagerank[b] ?? 0) - (base.pagerank[a] ?? 0)).slice(0, s.hubCount).forEach((i) => hubs.add(i));
  }
  for (let i = 0; i < n; i++) {
    const nd = data.nodes[i];
    let c: RGB | null = null;
    if (s.fmColor) {
      const v = nd.props[s.fmColorKey];
      if (typeof v === "string") c = cssToRgb(v, doc);
    }
    if (!c) for (const r of rules) if (r.m!(nd)) { c = r.c!; break; }
    if (c && lightTheme) c = scaleLightness(c, 0.75);
    if (!c) c = groups.gradient ? groups.colors[i] : groups.colors[groups.id[i]] ?? [1, 1, 1];
    const t = s.sizeBy === "constant" ? 0.5 : (metric[i] - lo) / span;
    let size = s.sizeMin + (s.sizeMax - s.sizeMin) * t;
    if (hubs.has(i)) size *= s.hubBoost;
    if (nd.kind === KIND.TAG || nd.kind === KIND.FOLDER) size = Math.max(size, s.sizeMin * 1.4);
    out[i * 4] = c[0];
    out[i * 4 + 1] = c[1];
    out[i * 4 + 2] = c[2];
    out[i * 4 + 3] = size * BASE_SIZE;
  }
  return out;
}

/** Birth (0..1) per node from dates, rank-normalised. */
export function computeBirth(s: Settings, data: GraphData): Float32Array {
  const n = data.nodes.length;
  const dates = data.nodes.map((nd) => (nd.date > 0 ? nd.date : 0));
  const r = rankNormalize(dates);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = s.growthOrder === "newest" ? 1 - r[i] : r[i];
  return out;
}

function parseDay(v: string, end: boolean): number {
  const m = /^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?$/.exec((v || "").trim());
  if (!m) return NaN;
  const y = +m[1], mo = m[2] ? +m[2] - 1 : end ? 11 : 0;
  const d = m[3] ? +m[3] : end ? new Date(y, mo + 1, 0).getDate() : 1;
  return end ? new Date(y, mo, d, 23, 59, 59, 999).getTime() : new Date(y, mo, d).getTime();
}
export { parseDay };

export const FLAG = { HOVER: 1, SELECTED: 2, MATCH: 4, HIDDEN: 8, NEIGHBOR: 32 } as const;

/** Persistent per-node state that only depends on settings (heat, fade, period). */
export function computeTimeState(s: Settings, data: GraphData, out: Uint8Array): void {
  const now = Date.now();
  const from = parseDay(s.periodFrom, false);
  const to = parseDay(s.periodTo, true);
  data.nodes.forEach((nd, i) => {
    const age = Math.max(0, now - nd.mtime);
    out[i * 4 + 1] = s.heatOn ? Math.round(255 * Math.max(0, 1 - age / (s.heatDays * DAY))) : 0;
    out[i * 4 + 2] = s.fadeOn ? Math.round(255 * Math.min(1, Math.max(0, (age - s.fadeDays * DAY) / (s.fadeDays * DAY)))) : 0;
    const d = nd.date;
    const outOfPeriod = d > 0 && ((isFinite(from) && d < from) || (isFinite(to) && d > to));
    out[i * 4 + 3] = outOfPeriod ? 1 : 0; // stored in alpha, merged into flags by the engine
  });
}

/** Build the edge instance buffer (5 floats each), most important first. */
export function buildEdges(s: Settings, data: GraphData, base: BaseResult, maxEdges: number): { buf: Float32Array; count: number } {
  const on = [s.edgeLinkOn, s.edgeMutualOn, s.edgeTagOn, s.edgeFolderOn, s.edgeSimilarOn];
  const list: { a: number; b: number; k: number; w: number }[] = [];
  const pr = base.pagerank;
  for (let i = 0; i < data.edgeA.length; i++) {
    const k = data.edgeKind[i];
    if (!on[k]) continue;
    const a = data.edgeA[i], b = data.edgeB[i];
    list.push({ a, b, k, w: Math.sqrt((pr[a] ?? 0) * (pr[b] ?? 0)) });
  }
  if (on[EDGE.SIMILAR]) {
    for (let i = 0; i < base.simW.length; i++) {
      const a = base.simPairs[i * 2], b = base.simPairs[i * 2 + 1];
      list.push({ a, b, k: EDGE.SIMILAR, w: base.simW[i] * Math.sqrt((pr[a] ?? 0) * (pr[b] ?? 0)) });
    }
  }
  list.sort((x, y) => y.w - x.w);
  const count = Math.min(list.length, maxEdges);
  const maxW = list.length ? Math.max(list[0].w, 1e-9) : 1;
  const buf = new Float32Array(count * 5);
  for (let i = 0; i < count; i++) {
    const e = list[i];
    buf[i * 5] = e.a;
    buf[i * 5 + 1] = e.b;
    buf[i * 5 + 2] = e.k;
    buf[i * 5 + 3] = Math.sqrt(e.w / maxW);
    buf[i * 5 + 4] = ((e.a * 7919 + e.b * 104729) % 1000) / 1000;
  }
  return { buf, count };
}

export function hashSeed(i: number): number {
  let x = (i + 1) * 2654435761;
  x ^= x >>> 13;
  x = Math.imul(x, 1274126177);
  x ^= x >>> 16;
  return ((x >>> 0) % 10000) / 10000;
}
