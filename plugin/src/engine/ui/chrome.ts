// View chrome: toolbar, hint bar, legend, hover card, histogram/timeline, labels,
// satellites, stats overlay, loading + empty/error states.
import { el, clear, fmtNum, svgEl } from "./dom";
import type { Settings } from "../settings/schema";
import type { NodeInfo } from "../types";
import type { Groups } from "../style";
import { fmtDate } from "../style";
import { rgbToHex } from "../theme/color";

type SetIcon = (e: HTMLElement, name: string) => void;

export interface FlyItem {
  i: number;
  title: string;
  sub: string;
  color: string;
}

export interface ToolbarHandlers {
  /** highlight search (prefixes like tag: work as before) */
  search(q: string, submit: boolean): void;
  /** fuzzy suggestions for the fly-to field */
  suggest(q: string): FlyItem[];
  flyTo(i: number): void;
  scope(mode: "global" | "local"): void;
  button(id: string, anchor: HTMLElement): void;
}

const TB_ICONS: Record<string, [string, string]> = {
  labels: ["type", "Labels"],
  focus: ["crosshair", "Focus mode"],
  heat: ["flame", "Activity heat"],
  timelapse: ["calendar-clock", "Time-lapse"],
  bookmarks: ["bookmark", "Bookmarks"],
  history: ["history", "History"],
  shape: ["brain", "Shape"],
  legend: ["list", "Legend"],
  png: ["image-down", "Export PNG"],
  dim: ["box", "2D / 3D"],
  settings: ["sliders-horizontal", "Settings"],
};

/** Top bar: fly-to search, Global | Local switch and a configurable row of icon buttons. */
export class Toolbar {
  readonly root: HTMLElement;
  readonly search: HTMLInputElement;
  private fly: HTMLElement;
  private list: HTMLElement;
  private items: FlyItem[] = [];
  private active = -1;
  private scopeSeg: HTMLElement;
  private scopeBtns = new Map<string, HTMLButtonElement>();
  private btnRow: HTMLElement;
  private btns = new Map<string, HTMLButtonElement>();
  private pressed = new Map<string, boolean>();

