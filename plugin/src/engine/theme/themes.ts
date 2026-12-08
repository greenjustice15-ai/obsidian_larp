// UI themes: CSS variables for the chrome + background, and whether the canvas uses
// additive (dark) or normal (light) blending.
import { cssToRgb, rgbToHex } from "./color";
import type { Settings } from "../settings/schema";

export interface Theme {
  bg: string;
  haze: string;
  panel: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  light: boolean;
}

const THEMES: Record<string, Theme> = {
  midnight: { bg: "#03050b", haze: "#0d1f4a", panel: "rgba(12,16,28,0.62)", border: "rgba(255,255,255,0.08)", text: "#e7e9ee", muted: "#8b93a7", accent: "#8fb3ff", light: false },
  void: { bg: "#000000", haze: "#0b0b12", panel: "rgba(10,10,12,0.6)", border: "rgba(255,255,255,0.08)", text: "#ececec", muted: "#8a8a90", accent: "#f2f2f2", light: false },
  slate: { bg: "#0b0f15", haze: "#1b2633", panel: "rgba(20,26,34,0.65)", border: "rgba(255,255,255,0.09)", text: "#e3e8ef", muted: "#8d99a8", accent: "#7cc4d8", light: false },
  graphite: { bg: "#111111", haze: "#1c1c1c", panel: "rgba(24,24,24,0.7)", border: "rgba(255,255,255,0.08)", text: "#e6e6e6", muted: "#8f8f8f", accent: "#d0d0d0", light: false },
  paper: { bg: "#f3f0e8", haze: "#e6e2d6", panel: "rgba(255,253,248,0.75)", border: "rgba(0,0,0,0.1)", text: "#1d1f24", muted: "#6b6e76", accent: "#2f5ea8", light: true },
};

export function resolveTheme(s: Settings, doc: Document): Theme {
  if (s.uiTheme === "custom") {
    const bg = cssToRgb(s.customBg, doc) ?? [0, 0, 0];
    const light = 0.2126 * bg[0] + 0.7152 * bg[1] + 0.0722 * bg[2] > 0.55;
    return {
      bg: s.customBg,
      haze: s.customHaze,
      panel: light ? "rgba(255,255,255,0.72)" : "rgba(12,14,20,0.62)",
      border: light ? "rgba(0,0,0,0.1)" : "rgba(255,255,255,0.08)",
      text: s.customText,
      muted: light ? "#6b6e76" : "#8b93a7",
      accent: s.customAccent,
      light,
    };
  }
  if (s.uiTheme === "obsidian") {
    const cs = getComputedStyle(doc.body);
    const v = (n: string, f: string) => cs.getPropertyValue(n).trim() || f;
    const light = doc.body.classList.contains("theme-light");
    const bgRgb = cssToRgb(v("--background-primary", light ? "#ffffff" : "#1e1e1e"), doc) ?? [0, 0, 0];
    const altRgb = cssToRgb(v("--background-secondary", light ? "#f2f2f2" : "#262626"), doc) ?? bgRgb;
    return {
      bg: rgbToHex(bgRgb),
      haze: rgbToHex(altRgb),
      panel: light ? "rgba(255,255,255,0.75)" : "rgba(20,20,20,0.62)",
      border: v("--background-modifier-border", light ? "rgba(0,0,0,0.1)" : "rgba(255,255,255,0.08)"),
      text: v("--text-normal", light ? "#222" : "#ddd"),
      muted: v("--text-muted", "#888"),
      accent: v("--interactive-accent", "#8fb3ff"),
      light,
    };
  }
  return THEMES[s.uiTheme] ?? THEMES.midnight;
}
