// Main-thread side of the worker protocol. The worker source is inlined at build time.
import type { BaseResult, PackedInput, ShapeResult } from "./core-abi";

declare const __SYNAPSE_WORKER__: string;

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

export class WorkerClient {
  private w: Worker;
  private url: string;
  private seq = 1;
  private pending = new Map<number, Pending>();
  private ready: Promise<void>;
  lastMs = { base: 0, shape: 0 };

  constructor(wasm: ArrayBuffer, win: Window = window) {
    const blob = new Blob([__SYNAPSE_WORKER__], { type: "text/javascript" });
    this.url = (win as unknown as typeof globalThis).URL.createObjectURL(blob);
    this.w = new Worker(this.url);
    this.ready = new Promise((resolve, reject) => {
      this.w.onmessage = (e: MessageEvent) => {
        const m = e.data;
        if (m.t === "ready") resolve();
        else if (m.t === "error" && m.id === -1) reject(new Error(m.msg));
        else this.onMessage(m);
      };
      this.w.onerror = (e) => reject(new Error(e.message || "worker error"));
    });
    this.w.postMessage({ t: "init", wasm }, [wasm]);
  }

  private onMessage(m: { t: string; id: number; r?: unknown; ms?: number; msg?: string }): void {
    const p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    if (m.t === "error") p.reject(new Error(m.msg));
    else {
      if (m.t === "base") this.lastMs.base = m.ms ?? 0;
      if (m.t === "shape") this.lastMs.shape = m.ms ?? 0;
      p.resolve(m.r);
    }
  }

  private call<T>(msg: Record<string, unknown>, transfer: Transferable[] = []): Promise<T> {
    return this.ready.then(
      () =>
        new Promise<T>((resolve, reject) => {
          const id = this.seq++;
          this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
          this.w.postMessage({ ...msg, id }, transfer);
        }),
    );
  }

  whenReady(): Promise<void> {
    return this.ready;
  }

  base(input: PackedInput, params: Float32Array): Promise<BaseResult> {
    return this.call<BaseResult>({ t: "base", input, params });
  }

  shape(shape: number, stagger: number, params?: Float32Array): Promise<ShapeResult> {
    return this.call<ShapeResult>({ t: "shape", shape, stagger, params });
  }

  dispose(): void {
    this.w.terminate();
    URL.revokeObjectURL(this.url);
    for (const p of this.pending.values()) p.reject(new Error("disposed"));
    this.pending.clear();
  }
}
