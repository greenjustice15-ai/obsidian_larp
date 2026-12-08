// Core benchmark (Node): cold base pipeline + every shape on synthetic vaults.
// Built by `node scripts/build.mjs --bench-only`, run by `npm run bench`.
// Measures the same wasm and the same parameter packing the plugin uses.
import { readFileSync } from "node:fs";
import { Core, SHAPES, PackedInput } from "../plugin/src/engine/core-abi";
import { coreParams } from "../plugin/src/engine/params";
import { defaults } from "../plugin/src/engine/settings/schema";

const TOPICS = 24;
const VOCAB = 60;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Synthetic vault: topic vocabularies, intra-topic preferential links, some cross links. */
function synth(n: number, seed = 1): PackedInput {
  const r = rng(seed);
  const topic = new Uint32Array(n);
  const words: string[][] = [];
  for (let t = 0; t < TOPICS; t++) words.push(Array.from({ length: VOCAB }, (_, i) => `t${t}w${i}`));
  const general = Array.from({ length: 200 }, (_, i) => `g${i}`);
  const pairs: number[] = [];
  const byTopic: number[][] = Array.from({ length: TOPICS }, () => []);
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  for (let i = 0; i < n; i++) {
    const t = Math.floor(Math.pow(r(), 1.4) * TOPICS);
    topic[i] = t;
    const pool = byTopic[t];
    const k = 1 + Math.floor(r() * 4);
    for (let j = 0; j < k && pool.length; j++) pairs.push(i, pool[Math.floor(Math.pow(r(), 2) * pool.length)]);
    if (r() < 0.1 && i > 0) pairs.push(i, Math.floor(r() * i));
    pool.push(i);
    const len = 80 + Math.floor(r() * 300);
    const ws: string[] = [];
    for (let w = 0; w < len; w++) ws.push(r() < 0.7 ? words[t][Math.floor(r() * VOCAB)] : general[Math.floor(r() * general.length)]);
    parts.push(enc.encode(ws.join(" ")));
  }
  const off = new Uint32Array(n + 1);
  let tot = 0;
  parts.forEach((p, i) => {
    off[i] = tot;
    tot += p.length;
  });
  off[n] = tot;
  const text = new Uint8Array(tot);
  parts.forEach((p, i) => text.set(p, off[i]));
  const m = pairs.length / 2;
  return {
    n,
    kinds: new Uint8Array(n),
    groups: new Int32Array(n).fill(-1),
    birth: Float32Array.from({ length: n }, (_, i) => i / n),
    weight: Float32Array.from({ length: n }, () => r()),
    subs: new Uint16Array(n),
    edgePairs: Uint32Array.from(pairs),
    edgeW: new Float32Array(m).fill(1),
    edgeKind: new Uint8Array(m),
    text,
    textOff: off,
  };
}

async function main() {
  const wasmPath = process.argv[2] ?? "build/synapse_core.wasm";
  const bytes = readFileSync(wasmPath);
  const sizes = (process.argv[3] ?? "2000,8000,20000").split(",").map(Number);
  const s = defaults();
  const rows: string[] = [];
  for (const n of sizes) {
    const core = await Core.create(bytes);
    const inp = synth(n);
    const params = coreParams(s, true, 200000);
    const t0 = performance.now();
    core.setInput(inp);
    core.setParams(params);
    const base = core.runBase();
    const tBase = performance.now() - t0;
    const bt = Array.from(base.timings).map((x) => x.toFixed(0)).join("/");
    const shapeMs: string[] = [];
    let first = 0;
    for (const id of SHAPES) {
      const t1 = performance.now();
      const res = core.runShape(SHAPES.indexOf(id), 1);
      const ms = performance.now() - t1;
      if (id === "brain") first = ms;
      if (res.nodes.length !== n * 3) throw new Error(`shape ${id}: bad output`);
      shapeMs.push(`${id} ${ms.toFixed(0)}`);
    }
    const cold = tBase + first;
    rows.push(
      `${String(n).padStart(6)} notes | ${String(inp.edgePairs.length / 2).padStart(6)} links | k=${String(base.k).padStart(3)} | ` +
        `dust ${base.dustOwner.length} | base ${tBase.toFixed(0)} ms (sim/community/layout/dust ${bt}) | cold (base+brain) ${cold.toFixed(0)} ms` +
        `${n === 8000 ? (cold < 3000 ? "  [budget <3000 ok]" : "  [BUDGET <3000 EXCEEDED]") : ""} | ${shapeMs.join(", ")}`,
    );
  }
  console.log(`node ${process.version}, wasm ${bytes.length} B`);
  for (const r of rows) console.log(r);
}

void main();
