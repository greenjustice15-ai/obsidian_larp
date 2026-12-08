// Colour maths: OKLCH <-> linear sRGB, hex parsing, perceptual distance.

export type RGB = [number, number, number]; // 0..1 sRGB (gamma encoded)
export type LCH = [number, number, number]; // L 0..1, C ~0..0.37, H degrees

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export function oklabToRgb(L: number, a: number, b: number): RGB {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
  return [
    clamp01(toGamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)),
    clamp01(toGamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s)),
    clamp01(toGamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)),
  ];
}

export function rgbToOklab(c: RGB): [number, number, number] {
  const r = toLinear(c[0]), g = toLinear(c[1]), b = toLinear(c[2]);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function oklch(L: number, C: number, H: number): RGB {
  const h = (H * Math.PI) / 180;
  return oklabToRgb(L, C * Math.cos(h), C * Math.sin(h));
}

export function rgbToOklch(c: RGB): LCH {
  const [L, a, b] = rgbToOklab(c);
  const C = Math.hypot(a, b);
  let H = (Math.atan2(b, a) * 180) / Math.PI;
  if (H < 0) H += 360;
  return [L, C, H];
}

export function hexToRgb(hex: string): RGB {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [1, 1, 1];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function rgbToHex(c: RGB): string {
  return "#" + c.map((x) => Math.round(clamp01(x) * 255).toString(16).padStart(2, "0")).join("");
}

/** Parse any CSS colour string via a canvas (handles names, rgb(), hsl(), hex). */
let ctx2d: CanvasRenderingContext2D | null = null;
export function cssToRgb(css: string, doc: Document = document): RGB | null {
  const s = css.trim();
  if (!s) return null;
  if (/^#[0-9a-f]{6}$/i.test(s)) return hexToRgb(s);
  if (/^#[0-9a-f]{3}$/i.test(s)) return hexToRgb("#" + s.slice(1).split("").map((c) => c + c).join(""));
  try {
    if (!ctx2d) ctx2d = doc.createElement("canvas").getContext("2d");
    if (!ctx2d) return null;
    ctx2d.fillStyle = "#010203";
    ctx2d.fillStyle = s;
    const v = ctx2d.fillStyle as string;
    if (v === "#010203" && s.toLowerCase() !== "#010203") return null;
    if (v.startsWith("#")) return hexToRgb(v);
    const m = /rgba?\(([^)]+)\)/.exec(v);
    if (!m) return null;
    const p = m[1].split(",").map((x) => parseFloat(x));
    return [p[0] / 255, p[1] / 255, p[2] / 255];
  } catch {
    return null;
  }
}

/** Euclidean distance in OKLab (~perceptual). */
export function deltaE(a: RGB, b: RGB): number {
  const x = rgbToOklab(a), y = rgbToOklab(b);
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

/** Interpolate along OKLCH stops (shortest hue path). t in 0..1. */
export function sampleStops(stops: LCH[], t: number): RGB {
  if (stops.length === 1) return oklch(...stops[0]);
  const x = clamp01(t) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  const a = stops[i], b = stops[i + 1];
  let dh = b[2] - a[2];
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;
  return oklch(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + dh * f);
}

export function scaleLightness(c: RGB, k: number): RGB {
  const [L, C, H] = rgbToOklch(c);
  return oklch(clamp01(L * k), C, H);
}
