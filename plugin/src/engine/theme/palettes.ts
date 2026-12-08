// Data palettes (OKLCH, tuned for additive blending on dark backgrounds) and
// neighbour-separating colour assignment.
import { deltaE, hexToRgb, LCH, RGB, rgbToOklch, sampleStops, oklch } from "./color";

interface PaletteDef {
  stops?: LCH[];
  /** Fixed categorical colours (hex). */
  fixed?: string[];
  /** Hue sweep wraps around (no visible start/end). */
  cyclic?: boolean;
}

export const PALETTES: Record<string, PaletteDef> = {
  spectrum: {
    cyclic: true,
    stops: [
      [0.74, 0.16, 70],
      [0.76, 0.15, 115],
      [0.74, 0.16, 160],
      [0.72, 0.13, 205],
      [0.68, 0.15, 250],
      [0.64, 0.19, 295],
      [0.66, 0.21, 335],
      [0.68, 0.19, 15],
    ],
  },
  lava: {
    stops: [
      [0.5, 0.19, 22],
      [0.6, 0.21, 35],
      [0.7, 0.19, 52],
      [0.8, 0.16, 78],
      [0.88, 0.12, 95],
    ],
  },
  ocean: {
    stops: [
      [0.5, 0.14, 262],
      [0.6, 0.15, 245],
      [0.7, 0.13, 222],
      [0.78, 0.12, 195],
      [0.85, 0.1, 172],
    ],
  },
  mono: {
    stops: [
      [0.55, 0.012, 250],
      [0.72, 0.01, 250],
      [0.88, 0.008, 250],
      [0.97, 0.004, 250],
    ],
  },
  aurora: {
    stops: [
      [0.74, 0.17, 145],
      [0.76, 0.13, 180],
      [0.68, 0.14, 230],
      [0.64, 0.18, 290],
      [0.7, 0.2, 330],
    ],
  },
  nebula: {
    stops: [
      [0.55, 0.2, 290],
      [0.63, 0.23, 320],
      [0.72, 0.17, 350],
      [0.7, 0.14, 250],
      [0.8, 0.11, 210],
    ],
  },
  ember: {
    stops: [
      [0.48, 0.17, 15],
      [0.6, 0.2, 38],
      [0.72, 0.17, 62],
      [0.62, 0.16, 345],
      [0.55, 0.15, 320],
    ],
  },
  okabe: { fixed: ["#E69F00", "#56B4E9", "#009E73", "#F0E442", "#0072B2", "#D55E00", "#CC79A7", "#BBBBBB"] },
};

function customStops(hexes: string[]): LCH[] {
  const list = hexes.length ? hexes : ["#ffffff"];
  return list.map((h) => rgbToOklch(hexToRgb(h)));
}

/** `count` categorical colours from a palette. */
export function categorical(name: string, count: number, custom: string[] = []): RGB[] {
  const def = name === "custom" ? { stops: customStops(custom) } : PALETTES[name] ?? PALETTES.spectrum;
  const out: RGB[] = [];
  if (def.fixed) {
    for (let i = 0; i < count; i++) {
      const base = hexToRgb(def.fixed[i % def.fixed.length]);
      // later cycles get slightly darker so they stay distinguishable
      const cycle = Math.floor(i / def.fixed.length);
      const [L, C, H] = rgbToOklch(base);
      out.push(oklch(Math.max(0.35, L - cycle * 0.12), C, H));
    }
    return out;
  }
  const stops = def.stops!;
  for (let i = 0; i < count; i++) {
    const t = count <= 1 ? 0.5 : def.cyclic ? i / count : i / (count - 1);
    out.push(sampleStops(stops, t));
  }
  return out;
}

/** Continuous colour for t in 0..1 (date / degree gradients). */
export function gradient(name: string, t: number, custom: string[] = []): RGB {
  if (name === "okabe") {
    const f = PALETTES.okabe.fixed!.map((h) => rgbToOklch(hexToRgb(h)));
    return sampleStops(f.slice(0, 7), t);
  }
  const def = name === "custom" ? { stops: customStops(custom) } : PALETTES[name] ?? PALETTES.spectrum;
  return sampleStops(def.stops!, def.cyclic ? t * 0.85 : t);
}

/**
 * Assign palette slots to groups so that strongly connected groups get distant colours.
 * `adj` holds [groupA, groupB, weight]. Greedy, biggest groups first.
 */
export function separate(colors: RGB[], groupSizes: number[], adj: [number, number, number][], enabled: boolean): number[] {
  const k = groupSizes.length;
  const slot = new Array<number>(k).fill(-1);
  if (!enabled || k <= 2) {
    for (let g = 0; g < k; g++) slot[g] = g % Math.max(1, colors.length);
    return slot;
  }
  const nb: Map<number, number>[] = Array.from({ length: k }, () => new Map());
  for (const [a, b, w] of adj) {
    if (a === b || a >= k || b >= k) continue;
    nb[a].set(b, (nb[a].get(b) ?? 0) + w);
    nb[b].set(a, (nb[b].get(a) ?? 0) + w);
  }
  const order = [...Array(k).keys()].sort((a, b) => groupSizes[b] - groupSizes[a] || a - b);
  const used = new Array<number>(colors.length).fill(0);
  const dist: number[][] = colors.map((a) => colors.map((b) => deltaE(a, b)));
  for (const g of order) {
    let best = -1;
    let bestScore = Infinity;
    for (let c = 0; c < colors.length; c++) {
      let pen = used[c] * 10;
      for (const [h, w] of nb[g]) {
        const sh = slot[h];
        if (sh < 0) continue;
        pen += w * Math.exp(-dist[c][sh] / 0.12);
      }
      if (pen < bestScore - 1e-9) {
        bestScore = pen;
        best = c;
      }
    }
    slot[g] = best < 0 ? g % colors.length : best;
    used[slot[g]]++;
  }
  return slot;
}
