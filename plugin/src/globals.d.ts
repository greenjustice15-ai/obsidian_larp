declare module "*.glsl" {
  const src: string;
  export default src;
}
declare const __SYNAPSE_WORKER__: string;
// Worker global type (the worker file is compiled with the DOM lib; this is enough for our usage)
interface DedicatedWorkerGlobalScope {
  onmessage: ((e: MessageEvent) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}
