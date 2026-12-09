// The Obsidian ItemView hosting one Engine. Implements the engine's Host interface with
// Obsidian APIs (popout-window safe: always uses the view's own window/document).

import { ItemView, Menu, Notice, TFile, WorkspaceLeaf, setIcon, ViewStateResult } from "obsidian";
import { Engine } from "../engine/engine";
import type { GraphData, Host, LayoutCache, NodeInfo, OpenHow, Scope, Store } from "../engine/types";
import type { Settings } from "../engine/settings/schema";
import { KIND } from "../engine/core-abi";
import type SynapsePlugin from "./main";

export const VIEW_TYPE = "synapse-graph-view";

// NOTE: the Host is a separate object on purpose. Implementing it on the view itself would
// shadow ItemView.open(containerEl), which mounts the view and calls onOpen.
export class SynapseView extends ItemView {
  engine: Engine | null = null;
  gscope: Scope = { mode: "global", center: null };
  /** Per-view copy of the shared store (settings are copied; presets/pins are shared). */
  private store: Store | null = null;
  private host: ViewHost;

  constructor(leaf: WorkspaceLeaf, private plugin: SynapsePlugin) {
    super(leaf);
    this.navigation = false;
    this.host = new ViewHost(this, plugin);
  }

  getViewType(): string {
    return VIEW_TYPE;
  }
  getDisplayText(): string {
    return this.gscope.mode === "local" ? "Synapse (local)" : "Synapse graph";
  }
  getIcon(): string {
    return "brain-circuit";
  }

  getState(): Record<string, unknown> {
    return { mode: this.gscope.mode };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const mode = (state as { mode?: string })?.mode === "local" ? "local" : "global";
    if (mode !== this.gscope.mode) {
      this.gscope.mode = mode;
      if (this.engine) this.boot();
    }
    await super.setState(state, result);
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("synapse-view");
    this.boot();
  }

  private boot(): void {
    this.engine?.dispose();
    this.contentEl.empty();
    if (this.gscope.mode === "local") this.gscope.center = this.app.workspace.getActiveFile()?.path ?? this.plugin.lastFile;
    this.store = this.plugin.storeFor();
    this.engine = new Engine(this.contentEl, this.host, this.store, this.gscope);
    this.plugin.engines.add(this.engine);
    void this.engine.start();
  }

  async onClose(): Promise<void> {
    if (this.engine) {
      this.plugin.engines.delete(this.engine);
      this.engine.dispose();
      this.engine = null;
    }
  }

  onResize(): void {
    this.engine?.requestRender();
  }

}

class ViewHost implements Host {
  constructor(private view: SynapseView, private plugin: SynapsePlugin) {}

  private get app() {
    return this.view.app;
  }
  get win(): Window {
    return this.view.containerEl.win ?? window;
  }
  get doc(): Document {
    return this.view.containerEl.doc ?? document;
  }

  wasm(): Promise<ArrayBuffer> {
    return this.plugin.readWasm();
  }

  getData(s: Settings, scope: Scope, onStage: (stage: string) => void): Promise<GraphData> {
    return this.plugin.data.getData(s, scope, onStage);
  }

  private file(n: NodeInfo): TFile | null {
    const f = this.app.vault.getAbstractFileByPath(n.id);
    return f instanceof TFile ? f : null;
  }

  open(n: NodeInfo, how: OpenHow): void {
    if (n.kind === KIND.TAG) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const search = (this.app as any).internalPlugins?.getPluginById?.("global-search")?.instance;
      if (search?.openGlobalSearch) search.openGlobalSearch(`tag:${n.title}`);
      else new Notice(n.title);
      return;
    }
    if (n.kind === KIND.UNRESOLVED) {
      // Opening would create the note – Synapse never writes to the vault, so we only inform.
      new Notice(`“${n.title}” does not exist yet.`);
      return;
    }
    if (n.kind === KIND.FOLDER) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const fe = (this.app as any).internalPlugins?.getPluginById?.("file-explorer")?.instance;
      const folder = this.app.vault.getAbstractFileByPath(n.id.replace(/\/$/, ""));
      if (fe?.revealInFolder && folder) fe.revealInFolder(folder);
      return;
    }
    const f = this.file(n);
    if (!f) return;
    let leaf: WorkspaceLeaf;
    if (how === "tab") leaf = this.app.workspace.getLeaf("tab");
    else if (how === "split") leaf = this.app.workspace.getLeaf("split");
    else if (how === "window") leaf = this.app.workspace.getLeaf("window");
    else {
      const recent = this.app.workspace.getMostRecentLeaf();
      leaf = recent && recent !== this.view.leaf && recent.view.getViewType() !== VIEW_TYPE ? recent : this.app.workspace.getLeaf("tab");
    }
    void leaf.openFile(f);
  }

  contextMenu(n: NodeInfo, evt: MouseEvent): void {
    const f = this.file(n);
    const menu = new Menu();
    if (f) {
      menu.addItem((i) => i.setTitle("Open in new tab").setIcon("file-plus").onClick(() => this.open(n, "tab")));
      menu.addItem((i) => i.setTitle("Open to the right").setIcon("separator-vertical").onClick(() => this.open(n, "split")));
      menu.addSeparator();
      this.app.workspace.trigger("file-menu", menu, f, "synapse-graph", this.view.leaf);
    } else {
      menu.addItem((i) => i.setTitle(n.title).setDisabled(true));
    }
    menu.showAtMouseEvent(evt);
  }

  hoverPreview(n: NodeInfo, evt: MouseEvent, target: HTMLElement): void {
    if (!this.file(n)) return;
    this.app.workspace.trigger("hover-link", {
      event: evt,
      source: VIEW_TYPE,
      hoverParent: this.view,
      targetEl: target,
      linktext: n.id,
      sourcePath: "",
    });
  }

  save(store: Store): void {
    this.plugin.onEngineSave(this.view.engine, store);
  }

  loadCache(): Promise<LayoutCache | null> {
    return this.plugin.loadCache();
  }

  saveCache(c: LayoutCache | null): Promise<void> {
    return this.plugin.saveCache(c);
  }

  setIcon(el: HTMLElement, name: string): void {
    setIcon(el, name);
  }

  notice(msg: string): void {
    new Notice(msg);
  }

  /** Hands the PNG to the system "save as" flow; nothing is written into the vault. */
  async savePng(blob: Blob, name: string): Promise<void> {
    const url = URL.createObjectURL(blob);
    const a = this.doc.createElement("a");
    a.href = url;
    a.download = name;
    this.doc.body.appendChild(a);
    a.click();
    a.remove();
    this.win.setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  vaultFolders(): string[] {
    return this.plugin.data.vaultFolders();
  }

  vaultTags(): string[] {
    return this.plugin.data.vaultTags();
  }

  activeNote(): string | null {
    return this.view.app.workspace.getActiveFile()?.path ?? this.plugin.lastFile ?? null;
  }

  scopeChanged(): void {
    // the mode is part of the view state (getState reads gscope); persist the layout
    this.view.app.workspace.requestSaveLayout();
  }

  embed(texts: string[], s: Settings, onProgress: (d: number, t: number) => void) {
    return this.plugin.data.embed(texts, s, onProgress);
  }
}
