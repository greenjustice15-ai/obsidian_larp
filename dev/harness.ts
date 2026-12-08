// Dev harness: the real engine in a plain browser page, fed with a synthetic vault.
// No Obsidian, no network, nothing persisted except localStorage (settings only).
// Run with `npm run dev` and open http://localhost:5173/harness.html
//   ?n=3000            number of notes (default 1500)
//   ?local=1           local-graph mode centred on note 0
import { Engine } from "../plugin/src/engine/engine";
import type { GraphData, Host, NodeInfo, Store } from "../plugin/src/engine/types";
import { SETTINGS_VERSION, defaults, validate } from "../plugin/src/engine/settings/schema";

const q = new URLSearchParams(location.search);
const N = Math.max(10, Math.min(50000, Number(q.get("n")) || 1500));
const TOPICS = ["astronomy", "garden", "cooking", "music", "travel", "code", "neuro", "photo", "rules", "characters", "places", "costumes"];
const WORDS: Record<string, string[]> = Object.fromEntries(TOPICS.map((t) => [t, Array.from({ length: 40 }, (_, i) => `${t.slice(0, 4)}${i}`)]));

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

function synth(n: number, withText: boolean): GraphData {
  const r = rng(7);
  const nodes: NodeInfo[] = [];
  const A: number[] = [];
  const B: number[] = [];
  const byTopic: number[][] = TOPICS.map(() => []);
  const texts: string[] = [];
  const t0 = Date.UTC(2023, 0, 1);
  for (let i = 0; i < n; i++) {
    const t = Math.floor(Math.pow(r(), 1.3) * TOPICS.length);
    const topic = TOPICS[t];
    const date = t0 + (i / n) * 3 * 365 * 864e5;
    nodes.push({
      id: `${topic}/note ${i}.md`,
      title: `${topic} ${i}`,
      kind: 0,
      folder: topic,
      tags: r() < 0.4 ? [topic] : [],
      props: r() < 0.3 ? { status: r() < 0.5 ? "done" : "draft" } : {},
      ctime: date,
      mtime: date,
      date,
      words: 100 + Math.floor(r() * 900),
      headings: Math.floor(r() * 6),
      links: 0,
      backlinks: 0,
    });
    const pool = byTopic[t];
    const k = i % 37 === 5 ? 0 : 1 + Math.floor(r() * 3);
    for (let j = 0; j < k && pool.length; j++) {
      A.push(i);
      B.push(pool[Math.floor(Math.pow(r(), 2) * pool.length)]);
    }
    if (k && r() < 0.08 && i > 0) {
      A.push(i);
      B.push(Math.floor(r() * i));
    }
    pool.push(i);
    if (withText) texts.push(Array.from({ length: 60 }, () => WORDS[topic][Math.floor(r() * 40)]).join(" "));
  }
  for (let e = 0; e < A.length; e++) {
    nodes[A[e]].links++;
    nodes[B[e]].backlinks++;
  }
  const m = A.length;
  return {
    nodes,
    edgeA: Uint32Array.from(A),
    edgeB: Uint32Array.from(B),
    edgeW: new Float32Array(m).fill(1),
    edgeKind: new Uint8Array(m),
    texts: withText ? texts : undefined,
    signature: `harness-${n}-${withText ? 1 : 0}`,
  };
}

const KEY = "synapse-harness-settings";
function loadStore(): Store {
  let raw: Record<string, unknown> = {};
  try {
    raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
  } catch {
    raw = {};
  }
  return { version: SETTINGS_VERSION, settings: validate(raw, defaults()), presets: [], pins: {}, defaultPreset: "" };
}

const status = document.getElementById("status")!;
const say = (msg: string) => {
  status.textContent = msg;
};

const host: Host = {
  win: window,
  doc: document,
  wasm: () => fetch("out/synapse_core.wasm").then((r) => r.arrayBuffer()),
  getData: async (s, scope) => {
    const d = synth(N, s.simBlend > 0 && s.simK > 0);
    if (scope.mode !== "local") return d;
    // local: note 0 and its direct neighbours
    const keep = new Set<number>([0]);
    for (let e = 0; e < d.edgeA.length; e++) {
      if (d.edgeA[e] === 0) keep.add(d.edgeB[e]);
      if (d.edgeB[e] === 0) keep.add(d.edgeA[e]);
    }
    const idx = [...keep];
    const remap = new Map(idx.map((v, i) => [v, i]));
    const ea: number[] = [], eb: number[] = [];
    for (let e = 0; e < d.edgeA.length; e++) {
      const a = remap.get(d.edgeA[e]), b = remap.get(d.edgeB[e]);
      if (a !== undefined && b !== undefined) {
        ea.push(a);
        eb.push(b);
      }
    }
    return { nodes: idx.map((i) => d.nodes[i]), edgeA: Uint32Array.from(ea), edgeB: Uint32Array.from(eb), edgeW: new Float32Array(ea.length).fill(1), edgeKind: new Uint8Array(ea.length), signature: `local-${idx.length}` };
  },
  open: (n, how) => say(`open ${n.id} (${how})`),
  contextMenu: (n) => say(`context menu: ${n.id}`),
  hoverPreview: () => undefined,
  save: (store) => localStorage.setItem(KEY, JSON.stringify(store.settings)),
  loadCache: async () => null,
  saveCache: async () => undefined,
  setIcon: (el, name) => {
    el.textContent = name.slice(0, 2);
  },
  notice: (msg) => say(msg),
  savePng: async (blob, name) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },
};

const engine = new Engine(document.getElementById("app")!, host, loadStore(), { mode: q.get("local") ? "local" : "global", center: q.get("local") ? "x" : null });
(window as unknown as { engine: Engine }).engine = engine;
void engine.start();
say(`${N} synthetic notes`);
