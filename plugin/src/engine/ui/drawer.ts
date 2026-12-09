// In-view settings drawer, generated from the schema. Live preview on every change.
import { SCHEMA, SECTIONS, SettingDef, Settings, SliderDef, ColorRule, ACTIONS, SectionId, ColorMapDef, OrderDef } from "../settings/schema";
import type { Preset } from "../settings/presets";
import { el, clear } from "./dom";

export interface DrawerHost {
  settings(): Settings;
  set(key: string, value: unknown): void;
  resetSection(id: SectionId): void;
  presets(): Preset[];
  defaultPreset(): string;
  applyPreset(id: string): void;
  savePreset(name: string, overwriteId?: string): void;
  deletePreset(id: string): void;
  setDefaultPreset(id: string): void;
  exportPreset(id: string): string;
  importPreset(json: string): string | null;
  exportSettings(): string;
  importSettings(json: string): string | null;
  recompute(): void;
  clearCache(): void;
  setIcon(e: HTMLElement, name: string): void;
  /** Folder keys / tags of the current graph, most frequent first. */
  keys(source: "folders" | "tags"): string[];
  /** The colour a key currently gets (override or palette). */
  autoColors(source: "folders" | "tags"): Record<string, string>;
}

export function fmtValue(d: SliderDef, v: number): string {
  switch (d.fmt) {
    case "int":
      return Math.round(v).toLocaleString("en-US");
    case "pct":
      return `${Math.round(v * 100)} %`;
    case "x":
      return `${v.toFixed(2)}×`;
    case "s":
      return `${v.toFixed(1)} s`;
    case "px":
      return `${v.toFixed(1)} px`;
    case "ms":
      return `${Math.round(v)} ms`;
    case "deg":
      return `${v.toFixed(v < 10 ? 1 : 0)}°`;
    case "d":
      return `${Math.round(v)} d`;
    default:
      return d.step >= 1 ? String(Math.round(v)) : v.toFixed(d.step < 0.01 ? 3 : 2);
  }
}

export class Drawer {
  readonly root: HTMLElement;
  private body: HTMLElement;
  private filter: HTMLInputElement;
  private rows: { def: SettingDef; row: HTMLElement; sync: () => void }[] = [];
  private sections = new Map<SectionId, { box: HTMLDetailsElement; rows: HTMLElement[] }>();
  private presetSel!: HTMLSelectElement;
  private msg!: HTMLElement;
  open = false;

  constructor(parent: HTMLElement, private h: DrawerHost) {
    this.root = el("div", { cls: "sy-drawer sy-glass", attr: { "aria-label": "Synapse settings" } }, parent);
    const head = el("div", { cls: "sy-drawer-head" }, this.root);
    el("div", { cls: "sy-eyebrow", text: "Synapse" }, head);
    el("div", { cls: "sy-drawer-title", text: "Settings" }, head);
    const close = el("button", { cls: "sy-icon-btn sy-drawer-close", attr: { "aria-label": "Close settings" } }, head);
    h.setIcon(close, "x");
    close.onclick = () => this.toggle(false);
    el("div", { cls: "sy-rule" }, this.root);
    this.filter = el("input", { cls: "sy-input sy-filter", attr: { type: "search", placeholder: "Filter settings…", "aria-label": "Filter settings" } }, this.root);
    this.filter.oninput = () => this.applyFilter();
    this.body = el("div", { cls: "sy-drawer-body" }, this.root);
    this.build();
  }

  toggle(open = !this.open): void {
    this.open = open;
    this.root.classList.toggle("is-open", open);
    if (open) this.sync();
  }