  constructor(parent: HTMLElement, private h: ToolbarHandlers, private setIcon: SetIcon) {
    this.root = el("div", { cls: "sy-toolbar" }, parent);
    this.fly = el("div", { cls: "sy-fly" }, this.root);
    this.search = el("input", { cls: "sy-fly-input", attr: { type: "search", placeholder: "Fly to note…", "aria-label": "Fly to note", spellcheck: "false", autocomplete: "off", role: "combobox", "aria-expanded": "false" } }, this.fly);
    this.list = el("div", { cls: "sy-fly-list", attr: { role: "listbox" } }, this.fly);
    this.search.oninput = () => {
      h.search(this.search.value, false);
      this.showSuggestions();
    };
    this.search.onfocus = () => this.showSuggestions();
    this.search.onblur = () => window.setTimeout(() => this.hideSuggestions(), 150);
    this.search.onkeydown = (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (this.items.length) this.setActive((this.active + (e.key === "ArrowDown" ? 1 : -1) + this.items.length) % this.items.length);
      } else if (e.key === "Enter") {
        e.preventDefault();
        const it = this.items[Math.max(0, this.active)];
        if (it) this.choose(it);
        else h.search(this.search.value, true);
      } else if (e.key === "Escape") {
        this.search.value = "";
        h.search("", false);
        this.hideSuggestions();
        this.search.blur();
      }
      e.stopPropagation();
    };
    this.scopeSeg = el("div", { cls: "sy-scope", attr: { role: "radiogroup", "aria-label": "Graph scope" } }, this.root);
    for (const [m, l] of [["global", "Global"], ["local", "Local"]] as const) {
      const b = el("button", { cls: "sy-scope-btn", text: l, attr: { role: "radio", "aria-checked": "false" } }, this.scopeSeg);
      b.onclick = () => h.scope(m);
      this.scopeBtns.set(m, b);
    }
    this.btnRow = el("div", { cls: "sy-tb-btns" }, this.root);
  }

  /** (Re)build the icon buttons in the configured order. */
  layout(order: { id: string; on: boolean }[], showFly: boolean, showScope: boolean): void {
    this.fly.style.display = showFly ? "" : "none";
    this.scopeSeg.style.display = showScope ? "" : "none";
    clear(this.btnRow);
    this.btns.clear();
    for (const it of order) {
      if (!it.on || !TB_ICONS[it.id]) continue;
      const [icon, label] = TB_ICONS[it.id];
      const b = el("button", { cls: "sy-tbtn", attr: { "aria-label": label, title: label, "data-id": it.id } }, this.btnRow);
      if (it.id === "dim") b.textContent = "3D";
      else this.setIcon(b, icon);
      b.onclick = () => this.h.button(it.id, b);
      this.btns.set(it.id, b);
      if (this.pressed.has(it.id)) b.setAttribute("aria-pressed", String(this.pressed.get(it.id)));
    }
  }

  setPressed(id: string, on: boolean): void {
    this.pressed.set(id, on);
    this.btns.get(id)?.setAttribute("aria-pressed", String(on));
  }
  setScope(mode: string): void {
    for (const [m, b] of this.scopeBtns) b.setAttribute("aria-checked", String(m === mode));
  }
  setDim(d: string): void {
    const b = this.btns.get("dim");
    if (b) b.textContent = d === "2d" ? "2D" : "3D";
  }
  button(id: string): HTMLButtonElement | undefined {
    return this.btns.get(id);
  }

  private showSuggestions(): void {
    const q = this.search.value.trim();
    this.items = q && !/^[a-z]+:/i.test(q) ? this.h.suggest(q) : [];
    clear(this.list);
    this.items.forEach((it, k) => {
      const row = el("div", { cls: "sy-fly-item", attr: { role: "option" } }, this.list);
      const dot = el("span", { cls: "sy-dot" }, row);
      dot.style.background = it.color;
      el("span", { cls: "sy-fly-title", text: it.title }, row);
      if (it.sub) el("span", { cls: "sy-fly-sub", text: it.sub }, row);
      row.onmousedown = (e) => {
        e.preventDefault();
        this.choose(it);
      };
      row.onmouseenter = () => this.setActive(k);
    });
    this.active = this.items.length ? 0 : -1;
    this.setActive(this.active);
    this.list.classList.toggle("is-on", this.items.length > 0);
    this.search.setAttribute("aria-expanded", String(this.items.length > 0));
  }
  private setActive(k: number): void {
    this.active = k;
    [...this.list.children].forEach((c, i) => c.classList.toggle("is-active", i === k));
  }
  private hideSuggestions(): void {
    this.list.classList.remove("is-on");
    this.search.setAttribute("aria-expanded", "false");
  }
  private choose(it: FlyItem): void {
    this.hideSuggestions();
    this.search.blur();
    this.h.flyTo(it.i);
  }
}

