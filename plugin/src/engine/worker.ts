// Web Worker entry: owns the wasm core. Bundled separately and inlined as a Blob URL.
import { Core, PackedInput } from "./core-abi";

declare const self: DedicatedWorkerGlobalScope;

let core: Core | null = null;

type Msg =
  | { t: "init"; wasm: ArrayBuffer }
  | { t: "base"; id: number; input: PackedInput; params: Float32Array }
  | { t: "shape"; id: number; shape: number; stagger: number; params?: Float32Array };

self.onmessage = async (e: MessageEvent<Msg>) => {
  const m = e.data;
  try {
    if (m.t === "init") {
      core = await Core.create(m.wasm);
      self.postMessage({ t: "ready" });
      return;
    }
    if (!core) throw new Error("core not initialised");
    if (m.t === "base") {
      const t0 = performance.now();
      core.setParams(m.params);
      core.setInput(m.input);
      const r = core.runBase();
      const ms = performance.now() - t0;
      self.postMessage({ t: "base", id: m.id, r, ms }, [
        r.labels.buffer,
        r.pagerank.buffer,
        r.simPairs.buffer,
        r.simW.buffer,
        r.dustOwner.buffer,
        r.dustKind.buffer,
        r.cls.buffer,
        r.clusterPos.buffer,
        r.timings.buffer,
      ] as Transferable[]);
    } else if (m.t === "shape") {
      if (m.params) core.setParams(m.params);
      const t0 = performance.now();
      const r = core.runShape(m.shape, m.stagger);
      const ms = performance.now() - t0;
      self.postMessage({ t: "shape", id: m.id, r, ms }, [r.nodes.buffer, r.dust.buffer, r.stagger.buffer] as Transferable[]);
    }
  } catch (err) {
    self.postMessage({ t: "error", id: (m as { id?: number }).id ?? -1, msg: String((err as Error)?.stack ?? err) });
  }
};
