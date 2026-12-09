// Synapse – Obsidian plugin entry. Owns the persistent store (data.json), the layout cache
// (layout.json), vault event wiring and commands. Never writes to the user's notes.

import { Plugin, SuggestModal, TAbstractFile, TFile, Notice, WorkspaceLeaf, App, debounce } from "obsidian";
import { SynapseView, VIEW_TYPE } from "./view";
import { VaultData } from "./data";
import { SynapseSettingTab } from "./settings-tab";
import type { Engine } from "../engine/engine";
import type { LayoutCache, Store } from "../engine/types";
import { SETTINGS_VERSION, defaults, migrate, validate, SCHEMA_BY_KEY, coerce } from "../engine/settings/schema";
import { BUILTIN_PRESETS, Preset } from "../engine/settings/presets";
import { ThemeStyler } from "./theme";

export default class SynapsePlugin extends Plugin {
  store!: Store;
  data!: VaultData;
  engines = new Set<Engine>();
  lastFile: string | null = null;
  private wasmBytes: ArrayBuffer | null = null;
  private cachePending: Promise<void> = Promise.resolve();
  private theme: ThemeStyler | null = null;

  async onload(): Promise<void> {
    await this.loadStore();
    this.data = new VaultData(this.app);
    this.registerView(VIEW_TYPE, (leaf) => new SynapseView(leaf, this));
    this.registerHoverLinkSource(VIEW_TYPE, { display: "Synapse", defaultMod: true });
    this.addSettingTab(new SynapseSettingTab(this.app, this));
    this.addRibbonIcon("brain-circuit", "Open Synapse graph", () => void this.openView("global"));

    this.addCommand({ id: "open-graph", name: "Open graph", callback: () => void this.openView("global") });
    this.addCommand({ id: "open-local-graph", name: "Open local graph", callback: () => void this.openView("local") });
    this.addCommand({ id: "recalculate-layout", name: "Recalculate layout", callback: () => this.withEngine((e) => void e.recompute()) });
    this.addCommand({ id: "toggle-growth-replay", name: "Toggle growth replay", callback: () => this.withEngine((e) => e.toggleGrowth()) });
    this.addCommand({ id: "switch-shape", name: "Switch shape", callback: () => this.withEngine((e) => e.morphNext()) });
    this.addCommand({
      id: "apply-preset",
      name: "Apply preset",
      callback: () => this.withEngine((e) => new PresetModal(this.app, [...BUILTIN_PRESETS, ...this.store.presets], (p) => e.applyPresetById(p.id)).open()),
    });
    this.addCommand({
      id: "export-png",
      name: "Export PNG",
      callback: () => this.withEngine((e) => void e.exportPng(this.store.settings.exportScale, this.store.settings.exportTransparent)),
    });
    // toolbar / camera pad actions, so they can get Obsidian hotkeys
    const acts: [string, string, (e: Engine) => void][] = [
      ["toggle-labels", "Toggle labels", (e) => e.toolbarAction("labels")],
      ["toggle-focus-mode", "Toggle focus mode", (e) => e.toolbarAction("focus")],
      ["toggle-timelapse", "Toggle time-lapse", (e) => e.toolbarAction("timelapse")],
      ["bookmark-view", "Bookmark current view", (e) => e.saveViewBookmark()],
      ["history-back", "Go back in history", (e) => e.historyStep(-1)],
      ["history-forward", "Go forward in history", (e) => e.historyStep(1)],
      ["fit-graph", "Fit graph to view", (e) => e.navTap("fit")],
      ["toggle-pan-mode", "Toggle drag-to-pan", (e) => e.navTap("panMode")],
      ["pan-up", "Move camera up", (e) => e.navTap("panUp")],
      ["pan-down", "Move camera down", (e) => e.navTap("panDown")],
      ["pan-left", "Move camera left", (e) => e.navTap("panLeft")],
      ["pan-right", "Move camera right", (e) => e.navTap("panRight")],
      ["rotate-left", "Rotate camera left", (e) => e.navTap("rotLeft")],
      ["rotate-right", "Rotate camera right", (e) => e.navTap("rotRight")],
      ["zoom-in", "Zoom in", (e) => e.navTap("zoomIn")],
      ["zoom-out", "Zoom out", (e) => e.navTap("zoomOut")],
      ["toggle-scope", "Switch global / local", (e) => void e.setScope(e.scopeMode === "global" ? "local" : "global")],
    ];
    for (const [id, name, fn] of acts) this.addCommand({ id, name, callback: () => this.withEngine(fn) });
    this.addCommand({ id: "toggle-theme", name: "Toggle Obsidian theme styling", callback: () => this.setSetting("themeOn", !this.store.settings.themeOn) });

    // Obsidian-wide styling (folder pills, tags, callouts...): only presentation, removed on unload
    this.theme = new ThemeStyler(document);
    this.app.workspace.onLayoutReady(() => this.applyTheme());

    // vault changes -> debounced incremental update in every open view
    const changed = debounce(() => {
      this.engines.forEach((e) => e.vaultChanged());
      this.applyTheme();
    }, 900, true);
    this.registerEvent(this.app.metadataCache.on("resolved", changed));
    this.registerEvent(this.app.vault.on("delete", (f: TAbstractFile) => {
      this.data.forget(f.path);
      changed();
    }));
    this.registerEvent(this.app.vault.on("rename", (f: TAbstractFile, old: string) => {
      this.data.rename(old, f.path);
      changed();
    }));
    // local graph follows the active note
    this.registerEvent(this.app.workspace.on("file-open", (f: TFile | null) => {
      if (!f) return;
      this.lastFile = f.path;
      for (const e of this.engines) e.visit(f.path);
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
        const v = leaf.view as unknown as SynapseView;
        if (v.gscope.mode === "local") v.engine?.setCenter(f.path);
      }
    }));
  }

  onunload(): void {
    // views are detached by Obsidian; engines dispose in onClose
    this.theme?.remove();
  }

  private applyThemeSoon = debounce(() => this.applyTheme(), 120, true);

  applyTheme(): void {
    this.theme?.apply(this.store.settings, this.data.vaultFolders());
  }

  // ------------------------------------------------------------------ views
  async openView(mode: "global" | "local"): Promise<void> {
    const ws = this.app.workspace;
    // read the mode from the view state: a not-yet-shown (deferred) leaf has no SynapseView yet
    const existing = ws.getLeavesOfType(VIEW_TYPE).find((l) => ((l.getViewState().state as { mode?: string })?.mode ?? "global") === mode);
    if (existing) {
      await ws.revealLeaf(existing);
      return;
    }
    const leaf: WorkspaceLeaf = mode === "local" ? ws.getRightLeaf(false) ?? ws.getLeaf("split") : ws.getLeaf("tab");
    await leaf.setViewState({ type: VIEW_TYPE, active: true, state: { mode } });
    await ws.revealLeaf(leaf);
  }

  private withEngine(fn: (e: Engine) => void): void {
    const active = this.app.workspace.getActiveViewOfType(SynapseView);
    const e = active?.engine ?? [...this.engines][0];
    if (e) fn(e);
    else new Notice("Open the Synapse graph first.");
  }

  // ------------------------------------------------------------------ store
  private async loadStore(): Promise<void> {
    const raw = ((await this.loadData()) ?? {}) as Partial<Store> & Record<string, unknown>;
    const ver = typeof raw.version === "number" ? raw.version : 0;
    const settings = validate(migrate((raw.settings ?? {}) as Record<string, unknown>, ver), defaults());
    const presets: Preset[] = Array.isArray(raw.presets) ? (raw.presets as Preset[]).filter((p) => p && typeof p.id === "string" && p.values) : [];
    const pins = raw.pins && typeof raw.pins === "object" ? (raw.pins as Store["pins"]) : {};
    const bookmarks = Array.isArray(raw.bookmarks) ? (raw.bookmarks as Store["bookmarks"])!.filter((b) => b && typeof b.id === "string" && typeof b.name === "string" && (b.kind === "note" || b.kind === "view")) : [];
    this.store = { version: SETTINGS_VERSION, settings, presets, pins, defaultPreset: typeof raw.defaultPreset === "string" ? raw.defaultPreset : "", bookmarks };
  }

  /** A per-view store: own settings object (so each engine can detect changes), shared presets/pins. */
  storeFor(): Store {
    return { ...this.store, settings: { ...this.store.settings } };
  }

  private saveStore = debounce(() => void this.saveData(this.store), 500, true);

  /** An engine changed its settings/presets: adopt them and forward to the other views. */
  onEngineSave(from: Engine | null, s: Store): void {
    const changed: [string, unknown][] = [];
    for (const k in s.settings) {
      if (JSON.stringify(s.settings[k]) !== JSON.stringify(this.store.settings[k])) changed.push([k, s.settings[k]]);
    }
    for (const [k, v] of changed) this.store.settings[k] = structuredClone(v);
    this.store.presets = s.presets;
    this.store.pins = s.pins;
    this.store.defaultPreset = s.defaultPreset;
    this.store.bookmarks = s.bookmarks;
    if (changed.length) this.applyThemeSoon();
    for (const e of this.engines) {
      if (e === from) continue;
      for (const [k, v] of changed) e.set(k, v);
    }
    this.saveStore();
  }

  /** From the settings tab. */
  setSetting(key: string, value: unknown): void {
    const def = SCHEMA_BY_KEY[key];
    if (!def) return;
    const v = coerce(def, value);
    if (v === undefined) return;
    this.store.settings[key] = v;
    for (const e of this.engines) e.set(key, v);
    this.applyThemeSoon();
    this.saveStore();
  }

  // ------------------------------------------------------------------ files in the plugin folder
  private path(name: string): string {
    return `${this.manifest.dir}/${name}`;
  }

  async readWasm(): Promise<ArrayBuffer> {
    if (!this.wasmBytes) this.wasmBytes = await this.app.vault.adapter.readBinary(this.path("synapse_core.wasm"));
    return this.wasmBytes.slice(0);
  }

  async loadCache(): Promise<LayoutCache | null> {
    const p = this.path("layout.json");
    if (!(await this.app.vault.adapter.exists(p))) return null;
    try {
      return JSON.parse(await this.app.vault.adapter.read(p)) as LayoutCache;
    } catch {
      return null;
    }
  }

  saveCache(c: LayoutCache | null): Promise<void> {
    const p = this.path("layout.json");
    // serialise writes
    this.cachePending = this.cachePending.then(async () => {
      if (c) await this.app.vault.adapter.write(p, JSON.stringify(c));
      else if (await this.app.vault.adapter.exists(p)) await this.app.vault.adapter.remove(p);
    }).catch((e) => console.warn("Synapse: cache write failed", e));
    return this.cachePending;
  }
}

class PresetModal extends SuggestModal<Preset> {
  constructor(app: App, private presets: Preset[], private pick: (p: Preset) => void) {
    super(app);
    this.setPlaceholder("Apply a Synapse preset…");
  }
  getSuggestions(q: string): Preset[] {
    const l = q.toLowerCase();
    return this.presets.filter((p) => p.name.toLowerCase().includes(l));
  }
  renderSuggestion(p: Preset, el: HTMLElement): void {
    el.createDiv({ text: p.name });
  }
  onChooseSuggestion(p: Preset): void {
    this.pick(p);
  }
}