/** Small menu anchored below a toolbar button; closes on outside click or Escape. */
export class Popover {
  readonly root: HTMLElement;
  private owner = "";
  private off: (() => void) | null = null;
  constructor(private parent: HTMLElement) {
    this.root = el("div", { cls: "sy-pop", attr: { role: "menu" } }, parent);
  }
  get openId(): string {
    return this.root.classList.contains("is-on") ? this.owner : "";
  }
  /** Toggle the popover for `id`; `build` fills it. */
  toggle(id: string, anchor: HTMLElement, build: (root: HTMLElement) => void): void {
    if (this.openId === id) return this.close();
    this.owner = id;
    this.refresh(build);
    const pr = this.parent.getBoundingClientRect(), ar = anchor.getBoundingClientRect();
    this.root.classList.add("is-on");
    const w = this.root.offsetWidth || 240;
    const left = Math.max(8, Math.min(ar.right - pr.left - w, pr.width - w - 8));
    this.root.style.left = left + "px";
    this.root.style.top = ar.bottom - pr.top + 6 + "px";
    const doc = this.parent.ownerDocument;
    const onDown = (e: Event) => {
      if (!this.root.contains(e.target as Node) && !anchor.contains(e.target as Node)) this.close();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && this.close();
    doc.addEventListener("pointerdown", onDown, true);
    doc.addEventListener("keydown", onKey, true);
    this.off?.();
    this.off = () => {
      doc.removeEventListener("pointerdown", onDown, true);
      doc.removeEventListener("keydown", onKey, true);
    };
  }
  refresh(build: (root: HTMLElement) => void): void {
    clear(this.root);
    build(this.root);
  }
  close(): void {
    this.root.classList.remove("is-on");
    this.off?.();
    this.off = null;
  }
}

/** Helpers to fill a popover. */
export function popTitle(root: HTMLElement, text: string): void {
  el("div", { cls: "sy-pop-title", text }, root);
}
export function popItem(root: HTMLElement, text: string, opts: { sub?: string; checked?: boolean; color?: string; onClick: () => void; onDelete?: () => void; disabled?: boolean; setIcon?: SetIcon }): HTMLElement {
  const row = el("div", { cls: "sy-pop-row" }, root);
  const b = el("button", { cls: "sy-pop-item", attr: { role: "menuitem" } }, row);
  if (opts.checked !== undefined) b.setAttribute("aria-checked", String(opts.checked));
  if (opts.color) {
    const d = el("span", { cls: "sy-dot" }, b);
    d.style.background = opts.color;
  }
  el("span", { cls: "sy-pop-text", text }, b);
  if (opts.sub) el("span", { cls: "sy-pop-sub", text: opts.sub }, b);
  b.disabled = !!opts.disabled;
  b.onclick = opts.onClick;
  if (opts.onDelete && opts.setIcon) {
    const x = el("button", { cls: "sy-pop-del", attr: { "aria-label": "Remove " + text } }, row);
    opts.setIcon(x, "x");
    x.onclick = opts.onDelete;
  }
  return row;
}

/** 3 × 4 camera pad. Hold a button to keep moving. */
export interface DpadHandlers {
  hold(action: string, on: boolean): void;
  tap(action: string): void;
}
export class Dpad {
  readonly root: HTMLElement;
  private btns = new Map<string, HTMLButtonElement>();
  constructor(parent: HTMLElement, h: DpadHandlers, setIcon: SetIcon) {
    this.root = el("div", { cls: "sy-dpad", attr: { role: "toolbar", "aria-label": "Camera" } }, parent);
    const cells: ([string, string, string, boolean] | null)[] = [
      null, ["panUp", "chevron-up", "Move up", true], null,
      ["panLeft", "chevron-left", "Move left", true], ["fit", "scan", "Fit all", false], ["panRight", "chevron-right", "Move right", true],
      ["rotLeft", "rotate-ccw", "Rotate left", true], ["panDown", "chevron-down", "Move down", true], ["rotRight", "rotate-cw", "Rotate right", true],
      ["zoomOut", "minus", "Zoom out", true], ["panMode", "move", "Drag pans instead of rotating", false], ["zoomIn", "plus", "Zoom in", true],
    ];
    for (const c of cells) {
      if (!c) {
        el("span", { cls: "sy-dpad-gap" }, this.root);
        continue;
      }
      const [action, icon, label, holdable] = c;
      const b = el("button", { cls: "sy-tbtn", attr: { "aria-label": label, title: label } }, this.root);
      setIcon(b, icon);
      this.btns.set(action, b);
      if (!holdable) {
        b.onclick = () => h.tap(action);
        continue;
      }
      const up = () => h.hold(action, false);
      b.onpointerdown = (e) => {
        e.preventDefault();
        b.setPointerCapture(e.pointerId);
        h.hold(action, true);
      };
      b.onpointerup = up;
      b.onpointercancel = up;
      b.onlostpointercapture = up;
      // keyboard users: Enter / Space give one step
      b.onkeydown = (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          h.hold(action, true);
          window.setTimeout(() => h.hold(action, false), 160);
        }
      };
    }
  }
  setPressed(action: string, on: boolean): void {
    this.btns.get(action)?.setAttribute("aria-pressed", String(on));
  }
  place(pos: string, visible: boolean): void {
    this.root.dataset.pos = pos;
    this.root.style.display = visible ? "" : "none";
  }
}

