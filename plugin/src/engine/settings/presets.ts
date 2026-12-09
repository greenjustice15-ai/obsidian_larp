// Built-in presets. A preset is a partial settings object over the "look & layout" keys.
import { presetKeys, Settings, defaults, validate } from "./schema";

export interface Preset {
  id: string;
  name: string;
  builtin?: boolean;
  values: Settings;
}

export const BUILTIN_PRESETS: Preset[] = [
  {
    id: "cortex",
    name: "Cortex",
    builtin: true,
    values: {
      shape: "cloud",
      uiTheme: "void",
      palette: "spectrum",
      colorBy: "folder",
      background: "solid",
      stars: true,
      starDensity: 1.4,
      starBright: 0.5,
      sprite: "soft",
      dustPerNode: 6,
      dustSpread: 0.06,
      dustSize: 0.35,
      cloudCore: 0.4,
      cloudSpacing: 0.5,
      sizeScale: 2,
      sizeMin: 0.9,
      hubMode: "top",
      hubCount: 30,
      hubLabels: 14,
      labelZoom: 20,
      glowMode: "hubs",
      glowRadius: 1.8,
      glowIntensity: 1,
      bloom: true,
      bloomStrength: 0.55,
      edgeShape: "straight",
      edgeColorMode: "gradient",
      edgeOpacity: 0.1,
      edgeWidth: 0.6,
      clusterLabels: false,
      labelMode: "hubs",
      labelPlace: "right",
      labelFont: "ui",
      labelColor: "#ffffff",
      defaultView: "auto",
    },
  },
  {
    id: "brain-void",
    name: "Brain Void",
    builtin: true,
    values: {
      shape: "brain",
      uiTheme: "midnight",
      palette: "spectrum",
      background: "gradient",
      bloom: true,
      bloomStrength: 0.8,
      edgeShape: "bundled",
      edgeOpacity: 0.16,
      glowRadius: 1.6,
      glowIntensity: 0.7,
      stars: true,
      sprite: "soft",
      defaultView: "front",
    },
  },
  {
    id: "lava-brain",
    name: "Lava Brain",
    builtin: true,
    values: {
      shape: "brain",
      uiTheme: "void",
      palette: "lava",
      background: "solid",
      bloom: true,
      bloomStrength: 1.15,
      bloomThreshold: 0.18,
      glowRadius: 2.2,
      glowIntensity: 0.9,
      edgeShape: "arc",
      edgeCurve: 0.25,
      edgeOpacity: 0.1,
      edgeColorMode: "gradient",
      stars: false,
      vignette: 0.7,
      saturation: 1.2,
      dustAlpha: 0.6,
      defaultView: "side",
    },
  },
  {
    id: "ocean-sphere",
    name: "Ocean Sphere",
    builtin: true,
    values: {
      shape: "sphere",
      uiTheme: "midnight",
      palette: "ocean",
      background: "gradient",
      sphereRings: 3,
      sphereTicks: 0.7,
      satellites: 10,
      sphereJitter: 0.004,
      sprite: "hard",
      glowRadius: 0.9,
      glowIntensity: 0.45,
      dustPerNode: 50,
      dustSize: 0.26,
      edgeShape: "arc",
      edgeOpacity: 0.08,
      edgesOnlyActive: false,
      bloomStrength: 0.6,
      autoRotate: true,
      rotateSpeed: 5,
      defaultView: "threeq",
    },
  },
  {
    id: "nebula-galaxy",
    name: "Nebula Galaxy",
    builtin: true,
    values: {
      shape: "galaxy",
      uiTheme: "void",
      palette: "nebula",
      background: "gradient",
      galaxyArms: 4,
      galaxySpread: 0.42,
      galaxyTwist: 0.7,
      stars: true,
      twinkle: 0.25,
      glowRadius: 2.6,
      glowIntensity: 1,
      dustPerNode: 60,
      dustAlpha: 0.55,
      edgeShape: "bundled",
      edgeCurve: 0.5,
      edgeOpacity: 0.12,
      bloom: true,
      bloomStrength: 1.2,
      defaultView: "threeq",
    },
  },
  {
    id: "mono-minimal",
    name: "Mono Minimal",
    builtin: true,
    values: {
      shape: "force",
      uiTheme: "graphite",
      palette: "mono",
      background: "solid",
      sprite: "hard",
      glowRadius: 0.4,
      glowIntensity: 0.2,
      bloom: false,
      stars: false,
      dustPerNode: 6,
      dustAlpha: 0.35,
      edgeShape: "straight",
      edgeColorMode: "uniform",
      edgeColor: "#d9d9d9",
      edgeOpacity: 0.22,
      edgeWidth: 0.7,
      vignette: 0.15,
      saturation: 0.6,
      labelFont: "ui",
      clusterLabels: false,
      hubLabels: 14,
      defaultView: "front",
    },
  },
  {
    id: "blueprint",
    name: "Blueprint (light)",
    builtin: true,
    values: {
      shape: "shells",
      uiTheme: "paper",
      palette: "ocean",
      background: "solid",
      sprite: "ring",
      glowRadius: 0.2,
      glowIntensity: 0,
      coreBright: 1.2,
      bloom: false,
      stars: false,
      dustPerNode: 10,
      dustAlpha: 0.45,
      edgeShape: "straight",
      edgeColorMode: "uniform",
      edgeColor: "#3b5b8c",
      edgeOpacity: 0.3,
      vignette: 0,
      labelColor: "#253447",
      labelOutline: false,
      labelFont: "mono",
      saturation: 1,
      depthFade: 0.3,
      defaultView: "threeq",
    },
  },
];

/** Extract the preset-able part of a settings object. */
export function snapshot(s: Settings): Settings {
  const out: Settings = {};
  for (const k of presetKeys()) out[k] = structuredClone(s[k]);
  return out;
}

/** Apply a preset on top of current settings. Missing look keys fall back to defaults so presets are reproducible. */
export function applyPreset(current: Settings, p: Preset): Settings {
  const d = defaults();
  const look: Settings = {};
  for (const k of presetKeys()) look[k] = d[k];
  return validate({ ...look, ...p.values }, current);
}

export function exportPreset(p: Preset): string {
  return JSON.stringify({ synapsePreset: 1, name: p.name, values: p.values }, null, 2);
}

export function importPreset(json: string): Preset {
  const o = JSON.parse(json);
  if (!o || typeof o !== "object" || !o.values) throw new Error("Not a Synapse preset");
  const vals = validate(o.values as Record<string, unknown>, {});
  const keys = new Set(presetKeys());
  for (const k of Object.keys(vals)) if (!keys.has(k)) delete vals[k];
  return { id: "user-" + Date.now().toString(36), name: String(o.name || "Imported preset").slice(0, 60), values: vals };
}
