// Optional Obsidian-wide styling: folder pills, tag pills, accent, headings, callouts and task
// states. The static rules live in styles.css under body.sy-theme-*; this file toggles those
// classes and generates the few rules that depend on settings or on the vault (folder colours,
// accent, extra callout types). Only presentation changes - notes are never touched.
import type { Settings } from "../engine/settings/schema";
import { accentOf } from "../engine/settings/schema";
import { folderColorKeys, keyColors } from "../engine/style";
import { hexToRgb } from "../engine/theme/color";

const CLASSES = ["sy-theme", "sy-theme-accent", "sy-theme-folders", "sy-theme-tags", "sy-theme-headings", "sy-theme-checkboxes", "sy-theme-callouts"];
const NEUTRAL = "#8b93a7";

/** CSS string literal: escapes quotes, backslashes and line breaks. */
function cssStr(v: string): string {
  return '"' + v.replace(/[\\"]/g, "\\$&").replace(/[\n\r\f]/g, " ") + '"';
}

function hsl(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l * 100];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  return [h, s * 100, l * 100];
}

function rgbList(hex: string): string {
  return hexToRgb(hex).map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255)).join(", ");
}

export class ThemeStyler {
  private styleEl: HTMLStyleElement | null = null;

  constructor(private doc: Document) {}

  /** Apply (or remove) the theme for the given settings and the vault's note folders. */
  apply(s: Settings, folders: string[]): void {
    const body = this.doc.body;
    const on = !!s.themeOn;
    const flags: Record<string, boolean> = {
      "sy-theme": on,
      "sy-theme-accent": on && s.themeAccent,
      "sy-theme-folders": on && s.themeFolders,
      "sy-theme-tags": on && s.themeTags,
      "sy-theme-headings": on && s.themeHeadings,
      "sy-theme-checkboxes": on && s.themeCheckboxes,
      "sy-theme-callouts": on && s.themeCallouts,
    };
    for (const c of CLASSES) body.classList.toggle(c, !!flags[c]);
    if (!on) {
      this.styleEl?.remove();
      this.styleEl = null;
      return;
    }
    if (!this.styleEl) {
      this.styleEl = this.doc.createElement("style");
      this.styleEl.id = "synapse-theme";
      this.doc.head.appendChild(this.styleEl);
    }
    this.styleEl.textContent = this.css(s, folders);
  }

  remove(): void {
    for (const c of CLASSES) this.doc.body.classList.remove(c);
    this.styleEl?.remove();
    this.styleEl = null;
  }

  private css(s: Settings, folders: string[]): string {
    const out: string[] = [];
    const accent = accentOf(s);
    const [h, sat, l] = hsl(accent);
    out.push(`body.sy-theme { --sy-accent: ${accent}; --sy-accent-rgb: ${rgbList(accent)}; }`);
    out.push(`body.sy-theme-accent { --accent-h: ${h.toFixed(1)}; --accent-s: ${sat.toFixed(1)}%; --accent-l: ${l.toFixed(1)}%; }`);

    // folder pills: the colour folders of the graph, plus every top-level folder (neutral)
    const keys = folderColorKeys(folders);
    const colors = keyColors(keys, s, (s.folderColors ?? {}) as Record<string, string>);
    const tops = new Set(folders.map((f) => f.split("/")[0]).filter(Boolean));
    const pill: [string, string][] = keys.map((k) => [k, colors[k]]);
    for (const t of tops) if (!colors[t]) pill.push([t, ((s.folderColors ?? {}) as Record<string, string>)[t] ?? NEUTRAL]);
    for (const [path, c] of pill) {
      if (!/^#[0-9a-fA-F]{6}$/.test(c)) continue;
      out.push(`body.sy-theme-folders .nav-folder-title[data-path=${cssStr(path)}] { --sy-f: ${c}; }`);
    }
    if (pill.length) {
      const sel = pill.map(([p]) => `body.sy-theme-folders .nav-folder-title[data-path=${cssStr(p)}]`).join(",\n");
      out.push(`${sel} { background: color-mix(in srgb, var(--sy-f) 20%, transparent); color: color-mix(in srgb, var(--sy-f) 45%, white); border: 1px solid color-mix(in srgb, var(--sy-f) 55%, transparent); border-radius: 8px; font-weight: 600; margin-block: 3px; }`);
    }

    // tag colours (only tags with a fixed colour; the rest use the accent)
    for (const [tag, c] of Object.entries((s.tagColors ?? {}) as Record<string, string>)) {
      if (!/^#[0-9a-fA-F]{6}$/.test(c)) continue;
      out.push(`body.sy-theme-tags a.tag[href=${cssStr("#" + tag)}], body.sy-theme-tags .multi-select-pill[data-value=${cssStr(tag)}] { --sy-t: ${c}; }`);
    }

    // extra callout types: "name | icon | colour"
    for (const line of (s.calloutTypes ?? []) as string[]) {
      const [name, icon, col] = line.split("|").map((x) => x.trim());
      if (!name || !/^[a-z0-9_-]{1,40}$/i.test(name)) continue;
      const c = !col || col === "accent" ? accent : /^#[0-9a-fA-F]{6}$/.test(col) ? col : accent;
      const ic = icon && /^[a-z0-9-]{1,40}$/.test(icon) ? `--callout-icon: lucide-${icon};` : "";
      const sel = `body.sy-theme-callouts .callout[data-callout=${cssStr(name.toLowerCase())}]`;
      out.push(`${sel} { --callout-color: ${rgbList(c)}; ${ic} border: 1px solid rgba(var(--callout-color), 0.7); background: rgba(var(--callout-color), 0.08); }`);
      out.push(`${sel} .callout-title { color: rgb(var(--callout-color)); }`);
    }
    return out.join("\n");
  }
}