export class HintBar {
  readonly root: HTMLElement;
  private stats: HTMLElement;
  private hints: HTMLElement;
  constructor(parent: HTMLElement) {
    this.root = el("div", { cls: "sy-hintbar" }, parent);
    this.hints = el("div", { cls: "sy-hints" }, this.root);
    this.stats = el("div", { cls: "sy-hint-stats" }, this.root);
  }
  setHints(keys: Record<string, string>): void {
    clear(this.hints);
    const k = (v: string | undefined) => (!v ? "" : v === " " ? "space" : v.length === 1 ? v.toUpperCase() : v);
    const items: [string, string][] = [
      ["drag", "orbit"],
      ["right-drag", "pan"],
      ["scroll", "zoom"],
      [k(keys.nextShape), "morph"],
      [k(keys.grow), "watch it grow"],
      [k(keys.search), "search"],
      [k(keys.cleanView), "clean view"],
    ];
    for (const [key, what] of items) {
      if (!key) continue;
      const s = el("span", { cls: "sy-hint" }, this.hints);
      el("kbd", { text: key }, s);
      el("span", { text: what }, s);
    }
  }
  setStats(notes: number, links: number, particles: number): void {
    this.stats.textContent = `${fmtNum(notes)} notes · ${fmtNum(links)} links · ${fmtNum(particles)} particles`;
  }
}

export class Legend {
  readonly root: HTMLElement;
  constructor(parent: HTMLElement) {
    this.root = el("div", { cls: "sy-legend sy-glass" }, parent);
  }
  render(g: Groups, s: Settings, active: number, hidden: Set<number>, onClick: (i: number) => void, onHover: (i: number) => void): void {
    clear(this.root);
    this.root.className = `sy-legend sy-glass sy-legend-${s.legendPos} sy-legend-${s.legendSize}`;
    this.root.style.display = s.legendOn ? "" : "none";
    el("div", { cls: "sy-eyebrow", text: "Key" }, this.root);
    if (g.gradient) {
      const bar = el("div", { cls: "sy-legend-gradient" }, this.root);
      const stops = [0, 0.25, 0.5, 0.75, 1].map((t) => {
        const idx = Math.round(t * (g.colors.length - 1));
        return rgbToHex(g.colors[idx] ?? [1, 1, 1]);
      });
      // colours are per node, so sample sorted by rank
      bar.style.background = `linear-gradient(90deg, ${stops.join(",")})`;
      const lab = el("div", { cls: "sy-legend-range" }, this.root);
      el("span", { text: g.gradientLabels?.[0] ?? "" }, lab);
      el("span", { text: g.gradientLabels?.[1] ?? "" }, lab);
      return;
    }
    const max = s.legendMax as number;
    g.names.slice(0, max).forEach((name, i) => {
      const row = el("button", { cls: "sy-legend-row", attr: { "aria-pressed": String(active === i) } }, this.root);
      if (hidden.has(i)) row.classList.add("is-off");
      const dot = el("span", { cls: "sy-dot" }, row);
      dot.style.background = rgbToHex(g.colors[i]);
      dot.style.boxShadow = `0 0 8px ${rgbToHex(g.colors[i])}`;
      el("span", { cls: "sy-legend-name", text: name }, row);
      el("span", { cls: "sy-legend-count", text: fmtNum(g.sizes[i]) }, row);
      row.onclick = () => onClick(i);
      row.onmouseenter = () => onHover(i);
      row.onmouseleave = () => onHover(-1);
    });
    if (g.names.length > max) el("div", { cls: "sy-legend-more", text: `+ ${g.names.length - max} more` }, this.root);
  }
}