  private build(): void {
    clear(this.body);
    this.rows = [];
    this.sections.clear();
    this.buildPresets();
    for (const sec of SECTIONS) {
      const box = el("details", { cls: "sy-section" }, this.body) as HTMLDetailsElement;
      if (sec.id === "shape") box.open = true;
      const sum = el("summary", { cls: "sy-section-head" }, box);
      el("span", { cls: "sy-section-label", text: sec.label }, sum);
      const reset = el("button", { cls: "sy-link-btn", text: "Reset", attr: { "aria-label": `Reset ${sec.label}` } }, sum);
      reset.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.h.resetSection(sec.id);
        this.sync();
      };
      el("div", { cls: "sy-section-help", text: sec.help }, box);
      const rows: HTMLElement[] = [];
      let group = "";
      for (const d of SCHEMA.filter((x) => x.section === sec.id)) {
        if (d.group && d.group !== group) {
          group = d.group;
          rows.push(el("div", { cls: "sy-group", text: group }, box));
        }
        const r = this.control(d, box);
        rows.push(r.row);
        this.rows.push({ def: d, ...r });
      }
      if (sec.id === "shape") {
        const b = el("button", { cls: "sy-btn", text: "Recalculate layout" }, box);
        b.onclick = () => this.h.recompute();
        rows.push(b);
      }
      if (sec.id === "data") {
        const wrap = el("div", { cls: "sy-btn-row" }, box);
        const b1 = el("button", { cls: "sy-btn", text: "Clear layout cache" }, wrap);
        b1.onclick = () => this.h.clearCache();
        const b2 = el("button", { cls: "sy-btn", text: "Export settings" }, wrap);
        b2.onclick = () => this.showJson("Settings JSON (copied to clipboard)", this.h.exportSettings());
        const b3 = el("button", { cls: "sy-btn", text: "Import settings" }, wrap);
        b3.onclick = () => this.askJson("Paste settings JSON", (j) => this.h.importSettings(j));
        rows.push(wrap);
        el("p", { cls: "sy-note", text: "Synapse makes no network requests. The only exception is the Ollama endpoint, and only while the similarity method is set to Ollama." }, box);
      }
      this.sections.set(sec.id, { box, rows });
    }
    this.sync();
  }

  private buildPresets(): void {
    const box = el("div", { cls: "sy-presets" }, this.body);
    el("div", { cls: "sy-group", text: "Presets" }, box);
    const line = el("div", { cls: "sy-preset-line" }, box);
    this.presetSel = el("select", { cls: "sy-select", attr: { "aria-label": "Preset" } }, line);
    const apply = el("button", { cls: "sy-btn sy-btn-primary", text: "Apply" }, line);
    apply.onclick = () => this.h.applyPreset(this.presetSel.value);
    const acts = el("div", { cls: "sy-btn-row" }, box);
    const mk = (t: string, fn: () => void) => {
      const b = el("button", { cls: "sy-btn sy-btn-small", text: t }, acts);
      b.onclick = fn;
      return b;
    };
    mk("Save current as…", () => this.askName("Preset name", (n) => this.h.savePreset(n)));
    mk("Overwrite", () => {
      const p = this.h.presets().find((x) => x.id === this.presetSel.value);
      if (!p || p.builtin) return this.say("Built-in presets can't be overwritten. Use “Save current as…”.");
      this.h.savePreset(p.name, p.id);
      this.say(`Saved “${p.name}”.`);
    });
    mk("Duplicate", () => {
      const p = this.h.presets().find((x) => x.id === this.presetSel.value);
      if (p) {
        this.h.applyPreset(p.id);
        this.h.savePreset(p.name + " copy");
      }
    });
    mk("Delete", () => {
      const p = this.h.presets().find((x) => x.id === this.presetSel.value);
      if (!p || p.builtin) return this.say("Built-in presets can't be deleted.");
      this.h.deletePreset(p.id);
    });
    mk("Set as default", () => {
      this.h.setDefaultPreset(this.presetSel.value);
      this.say("This preset now loads when the view opens.");
      this.refreshPresets();
    });
    mk("Export", () => this.showJson("Preset JSON (copied to clipboard)", this.h.exportPreset(this.presetSel.value)));
    mk("Import", () => this.askJson("Paste preset JSON", (j) => this.h.importPreset(j)));
    this.msg = el("div", { cls: "sy-msg" }, box);
    this.refreshPresets();
  }

  refreshPresets(): void {
    clear(this.presetSel);
    const def = this.h.defaultPreset();
    for (const p of this.h.presets()) {
      const o = el("option", { text: (p.builtin ? "" : "★ ") + p.name + (p.id === def ? "  (default)" : ""), attr: { value: p.id } }, this.presetSel);
      if (p.id === def) o.selected = true;
    }
  }

  private say(t: string): void {
    this.msg.textContent = t;
  }

  private askName(label: string, fn: (v: string) => void): void {
    this.inline(label, false, "", (v) => {
      if (v.trim()) fn(v.trim());
      return null;
    });
  }
  private askJson(label: string, fn: (v: string) => string | null): void {
    this.inline(label, true, "", fn);
  }
  private showJson(label: string, json: string): void {
    navigator.clipboard?.writeText(json).catch(() => {});
    this.inline(label, true, json, () => null, true);
  }
  private inline(label: string, multi: boolean, value: string, fn: (v: string) => string | null, readonly = false): void {
    const wrap = el("div", { cls: "sy-inline" });
    this.msg.replaceWith(wrap);
    el("div", { cls: "sy-group", text: label }, wrap);
    const input = multi ? el("textarea", { cls: "sy-input sy-textarea" }, wrap) : el("input", { cls: "sy-input" }, wrap);
    input.value = value;
    if (readonly) input.setAttribute("readonly", "true");
    const row = el("div", { cls: "sy-btn-row" }, wrap);
    const done = () => {
      wrap.replaceWith(this.msg);
    };
    if (!readonly) {
      const ok = el("button", { cls: "sy-btn sy-btn-primary", text: "OK" }, row);
      ok.onclick = () => {
        const err = fn(input.value);
        done();
        this.say(err ?? "Done.");
        this.refreshPresets();
      };
    }
    const cancel = el("button", { cls: "sy-btn", text: readonly ? "Close" : "Cancel" }, row);
    cancel.onclick = done;
    input.focus();
  }

  private control(d: SettingDef, parent: HTMLElement): { row: HTMLElement; sync: () => void } {
    const row = el("div", { cls: `sy-row sy-row-${d.type}` }, parent);
    const head = el("div", { cls: "sy-row-head" }, row);
    const label = el("label", { cls: "sy-label", text: d.label }, head);
    const help = el("div", { cls: "sy-help", text: d.help }, row);
    const id = `sy-${d.key}-${Math.random().toString(36).slice(2, 7)}`;
    const s = () => this.h.settings();
    switch (d.type) {
      case "slider": {
        const val = el("span", { cls: "sy-value" }, head);
        const input = el("input", { cls: "sy-slider", attr: { type: "range", min: String(d.min), max: String(d.max), step: String(d.step), id } }, row);
        row.insertBefore(input, help);
        label.htmlFor = id;
        const paint = () => {
          const v = parseFloat(input.value);
          input.style.setProperty("--fill", `${((v - d.min) / (d.max - d.min)) * 100}%`);
          val.textContent = fmtValue(d, v);
        };
        input.oninput = () => {
          paint();
          this.h.set(d.key, parseFloat(input.value));
        };
        return { row, sync: () => ((input.value = String(s()[d.key])), paint()) };
      }
      case "toggle": {
        const sw = el("button", { cls: "sy-switch", attr: { role: "switch", id, "aria-checked": "false" } }, head);
        label.htmlFor = id;
        sw.onclick = () => {
          const v = !s()[d.key];
          this.h.set(d.key, v);
          sw.setAttribute("aria-checked", String(v));
          this.syncVisibility();
        };
        return { row, sync: () => sw.setAttribute("aria-checked", String(!!s()[d.key])) };
      }
      case "select": {
        const short = d.options.length <= 3 && d.options.every((o) => o[1].length <= 12);
        if (short) {
          const seg = el("div", { cls: "sy-seg", attr: { role: "radiogroup", "aria-label": d.label } }, row);
          row.insertBefore(seg, help);
          const btns = d.options.map(([v, l]) => {
            const b = el("button", { cls: "sy-seg-btn", text: l, attr: { role: "radio" } }, seg);
            b.onclick = () => {
              this.h.set(d.key, v);
              btns.forEach((x, i) => x.setAttribute("aria-checked", String(d.options[i][0] === v)));
              this.syncVisibility();
            };
            return b;
          });
          return { row, sync: () => btns.forEach((x, i) => x.setAttribute("aria-checked", String(d.options[i][0] === s()[d.key]))) };
        }
        const sel = el("select", { cls: "sy-select", attr: { id } }, row);
        row.insertBefore(sel, help);
        label.htmlFor = id;
        for (const [v, l] of d.options) el("option", { text: l, attr: { value: v } }, sel);
        sel.onchange = () => {
          this.h.set(d.key, sel.value);
          this.syncVisibility();
        };
        return { row, sync: () => (sel.value = s()[d.key]) };
      }
      case "color": {
        const wrap = el("div", { cls: "sy-color" }, head);
        const sw = el("input", { cls: "sy-swatch", attr: { type: "color", id, "aria-label": d.label } }, wrap);
        const hex = el("input", { cls: "sy-input sy-hex", attr: { "aria-label": d.label + " hex" } }, wrap);
        sw.oninput = () => {
          hex.value = sw.value;
          this.h.set(d.key, sw.value);
        };
        hex.onchange = () => {
          if (/^#[0-9a-f]{6}$/i.test(hex.value)) {
            sw.value = hex.value;
            this.h.set(d.key, hex.value.toLowerCase());
          }
        };
        return { row, sync: () => ((sw.value = s()[d.key]), (hex.value = s()[d.key])) };
      }
      case "text": {
        const input = el("input", { cls: "sy-input", attr: { id, placeholder: d.placeholder ?? "" } }, row);
        row.insertBefore(input, help);
        label.htmlFor = id;
        input.onchange = () => this.h.set(d.key, input.value);
        return { row, sync: () => (input.value = s()[d.key] ?? "") };
      }
      case "list": {
        const ta = el("textarea", { cls: "sy-input sy-textarea", attr: { id, rows: "3", placeholder: d.placeholder ?? "" } }, row);
        row.insertBefore(ta, help);
        label.htmlFor = id;
        ta.onchange = () => this.h.set(d.key, ta.value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean));
        return { row, sync: () => (ta.value = (s()[d.key] as string[]).join("\n")) };
      }
      case "checklist": {
        const box = el("div", { cls: "sy-chips" }, row);
        row.insertBefore(box, help);
        const chips = d.options.map(([v, l]) => {
          const c = el("button", { cls: "sy-chip", text: l, attr: { "aria-pressed": "false" } }, box);
          c.onclick = () => {
            const cur = new Set<string>(s()[d.key]);
            if (cur.has(v)) cur.delete(v);
            else cur.add(v);
            this.h.set(d.key, d.options.map((o) => o[0]).filter((x) => cur.has(x)));
            c.setAttribute("aria-pressed", String(cur.has(v)));
          };
          return c;
        });
        return { row, sync: () => chips.forEach((c, i) => c.setAttribute("aria-pressed", String((s()[d.key] as string[]).includes(d.options[i][0])))) };
      }
      case "rules":
        return { row, sync: this.rulesEditor(d.key, row, help) };
      case "palette":
        return { row, sync: this.paletteEditor(d.key, row, help) };
      case "shortcuts":
        return { row, sync: this.shortcutEditor(d.key, row, help) };
      case "colormap":
        return { row, sync: this.colorMapEditor(d, row, help) };
      case "order":
        return { row, sync: this.orderEditor(d, row, help) };
    }
  }

  private rulesEditor(key: string, row: HTMLElement, help: HTMLElement): () => void {
    const list = el("div", { cls: "sy-rules" }, row);
    row.insertBefore(list, help);
    const add = el("button", { cls: "sy-btn sy-btn-small", text: "Add rule" }, row);
    const get = () => structuredClone(this.h.settings()[key]) as ColorRule[];
    const commit = (r: ColorRule[]) => {
      this.h.set(key, r);
      render();
    };
    let dragFrom = -1;
    const render = () => {
      clear(list);
      const rules = get();
      rules.forEach((r, i) => {
        const line = el("div", { cls: "sy-rule-line", attr: { draggable: "true" } }, list);
        const grip = el("span", { cls: "sy-grip", attr: { "aria-hidden": "true" } }, line);
        this.h.setIcon(grip, "grip-vertical");
        line.ondragstart = () => (dragFrom = i);
        line.ondragover = (e) => e.preventDefault();
        line.ondrop = (e) => {
          e.preventDefault();
          if (dragFrom < 0 || dragFrom === i) return;
          const rr = get();
          const [m] = rr.splice(dragFrom, 1);
          rr.splice(i, 0, m);
          dragFrom = -1;
          commit(rr);
        };
        const type = el("select", { cls: "sy-select sy-rule-type", attr: { "aria-label": "Rule type" } }, line);
        for (const t of ["folder", "tag", "property", "regex", "glob"]) el("option", { text: t, attr: { value: t } }, type);
        type.value = r.type;
        type.onchange = () => {
          const rr = get();
          rr[i].type = type.value as ColorRule["type"];
          commit(rr);
        };
        const pat = el("input", { cls: "sy-input sy-rule-pat", attr: { placeholder: r.type === "property" ? "key=value" : "pattern", "aria-label": "Pattern" } }, line);
        pat.value = r.pattern;
        pat.onchange = () => {
          const rr = get();
          rr[i].pattern = pat.value;
          commit(rr);
        };
        const col = el("input", { cls: "sy-swatch", attr: { type: "color", "aria-label": "Rule colour" } }, line);
        col.value = r.color;
        col.onchange = () => {
          const rr = get();
          rr[i].color = col.value;
          commit(rr);
        };
        const on = el("button", { cls: "sy-switch sy-switch-small", attr: { role: "switch", "aria-checked": String(r.enabled), "aria-label": "Enabled" } }, line);
        on.onclick = () => {
          const rr = get();
          rr[i].enabled = !rr[i].enabled;
          commit(rr);
        };
        const del = el("button", { cls: "sy-icon-btn", attr: { "aria-label": "Delete rule" } }, line);
        this.h.setIcon(del, "trash-2");
        del.onclick = () => {
          const rr = get();
          rr.splice(i, 1);
          commit(rr);
        };
      });
      if (!rules.length) el("div", { cls: "sy-empty", text: "No rules yet." }, list);
    };
    add.onclick = () => commit([...get(), { type: "folder", pattern: "", color: "#8fb3ff", enabled: true }]);
    return render;
  }

  private paletteEditor(key: string, row: HTMLElement, help: HTMLElement): () => void {
    const preview = el("div", { cls: "sy-pal-preview" }, row);
    const list = el("div", { cls: "sy-pal" }, row);
    row.insertBefore(preview, help);
    row.insertBefore(list, help);
    let dragFrom = -1;
    const get = () => [...(this.h.settings()[key] as string[])];
    const commit = (v: string[]) => {
      this.h.set(key, v);
      render();
    };
    const render = () => {
      clear(list);
      const v = get();
      preview.style.background = `linear-gradient(90deg, ${v.join(", ")})`;
      v.forEach((c, i) => {
        const cell = el("div", { cls: "sy-pal-cell", attr: { draggable: "true" } }, list);
        cell.ondragstart = () => (dragFrom = i);
        cell.ondragover = (e) => e.preventDefault();
        cell.ondrop = (e) => {
          e.preventDefault();
          if (dragFrom < 0) return;
          const vv = get();
          const [m] = vv.splice(dragFrom, 1);
          vv.splice(i, 0, m);
          dragFrom = -1;
          commit(vv);
        };
        const sw = el("input", { cls: "sy-swatch", attr: { type: "color", "aria-label": `Stop ${i + 1}` } }, cell);
        sw.value = c;
        sw.oninput = () => {
          const vv = get();
          vv[i] = sw.value;
          this.h.set(key, vv);
          preview.style.background = `linear-gradient(90deg, ${vv.join(", ")})`;
        };
        const x = el("button", { cls: "sy-icon-btn sy-icon-tiny", attr: { "aria-label": "Remove stop" } }, cell);
        this.h.setIcon(x, "x");
        x.onclick = () => {
          const vv = get();
          if (vv.length > 1) vv.splice(i, 1);
          commit(vv);
        };
      });
      const add = el("button", { cls: "sy-btn sy-btn-small", text: "+" , attr: { "aria-label": "Add stop" } }, list);
      add.onclick = () => commit([...get(), "#ffffff"]);
    };
    return render;
  }

  private colorMapEditor(d: ColorMapDef, row: HTMLElement, help: HTMLElement): () => void {
    const box = el("div", { cls: "sy-cmap" }, row);
    row.insertBefore(box, help);
    const render = () => {
      clear(box);
      const map = (this.h.settings()[d.key] ?? {}) as Record<string, string>;
      const auto = this.h.autoColors(d.source);
      const keys = this.h.keys(d.source);
      for (const k of Object.keys(map)) if (!keys.includes(k)) keys.push(k);
      if (!keys.length) el("div", { cls: "sy-help", text: "Open the graph to list your " + d.source + "." }, box);
      for (const k of keys.slice(0, 80)) {
        const line = el("div", { cls: "sy-cmap-row" + (map[k] ? " is-set" : "") }, box);
        const sw = el("input", { cls: "sy-swatch", attr: { type: "color", "aria-label": `Colour of ${k}` } }, line);
        sw.value = map[k] ?? auto[k] ?? "#888888";
        el("span", { cls: "sy-cmap-key", text: d.source === "tags" ? "#" + k : k }, line);
        sw.onchange = () => {
          this.h.set(d.key, { ...(this.h.settings()[d.key] as Record<string, string>), [k]: sw.value });
          render();
        };
        if (map[k]) {
          const x = el("button", { cls: "sy-icon-btn sy-icon-tiny", attr: { "aria-label": `Reset colour of ${k}` } }, line);
          this.h.setIcon(x, "rotate-ccw");
          x.onclick = () => {
            const m = { ...(this.h.settings()[d.key] as Record<string, string>) };
            delete m[k];
            this.h.set(d.key, m);
            render();
          };
        }
      }
      const acts = el("div", { cls: "sy-btn-row" }, box);
      const gen = el("button", { cls: "sy-btn sy-btn-small", text: "Fix current palette colours" }, acts);
      gen.onclick = () => {
        this.h.set(d.key, { ...this.h.autoColors(d.source), ...(this.h.settings()[d.key] as Record<string, string>) });
        render();
      };
      const clr = el("button", { cls: "sy-btn sy-btn-small", text: "Back to palette" }, acts);
      clr.onclick = () => {
        this.h.set(d.key, {});
        render();
      };
    };
    return render;
  }

  private orderEditor(d: OrderDef, row: HTMLElement, help: HTMLElement): () => void {
    const box = el("div", { cls: "sy-order" }, row);
    row.insertBefore(box, help);
    const label = (id: string) => d.options.find((o) => o[0] === id)?.[1] ?? id;
    const render = () => {
      clear(box);
      const list = (this.h.settings()[d.key] as { id: string; on: boolean }[]).map((x) => ({ ...x }));
      const commit = () => {
        this.h.set(d.key, list);
        render();
      };
      list.forEach((it, i) => {
        const line = el("div", { cls: "sy-order-row" }, box);
        const sw = el("button", { cls: "sy-switch", attr: { role: "switch", "aria-checked": String(it.on), "aria-label": label(it.id) } }, line);
        sw.onclick = () => {
          it.on = !it.on;
          commit();
        };
        el("span", { cls: "sy-order-label", text: label(it.id) }, line);
        const up = el("button", { cls: "sy-icon-btn sy-icon-tiny", attr: { "aria-label": `Move ${label(it.id)} up` } }, line);
        this.h.setIcon(up, "chevron-up");
        up.disabled = i === 0;
        up.onclick = () => {
          [list[i - 1], list[i]] = [list[i], list[i - 1]];
          commit();
        };
        const dn = el("button", { cls: "sy-icon-btn sy-icon-tiny", attr: { "aria-label": `Move ${label(it.id)} down` } }, line);
        this.h.setIcon(dn, "chevron-down");
        dn.disabled = i === list.length - 1;
        dn.onclick = () => {
          [list[i + 1], list[i]] = [list[i], list[i + 1]];
          commit();
        };
      });
    };
    return render;
  }

  private shortcutEditor(key: string, row: HTMLElement, help: HTMLElement): () => void {
    const grid = el("div", { cls: "sy-keys" }, row);
    row.insertBefore(grid, help);
    const inputs: Record<string, HTMLInputElement> = {};
    for (const [action, label] of ACTIONS) {
      el("span", { cls: "sy-key-label", text: label }, grid);
      const k = el("input", { cls: "sy-input sy-key", attr: { readonly: "true", "aria-label": label } }, grid);
      k.onkeydown = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const v = e.key === "Backspace" || e.key === "Delete" ? "" : e.key;
        const map = { ...(this.h.settings()[key] as Record<string, string>), [action]: v };
        this.h.set(key, map);
        k.value = keyName(v);
      };
      inputs[action] = k;
    }
    return () => {
      const map = this.h.settings()[key] as Record<string, string>;
      for (const a in inputs) inputs[a].value = keyName(map[a] ?? "");
    };
  }

  sync(): void {
    for (const r of this.rows) r.sync();
    this.syncVisibility();
    this.refreshPresets();
  }

  private syncVisibility(): void {
    const s = this.h.settings();
    for (const r of this.rows) r.row.classList.toggle("is-hidden", !!r.def.showIf && !r.def.showIf(s));
    this.applyFilter();
  }

  private applyFilter(): void {
    const q = this.filter.value.trim().toLowerCase();
    for (const r of this.rows) {
      const hit = !q || (r.def.label + " " + r.def.help + " " + (r.def.group ?? "")).toLowerCase().includes(q);
      r.row.classList.toggle("is-filtered", !hit);
    }
    for (const [, sec] of this.sections) {
      const any = sec.rows.some((x) => x.classList.contains("sy-row") && !x.classList.contains("is-filtered"));
      sec.box.classList.toggle("is-filtered", !!q && !any);
      if (q && any) sec.box.open = true;
      sec.box.classList.toggle("is-searching", !!q);
    }
  }
}

export function keyName(k: string): string {
  if (!k) return "—";
  if (k === " ") return "Space";
  return k.length === 1 ? k.toUpperCase() : k;
}
