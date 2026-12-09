import type { Settings } from "./settings/schema";
import type { Preset } from "./settings/presets";

export interface NodeInfo {
  /** Vault path for files; virtual ids for tags ("#tag"), folders ("dir/") and unresolved ("?name"). */
  id: string;
  title: string;
  kind: number;
  folder: string;
  tags: string[];
  props: Record<string, unknown>;
  ctime: number;
  mtime: number;
  /** The date chosen by the "date field" setting (ms). */
  date: number;
  words: number;
  headings: number;
  links: number;
  backlinks: number;
  bookmarked?: boolean;
}

export interface GraphData {
  nodes: NodeInfo[];
  edgeA: Uint32Array;
  edgeB: Uint32Array;
  edgeW: Float32Array;
  /** EDGE kind ids (see core-abi). */
  edgeKind: Uint8Array;
  texts?: string[];
  dense?: Float32Array;
  denseDim?: number;
  /** Changes whenever the graph structure changes (cache key). */
  signature: string;
}

export interface Scope {
  mode: "global" | "local";
  /** Local mode: path of the centre note. */
  center?: string | null;
}

export type OpenHow = "same" | "tab" | "split" | "window";

export interface Store {
  version: number;
  settings: Settings;
  presets: Preset[];
  /** shape -> path -> position */
  pins: Record<string, Record<string, [number, number, number]>>;
  defaultPreset: string;
  /** Saved notes and camera positions (toolbar bookmark menu). */
  bookmarks?: Bookmark[];
}

export interface CameraPose {
  yaw: number;
  pitch: number;
  dist: number;
  target: [number, number, number];
}

export interface Bookmark {
  id: string;
  name: string;
  kind: "note" | "view";
  /** note path (kind note) */
  path?: string;
  /** camera pose + shape (kind view) */
  cam?: CameraPose;
  shape?: string;
}

export interface LayoutCache {
  signature: string;
  paramsKey: string;
  shape: string;
  ids: string[];
  /** base64 Float32 arrays */
  nodes: string;
  dust: string;
  stagger: string;
  labels: string;
  pagerank: string;
  cls: string;
  dustOwner: string;
  dustKind: string;
  simPairs: string;
  simW: string;
  clusterPos: string;
  k: number;
  terms: string[];
}

export interface Host {
  readonly win: Window;
  readonly doc: Document;
  wasm(): Promise<ArrayBuffer>;
  getData(s: Settings, scope: Scope, onStage: (stage: string) => void): Promise<GraphData>;
  open(n: NodeInfo, how: OpenHow): void;
  contextMenu(n: NodeInfo, evt: MouseEvent): void;
  hoverPreview(n: NodeInfo, evt: MouseEvent, target: HTMLElement): void;
  save(store: Store): void;
  loadCache(): Promise<LayoutCache | null>;
  saveCache(c: LayoutCache | null): Promise<void>;
  setIcon(el: HTMLElement, name: string): void;
  notice(msg: string): void;
  savePng(blob: Blob, name: string): Promise<void>;
  /** Folder of every note in the vault (duplicates kept) - the shared basis of folder colours. */
  vaultFolders?(): string[];
  /** All tags of the vault without #. */
  vaultTags?(): string[];
  /** Path of the note open in the editor (centre of the local graph). */
  activeNote?(): string | null;
  /** The view switched between global and local. */
  scopeChanged?(mode: "global" | "local"): void;
  /** Ask for embeddings (Ollama). Returns null when unavailable. */
  embed?(texts: string[], s: Settings, onProgress: (done: number, total: number) => void): Promise<{ data: Float32Array; dim: number } | null>;
}