export class HoverCard {
  readonly root: HTMLElement;
  constructor(parent: HTMLElement) {
    this.root = el("div", { cls: "sy-card sy-glass", attr: { role: "tooltip" } }, parent);
  }
  show(n: NodeInfo, fields: string[], group: string, color: string, x: number, y: number, bounds: DOMRect): void {
    clear(this.root);
    const head = el("div", { cls: "sy-card-head" }, this.root);
    const dot = el("span", { cls: "sy-dot" }, head);
    dot.style.background = color;
    dot.style.boxShadow = `0 0 8px ${color}`;
    el("div", { cls: "sy-card-title", text: n.title }, head);
    const dl = el("div", { cls: "sy-card-grid" }, this.root);
    const row = (k: string, v: string) => {
      if (!v) return;
      el("span", { cls: "sy-card-k", text: k }, dl);
      el("span", { cls: "sy-card-v", text: v }, dl);
    };
    for (const f of fields) {
      switch (f) {
        case "folder":
          row("Folder", n.folder || "/");
          break;
        case "tags":
          row("Tags", n.tags.slice(0, 6).map((t) => "#" + t).join("  "));
          break;
        case "created":
          row("Created", fmtDate(n.ctime));
          break;
        case "modified":
          row("Modified", fmtDate(n.mtime));
          break;
        case "links":
          row("Links", String(n.links));
          break;
        case "backlinks":
          row("Backlinks", String(n.backlinks));
          break;
        case "group":
          row("Group", group);
          break;
        case "words":
          row("Words", n.words ? fmtNum(n.words) : "");
          break;
        case "path":
          row("Path", n.id);
          break;
      }
    }
    this.root.classList.add("is-on");
    const w = this.root.offsetWidth || 220, h = this.root.offsetHeight || 80;
    let px = x + 16, py = y + 16;
    if (px + w > bounds.width - 8) px = x - w - 16;
    if (py + h > bounds.height - 8) py = y - h - 16;
    this.root.style.transform = `translate(${Math.max(8, px)}px, ${Math.max(8, py)}px)`;
  }
  hide(): void {
    this.root.classList.remove("is-on");
  }
}

export interface TimelineHandlers {
  setPeriod(from: string, to: string): void;
  play(): void;
  reverse(): void;
  speed(x: number): void;
  scrub(t: number): void;
  record(): void;
}

/** Notes-per-month histogram with growth controls, playhead and period brush. */
export class Timeline {
  readonly root: HTMLElement;
  private bars: HTMLElement;
  private head: HTMLElement;
  private brush: HTMLElement;
  private label: HTMLElement;
  private playBtn: HTMLButtonElement;
  private revBtn: HTMLButtonElement;
  private speedBtn: HTMLButtonElement;
  private recBtn: HTMLButtonElement;
  private months: number[] = [];
  private start = 0;
  private dates: number[] = [];
  private speeds = [0.5, 1, 2, 4];
  private speedIdx = 1;

  constructor(parent: HTMLElement, h: TimelineHandlers, private setIcon: SetIcon) {
    this.root = el("div", { cls: "sy-timeline sy-glass" }, parent);
    const ctr = el("div", { cls: "sy-tl-ctrl" }, this.root);
    this.playBtn = el("button", { cls: "sy-icon-btn", attr: { "aria-label": "Play growth replay" } }, ctr);
    setIcon(this.playBtn, "play");
    this.playBtn.onclick = () => h.play();
    this.revBtn = el("button", { cls: "sy-icon-btn", attr: { "aria-label": "Reverse direction", "aria-pressed": "false" } }, ctr);
    setIcon(this.revBtn, "repeat");
    this.revBtn.onclick = () => h.reverse();
    this.speedBtn = el("button", { cls: "sy-icon-btn sy-speed", text: "1×", attr: { "aria-label": "Replay speed" } }, ctr);
    this.speedBtn.onclick = () => {
      this.speedIdx = (this.speedIdx + 1) % this.speeds.length;
      this.speedBtn.textContent = `${this.speeds[this.speedIdx]}×`;
      h.speed(this.speeds[this.speedIdx]);
    };
    this.recBtn = el("button", { cls: "sy-icon-btn", attr: { "aria-label": "Record the time-lapse as a video (WebM)", title: "Record video", "aria-pressed": "false" } }, ctr);
    setIcon(this.recBtn, "video");
    this.recBtn.onclick = () => h.record();
    const track = el("div", { cls: "sy-tl-track" }, this.root);
    this.bars = el("div", { cls: "sy-tl-bars" }, track);
    this.brush = el("div", { cls: "sy-tl-brush" }, track);
    this.head = el("div", { cls: "sy-tl-head" }, track);
    this.label = el("div", { cls: "sy-tl-label" }, this.root);
    let down = -1;
    const monthAt = (e: PointerEvent) => {
      const r = this.bars.getBoundingClientRect();
      return Math.max(0, Math.min(this.months.length - 1, Math.floor(((e.clientX - r.left) / r.width) * this.months.length)));
    };
    track.onpointerdown = (e) => {
      if (!this.months.length) return;
      down = monthAt(e);
      track.setPointerCapture(e.pointerId);
      this.showBrush(down, down);
    };
    track.onpointermove = (e) => {
      if (down >= 0) this.showBrush(down, monthAt(e));
    };
    track.onpointerup = (e) => {
      if (down < 0) return;
      const a = Math.min(down, monthAt(e)), b = Math.max(down, monthAt(e));
      down = -1;
      h.setPeriod(this.monthStr(a), this.monthStr(b));
    };
    track.ondblclick = () => h.setPeriod("", "");
  }

  private monthStr(i: number): string {
    const d = new Date(this.start);
    d.setMonth(d.getMonth() + i);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  }

  private showBrush(a: number, b: number): void {
    const lo = Math.min(a, b), hi = Math.max(a, b);
    const n = this.months.length;
    this.brush.style.left = `${(lo / n) * 100}%`;
    this.brush.style.width = `${((hi - lo + 1) / n) * 100}%`;
    this.brush.classList.add("is-on");
  }

  setData(nodes: NodeInfo[], colors: string[]): void {
    this.dates = nodes.map((n) => n.date).filter((d) => d > 0).sort((a, b) => a - b);
    clear(this.bars);
    this.months = [];
    if (!this.dates.length) return;
    const first = new Date(this.dates[0]);
    const last = new Date(this.dates[this.dates.length - 1]);
    this.start = new Date(first.getFullYear(), first.getMonth(), 1).getTime();
    const count = (last.getFullYear() - first.getFullYear()) * 12 + last.getMonth() - first.getMonth() + 1;
    this.months = new Array(Math.min(count, 600)).fill(0);
    for (const d of this.dates) {
      const x = new Date(d);
      const i = (x.getFullYear() - first.getFullYear()) * 12 + x.getMonth() - first.getMonth();
      if (i >= 0 && i < this.months.length) this.months[i]++;
    }
    const max = Math.max(1, ...this.months);
    this.months.forEach((c, i) => {
      const b = el("div", { cls: "sy-tl-bar", title: `${this.monthStr(i)} · ${c} notes` }, this.bars);
      b.style.height = `${Math.max(c ? 8 : 0, (c / max) * 100)}%`;
      if (colors.length) b.style.background = colors[Math.floor((i / Math.max(1, this.months.length - 1)) * (colors.length - 1))];
    });
  }

  setPeriod(from: string, to: string): void {
    if (!from && !to) {
      this.brush.classList.remove("is-on");
      this.label.textContent = this.dates.length ? `${fmtDate(this.dates[0])}\n→ ${fmtDate(this.dates[this.dates.length - 1])}` : "";
      return;
    }
    const idx = (s: string) => {
      const m = /^(\d{4})-(\d{1,2})/.exec(s);
      if (!m) return -1;
      const d = new Date(this.start);
      return (+m[1] - d.getFullYear()) * 12 + (+m[2] - 1) - d.getMonth();
    };
    const a = from ? idx(from) : 0, b = to ? idx(to) : this.months.length - 1;
    if (a >= 0 && b >= 0) this.showBrush(a, b);
    this.label.textContent = `${from || "…"} → ${to || "…"}\ndouble-click to clear`;
  }

  setRecording(on: boolean): void {
    this.recBtn.setAttribute("aria-pressed", String(on));
    this.root.classList.toggle("is-recording", on);
  }

  setPlayhead(t: number, visible: boolean, playing: boolean, reversed: boolean): void {
    this.head.style.left = `${t * 100}%`;
    this.head.classList.toggle("is-on", visible);
    clear(this.playBtn);
    this.setIcon(this.playBtn, playing ? "pause" : "play");
    this.revBtn.setAttribute("aria-pressed", String(reversed));
  }
}

export interface LabelItem {
  key: string;
  text: string;
  sub?: string;
  x: number;
  y: number;
  prio: number;
  kind: "cluster" | "hub";
  color?: string;
  /** text starts at x (label right of its point) instead of being centred */
  left?: boolean;
}

export interface PlacedLabel {
  text: string;
  x: number;
  y: number;
  left: boolean;
  kind: string;
}

/** DOM label layer with greedy collision avoidance. */
export class Labels {
  readonly root: HTMLElement;
  private pool = new Map<string, HTMLElement>();
  private size = 10;
  constructor(parent: HTMLElement) {
    this.root = el("div", { cls: "sy-labels", attr: { "aria-hidden": "true" } }, parent);
  }
  style(s: Settings): void {
    const fam = s.labelFont === "mono" ? "var(--font-monospace, ui-monospace, SFMono-Regular, Menlo, monospace)" : s.labelFont === "serif" ? "Georgia, 'Iowan Old Style', serif" : s.labelFont === "custom" ? `"${String(s.labelFontCustom).replace(/["\\]/g, "")}", sans-serif` : "var(--font-interface, system-ui, sans-serif)";
    this.root.style.setProperty("--sy-label-font", fam);
    this.size = +s.labelSize || 10;
    this.root.style.setProperty("--sy-label-size", `${s.labelSize}px`);
    this.root.style.setProperty("--sy-label-color", s.labelColor);
    this.root.classList.toggle("has-outline", !!s.labelOutline);
  }
  update(items: LabelItem[], collide: boolean): PlacedLabel[] {
    items.sort((a, b) => b.prio - a.prio);
    const placed: [number, number, number, number][] = [];
    const shown: PlacedLabel[] = [];
    const used = new Set<string>();
    for (const it of items) {
      let e = this.pool.get(it.key);
      if (!e) {
        e = el("div", { cls: `sy-label sy-label-${it.kind}` }, this.root);
        this.pool.set(it.key, e);
      }
      if (e.dataset.t !== it.text + (it.sub ?? "")) {
        clear(e);
        el("span", { cls: "sy-label-t", text: it.text }, e);
        if (it.sub) el("span", { cls: "sy-label-s", text: it.sub }, e);
        e.dataset.t = it.text + (it.sub ?? "");
      }
      // box estimate: ~0.6 em per character (monospace; wider fonts than that are rare), cluster labels have a count line
      const w = (it.text.length + (it.sub?.length ?? 0) + 1) * this.size * (it.kind === "cluster" ? 0.66 : 0.6) + 6;
      const h = this.size * (it.sub ? 2.4 : 1.4);
      const x0 = it.left ? it.x : it.x - w / 2;
      const box: [number, number, number, number] = [x0, it.y - h / 2, x0 + w, it.y + h / 2];
      if (collide && placed.some((p) => !(box[2] < p[0] || box[0] > p[2] || box[3] < p[1] || box[1] > p[3]))) {
        e.style.opacity = "0";
        used.add(it.key);
        continue;
      }
      placed.push(box);
      e.style.opacity = "";
      e.style.transform = `translate(${it.x.toFixed(1)}px, ${it.y.toFixed(1)}px) translate(${it.left ? "0" : "-50%"}, -50%)`;
      e.classList.toggle("is-left", !!it.left);
      shown.push({ text: it.text, x: it.x, y: it.y, left: !!it.left, kind: it.kind });
      if (it.color) e.style.setProperty("--sy-dot", it.color);
      used.add(it.key);
    }
    for (const [k, e] of this.pool) {
      if (!used.has(k)) {
        e.remove();
        this.pool.delete(k);
      }
    }
    return shown;
  }
  clearAll(): void {
    clear(this.root);
    this.pool.clear();
  }
}

export interface Satellite {
  label: string;
  icon: string;
  targets: number[];
  pos: [number, number, number];
  stemEnd: [number, number, number];
}

export class Satellites {
  readonly root: HTMLElement;
  private els: HTMLElement[] = [];
  constructor(parent: HTMLElement, private setIcon: SetIcon) {
    this.root = el("div", { cls: "sy-sats" }, parent);
  }
  build(list: Satellite[], onClick: (s: Satellite) => void, onHover: (s: Satellite | null) => void): void {
    clear(this.root);
    this.els = list.map((s) => {
      const b = el("button", { cls: "sy-sat", attr: { "aria-label": s.label, title: s.label } }, this.root);
      const ic = el("span", { cls: "sy-sat-icon" }, b);
      this.setIcon(ic, s.icon);
      el("span", { cls: "sy-sat-label", text: s.label }, b);
      b.onclick = () => onClick(s);
      b.onmouseenter = () => onHover(s);
      b.onmouseleave = () => onHover(null);
      return b;
    });
  }
  place(i: number, x: number, y: number, alpha: number): void {
    const e = this.els[i];
    if (!e) return;
    e.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
    e.style.opacity = String(alpha);
    e.style.pointerEvents = alpha > 0.5 ? "auto" : "none";
  }
  get count(): number {
    return this.els.length;
  }
}

export class Loading {
  readonly root: HTMLElement;
  private stage: HTMLElement;
  private steps: HTMLElement;
  private order = ["reading vault", "clustering", "laying out", "uploading"];
  constructor(parent: HTMLElement) {
    this.root = el("div", { cls: "sy-loading" }, parent);
    const ring = svgEl("svg", { viewBox: "0 0 48 48", class: "sy-ring", "aria-hidden": "true" }, this.root);
    svgEl("circle", { cx: "24", cy: "24", r: "20", class: "sy-ring-bg" }, ring);
    svgEl("circle", { cx: "24", cy: "24", r: "20", class: "sy-ring-fg" }, ring);
    this.stage = el("div", { cls: "sy-loading-stage", attr: { role: "status", "aria-live": "polite" } }, this.root);
    this.steps = el("div", { cls: "sy-loading-steps" }, this.root);
  }
  show(stage: string): void {
    this.root.classList.add("is-on");
    this.stage.textContent = stage;
    clear(this.steps);
    const cur = this.order.indexOf(stage);
    this.order.forEach((s, i) => {
      const e = el("span", { cls: "sy-step", text: s }, this.steps);
      if (i < cur) e.classList.add("is-done");
      if (i === cur) e.classList.add("is-cur");
      if (i < this.order.length - 1) el("span", { cls: "sy-step-arrow", text: "→" }, this.steps);
    });
  }
  hide(): void {
    this.root.classList.remove("is-on");
  }
}

export function messageState(parent: HTMLElement, title: string, body: string): HTMLElement {
  const m = el("div", { cls: "sy-message" }, parent);
  el("div", { cls: "sy-eyebrow", text: "Synapse" }, m);
  el("div", { cls: "sy-message-title", text: title }, m);
  el("div", { cls: "sy-message-body", text: body }, m);
  return m;
}
