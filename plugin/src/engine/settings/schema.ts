// The single source of truth for every setting. The in-view drawer, the Obsidian settings
// tab, presets, validation and migrations are all generated from this list.
//
// `apply` tells the engine what has to happen when the value changes:
//   render  - uniforms only (next frame)
//   style   - recompute colours/sizes on the CPU and re-upload the style texture
//   state   - recompute per-node state (heat, fade, period filter)
//   edges   - rebuild the edge instance buffer
//   decor   - rebuild sphere rings / satellites / stars
//   shape   - recompute the current shape in the worker and morph to it
//   layout  - rerun clustering/similarity + shape in the worker
//   data    - re-read the vault (filters), then layout
//   ui      - DOM chrome only (theme, legend, labels, hover card)

export type Apply = "render" | "style" | "state" | "edges" | "decor" | "shape" | "layout" | "data" | "ui";

export type SectionId =
  | "shape"
  | "points"
  | "edges"
  | "color"
  | "camera"
  | "labels"
  | "filters"
  | "time"
  | "interaction"
  | "performance"
  | "data";

export const SECTIONS: { id: SectionId; label: string; help: string }[] = [
  { id: "shape", label: "Shape & layout", help: "What the cloud looks like and how notes are arranged." },
  { id: "points", label: "Points", help: "Size, sprite and glow of every point." },
  { id: "edges", label: "Edges", help: "Which connections are drawn and how." },
  { id: "color", label: "Colour & theme", help: "Palettes, colour rules, legend and background." },
  { id: "camera", label: "Camera & motion", help: "Navigation, rotation and animation." },
  { id: "labels", label: "Labels & hover", help: "Text on the canvas and the hover card." },
  { id: "filters", label: "Filters & scope", help: "Which files become points." },
  { id: "time", label: "Time", help: "Growth replay, activity heat and ageing." },
  { id: "interaction", label: "Interaction", help: "What clicks, drags and keys do." },
  { id: "performance", label: "Performance", help: "Quality, limits and diagnostics." },
  { id: "data", label: "Data & privacy", help: "Cache, local embeddings and import/export." },
];

interface Base {
  key: string;
  section: SectionId;
  label: string;
  help: string;
  apply: Apply;
  /** Sub-heading inside the section (for grouping). */
  group?: string;
  /** Included in presets (look & layout). Defaults to true for visual sections. */
  preset?: boolean;
  showIf?: (s: Settings) => boolean;
}
export interface SliderDef extends Base {
  type: "slider";
  default: number;
  min: number;
  max: number;
  step: number;
  fmt?: "int" | "pct" | "x" | "s" | "px" | "ms" | "deg" | "d";
}
export interface ToggleDef extends Base {
  type: "toggle";
  default: boolean;
}
export interface SelectDef extends Base {
  type: "select";
  default: string;
  options: [string, string][];
}
export interface ColorDef extends Base {
  type: "color";
  default: string;
}
export interface TextDef extends Base {
  type: "text";
  default: string;
  placeholder?: string;
}
export interface ListDef extends Base {
  type: "list";
  default: string[];
  placeholder?: string;
}
export interface ChecklistDef extends Base {
  type: "checklist";
  default: string[];
  options: [string, string][];
}
export interface RulesDef extends Base {
  type: "rules";
  default: ColorRule[];
}
export interface PaletteDef extends Base {
  type: "palette";
  default: string[];
}
export interface ShortcutsDef extends Base {
  type: "shortcuts";
  default: Record<string, string>;
}

export type SettingDef =
  | SliderDef
  | ToggleDef
  | SelectDef
  | ColorDef
  | TextDef
  | ListDef
  | ChecklistDef
  | RulesDef
  | PaletteDef
  | ShortcutsDef;

export interface ColorRule {
  type: "folder" | "tag" | "property" | "regex" | "glob";
  pattern: string;
  color: string;
  enabled: boolean;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Settings = Record<string, any>;

// ---------- compact builders ----------
type Opt = Partial<Base> & { fmt?: SliderDef["fmt"]; placeholder?: string };
const slider = (section: SectionId, key: string, label: string, help: string, def: number, min: number, max: number, step: number, apply: Apply, o: Opt = {}): SliderDef =>
  ({ type: "slider", section, key, label, help, default: def, min, max, step, apply, ...o }) as SliderDef;
const toggle = (section: SectionId, key: string, label: string, help: string, def: boolean, apply: Apply, o: Opt = {}): ToggleDef =>
  ({ type: "toggle", section, key, label, help, default: def, apply, ...o }) as ToggleDef;
const select = (section: SectionId, key: string, label: string, help: string, def: string, options: [string, string][], apply: Apply, o: Opt = {}): SelectDef =>
  ({ type: "select", section, key, label, help, default: def, options, apply, ...o }) as SelectDef;
const color = (section: SectionId, key: string, label: string, help: string, def: string, apply: Apply, o: Opt = {}): ColorDef =>
  ({ type: "color", section, key, label, help, default: def, apply, ...o }) as ColorDef;
const text = (section: SectionId, key: string, label: string, help: string, def: string, apply: Apply, o: Opt = {}): TextDef =>
  ({ type: "text", section, key, label, help, default: def, apply, ...o }) as TextDef;
const list = (section: SectionId, key: string, label: string, help: string, def: string[], apply: Apply, o: Opt = {}): ListDef =>
  ({ type: "list", section, key, label, help, default: def, apply, ...o }) as ListDef;

const is = (k: string, ...v: unknown[]) => (s: Settings) => v.includes(s[k]);

export const SHAPE_OPTS: [string, string][] = [
  ["brain", "Brain"],
  ["sphere", "Sphere"],
  ["galaxy", "Galaxy"],
  ["force", "Force graph"],
  ["shells", "Folder shells"],
];

export const PALETTE_OPTS: [string, string][] = [
  ["spectrum", "Spectrum"],
  ["lava", "Lava"],
  ["ocean", "Ocean"],
  ["mono", "Mono"],
  ["aurora", "Aurora"],
  ["nebula", "Nebula"],
  ["ember", "Ember"],
  ["okabe", "Okabe-Ito (colour-blind safe)"],
  ["custom", "Custom"],
];

export const THEME_OPTS: [string, string][] = [
  ["midnight", "Midnight"],
  ["void", "Void"],
  ["slate", "Slate"],
  ["graphite", "Graphite"],
  ["paper", "Paper (light)"],
  ["obsidian", "Follow Obsidian"],
  ["custom", "Custom"],
];

export const ACTIONS: [string, string][] = [
  ["nextShape", "Morph to next shape"],
  ["grow", "Play / pause growth replay"],
  ["search", "Focus search"],
  ["cleanView", "Toggle clean view"],
  ["settings", "Toggle settings drawer"],
  ["legend", "Toggle legend"],
  ["resetCamera", "Reset camera"],
  ["focusSelected", "Focus selected note"],
  ["shape1", "Shape: brain"],
  ["shape2", "Shape: sphere"],
  ["shape3", "Shape: galaxy"],
  ["shape4", "Shape: force graph"],
  ["shape5", "Shape: folder shells"],
  ["toggle2d", "Toggle 2D / 3D"],
  ["clear", "Clear selection & search"],
];

export const HOVER_FIELDS: [string, string][] = [
  ["folder", "Folder"],
  ["tags", "Tags"],
  ["created", "Created"],
  ["modified", "Modified"],
  ["links", "Outgoing links"],
  ["backlinks", "Backlinks"],
  ["group", "Group / cluster"],
  ["words", "Word count"],
  ["path", "Full path"],
];

const S = "shape", Pt = "points", E = "edges", C = "color", Cam = "camera", L = "labels", F = "filters", T = "time", I = "interaction", Pf = "performance", D = "data";

export const SCHEMA: SettingDef[] = [
  // ===================== A. Shape & layout =====================
  select(S, "shape", "Shape", "The form the point cloud takes. Switching morphs live.", "brain", SHAPE_OPTS, "shape", { group: "Form" }),
  slider(S, "morphDuration", "Morph duration", "How long a shape transition takes.", 1.4, 0.1, 5, 0.1, "render", { group: "Form", fmt: "s" }),
  select(S, "morphEase", "Morph easing", "Acceleration curve of shape transitions.", "cubic", [["linear", "Linear"], ["cubic", "Ease in-out (cubic)"], ["quint", "Ease in-out (strong)"], ["sine", "Sine"]], "render", { group: "Form" }),
  select(S, "morphStagger", "Stagger by", "Which points start moving first during a morph.", "cluster", [["none", "Nothing (all at once)"], ["cluster", "Cluster"], ["birth", "Note date"], ["distance", "Distance from centre"], ["random", "Random"]], "render", { group: "Form" }),
  slider(S, "morphStaggerAmt", "Stagger amount", "0 = everything moves together, high = a wave.", 0.45, 0, 0.9, 0.01, "render", { group: "Form", fmt: "pct" }),
  slider(S, "morphSwirl", "Morph swirl", "Points curve sideways while travelling.", 0.25, 0, 1, 0.01, "render", { group: "Form", fmt: "pct" }),
  slider(S, "dustPerNode", "Particles per note", "Decorative dust that fills the shape; takes its note's colour.", 40, 0, 150, 1, "layout", { group: "Form", fmt: "int" }),

  slider(S, "simBlend", "Links ⇄ similarity", "0 % = arrange by links only, 100 % = by text similarity only.", 0, 0, 1, 0.01, "layout", { group: "Arrangement", fmt: "pct" }),
  select(S, "simMethod", "Similarity method", "Local TF-IDF runs fully offline. Ollama needs a local Ollama server.", "tfidf", [["tfidf", "TF-IDF (local, offline)"], ["ollama", "Ollama embeddings (localhost)"]], "layout", { group: "Arrangement" }),
  slider(S, "simK", "Similar neighbours", "How many most-similar notes each note is linked to (also drawn as similarity edges).", 5, 0, 15, 1, "layout", { group: "Arrangement", fmt: "int" }),
  select(S, "groupBy", "Group by", "What forms the coloured regions.", "community", [["community", "Link community"], ["folder", "Top folder"], ["folderDeep", "Full folder path"], ["tag", "First tag"], ["property", "Frontmatter property"]], "layout", { group: "Arrangement" }),
  text(S, "groupProp", "Group property", "Frontmatter key used for grouping.", "type", "layout", { group: "Arrangement", showIf: is("groupBy", "property") }),
  slider(S, "resolution", "Cluster resolution", "Higher = more, smaller communities.", 1, 0.2, 3, 0.05, "layout", { group: "Arrangement", fmt: "x", showIf: is("groupBy", "community") }),
  slider(S, "maxClusters", "Max groups", "Extra groups are merged into one.", 48, 4, 128, 1, "layout", { group: "Arrangement", fmt: "int" }),
  slider(S, "minCluster", "Min group size", "Smaller communities join their best-connected neighbour.", 3, 1, 20, 1, "layout", { group: "Arrangement", fmt: "int", showIf: is("groupBy", "community") }),
  select(S, "orphans", "Orphan notes", "Where notes without any link go (hide them under Filters).", "side", [["side", "Cerebellum / core"], ["ring", "Ring around the shape"], ["stem", "Brainstem & spine"]], "layout", { group: "Arrangement" }),
  slider(S, "seed", "Layout seed", "Change to get a different but stable arrangement.", 7, 1, 999, 1, "layout", { group: "Arrangement", fmt: "int" }),
  toggle(S, "usePins", "Keep pinned positions", "Notes you dragged stay where you put them.", true, "shape", { group: "Arrangement", preset: false }),
  slider(S, "autoRecompute", "Auto re-layout threshold", "When more than this share of notes changed, the whole layout is recomputed; below it new notes settle next to their neighbours.", 0.25, 0, 1, 0.01, "render", { group: "Arrangement", fmt: "pct", preset: false }),

  slider(S, "brainGap", "Hemisphere gap", "Width of the fissure between the hemispheres.", 0.06, 0, 0.3, 0.005, "shape", { group: "Brain" }),
  slider(S, "brainFissure", "Fissure depth", "How far down the hemispheres are split.", 0.6, 0, 1, 0.01, "shape", { group: "Brain", fmt: "pct" }),
  slider(S, "brainSulci", "Sulci", "Strength of the folded grooves on the surface.", 0.55, 0, 1, 0.01, "shape", { group: "Brain", fmt: "pct" }),
  slider(S, "brainThickness", "Cortex thickness", "Thin = hollow surface, thick = solid volume.", 0.12, 0.03, 0.6, 0.01, "shape", { group: "Brain" }),
  toggle(S, "brainCerebellum", "Cerebellum", "Show the cerebellum (home of orphans by default).", true, "shape", { group: "Brain" }),
  toggle(S, "brainStem", "Brainstem & spine", "Show the stem; attachments, tags, folders and unresolved links live here.", true, "shape", { group: "Brain" }),
  slider(S, "brainWFrontal", "Frontal lobe area", "Relative share of points in the frontal lobe.", 1, 0, 3, 0.05, "shape", { group: "Brain", fmt: "x" }),
  slider(S, "brainWParietal", "Parietal lobe area", "Relative share of the top/back lobe.", 1, 0, 3, 0.05, "shape", { group: "Brain", fmt: "x" }),
  slider(S, "brainWTemporal", "Temporal lobe area", "Relative share of the lower side lobes.", 1, 0, 3, 0.05, "shape", { group: "Brain", fmt: "x" }),
  slider(S, "brainWOccipital", "Occipital lobe area", "Relative share of the back lobe.", 1, 0, 3, 0.05, "shape", { group: "Brain", fmt: "x" }),
  slider(S, "brainWCerebellum", "Cerebellum density", "Extra decorative particles in the cerebellum.", 1, 0, 3, 0.05, "shape", { group: "Brain", fmt: "x" }),
  slider(S, "brainWStem", "Stem density", "Extra decorative particles along the stem and spine.", 1, 0, 3, 0.05, "shape", { group: "Brain", fmt: "x" }),

  slider(S, "sphereJitter", "Surface jitter", "0 = crisp dotted lattice, higher = fuzzy shell.", 0.012, 0, 0.12, 0.002, "shape", { group: "Sphere" }),
  slider(S, "sphereRings", "Orbit rings", "Number of tick-mark rings around the sphere.", 3, 0, 8, 1, "decor", { group: "Sphere", fmt: "int" }),
  slider(S, "sphereTicks", "Tick density", "How many tick marks each ring carries.", 0.6, 0, 1, 0.01, "decor", { group: "Sphere", fmt: "pct" }),
  slider(S, "satellites", "Satellites", "Icon nodes orbiting the sphere.", 8, 0, 16, 1, "decor", { group: "Sphere", fmt: "int" }),
  select(S, "satelliteSource", "Satellites show", "What the orbiting icons stand for.", "pinnedFolders", [["pinnedFolders", "Bookmarked notes + top folders"], ["tags", "Top tags"], ["folders", "Top folders"], ["custom", "Custom list"]], "decor", { group: "Sphere" }),
  list(S, "satelliteCustom", "Custom satellites", "Note paths, folders (ending in /) or #tags, one per line.", [], "decor", { group: "Sphere", showIf: is("satelliteSource", "custom"), preset: false }),

  slider(S, "galaxyArms", "Spiral arms", "Number of galaxy arms.", 4, 1, 8, 1, "shape", { group: "Galaxy", fmt: "int" }),
  slider(S, "galaxySpread", "Arm spread", "How wide each arm is.", 0.35, 0, 1, 0.01, "shape", { group: "Galaxy", fmt: "pct" }),
  slider(S, "galaxyThickness", "Disc thickness", "Vertical thickness of the disc.", 0.5, 0, 1, 0.01, "shape", { group: "Galaxy", fmt: "pct" }),
  slider(S, "galaxyTwist", "Twist", "How many turns the arms make.", 0.55, 0, 1.5, 0.01, "shape", { group: "Galaxy" }),

  slider(S, "repulsion", "Repulsion", "How strongly notes push each other apart.", 1, 0.1, 5, 0.05, "shape", { group: "Force graph", fmt: "x" }),
  slider(S, "linkStrength", "Link strength", "How strongly links pull notes together.", 1, 0, 5, 0.05, "shape", { group: "Force graph", fmt: "x" }),
  slider(S, "gravity", "Centre pull", "Gravity towards the centre.", 1, 0, 5, 0.05, "shape", { group: "Force graph", fmt: "x" }),
  slider(S, "damping", "Damping", "Velocity kept per step (stability).", 0.6, 0.1, 0.95, 0.01, "shape", { group: "Force graph" }),
  slider(S, "iterations", "Iterations", "More = more settled, slower.", 300, 50, 1000, 10, "shape", { group: "Force graph", fmt: "int" }),
  slider(S, "dustSpread", "Particle cloud radius", "How far a note's particles scatter around it.", 0.035, 0, 0.15, 0.001, "shape", { group: "Force graph" }),
  slider(S, "shellSpacing", "Shell spacing", "Distance between folder shells.", 1, 0.5, 2, 0.05, "shape", { group: "Folder shells", fmt: "x" }),

  // ===================== B. Points =====================
  select(Pt, "sizeBy", "Size by", "What makes a point bigger.", "pagerank", [["constant", "Constant"], ["degree", "Number of links"], ["pagerank", "Importance (PageRank)"], ["words", "Word count"], ["recency", "Recently edited"], ["property", "Frontmatter number"]], "style", { group: "Size" }),
  text(Pt, "sizeProp", "Size property", "Numeric frontmatter key.", "weight", "style", { group: "Size", showIf: is("sizeBy", "property") }),
  slider(Pt, "sizeMin", "Smallest", "Size of the least important notes.", 0.7, 0.1, 3, 0.05, "style", { group: "Size", fmt: "x" }),
  slider(Pt, "sizeMax", "Largest", "Size of the most important notes.", 2.6, 0.5, 8, 0.05, "style", { group: "Size", fmt: "x" }),
  slider(Pt, "sizeScale", "Global scale", "Scales every point.", 1, 0.1, 3, 0.01, "render", { group: "Size", fmt: "x" }),
  slider(Pt, "minPx", "Minimum pixel size", "Points never get smaller than this on screen.", 1.4, 0.5, 4, 0.1, "render", { group: "Size", fmt: "px" }),
  slider(Pt, "maxPx", "Maximum pixel size", "Points never get bigger than this on screen.", 28, 4, 80, 1, "render", { group: "Size", fmt: "px" }),
  slider(Pt, "hubCount", "Hub emphasis (top N)", "The N most important notes get an extra boost.", 12, 0, 100, 1, "style", { group: "Size", fmt: "int" }),
  slider(Pt, "hubBoost", "Hub boost", "Extra size of hubs.", 1.6, 1, 4, 0.05, "style", { group: "Size", fmt: "x" }),

  select(Pt, "sprite", "Sprite", "Shape of each point.", "soft", [["soft", "Soft"], ["hard", "Hard disc"], ["ring", "Ring"], ["diamond", "Diamond"], ["cross", "Cross"]], "render", { group: "Look" }),
  slider(Pt, "coreBright", "Core brightness", "Brightness of the point centre.", 1, 0.2, 3, 0.05, "render", { group: "Look", fmt: "x" }),
  slider(Pt, "glowRadius", "Glow radius", "Size of the soft halo around each point.", 1.6, 0, 5, 0.05, "render", { group: "Look", fmt: "x" }),
  slider(Pt, "glowIntensity", "Glow intensity", "Strength of the halo.", 0.7, 0, 2, 0.01, "render", { group: "Look", fmt: "x" }),
  slider(Pt, "twinkle", "Twinkle", "Gentle flicker. Keeps the view animating (uses GPU while visible).", 0, 0, 1, 0.01, "render", { group: "Look", fmt: "pct" }),
  slider(Pt, "depthFade", "Depth fade", "Far points get dimmer.", 0.55, 0, 1, 0.01, "render", { group: "Look", fmt: "pct" }),
  slider(Pt, "depthSize", "Depth shrink", "Far points get smaller (in addition to perspective).", 0.2, 0, 1, 0.01, "render", { group: "Look", fmt: "pct" }),
  slider(Pt, "dustSize", "Particle size", "Size of decorative particles relative to notes.", 0.32, 0.05, 1, 0.01, "render", { group: "Particles", fmt: "x" }),
  slider(Pt, "dustAlpha", "Particle brightness", "Brightness of decorative particles.", 0.5, 0, 1, 0.01, "render", { group: "Particles", fmt: "pct" }),
  toggle(Pt, "subPoints", "Heading sub-points", "Add a small point per heading around each note.", false, "data", { group: "Particles" }),
  slider(Pt, "subPointMax", "Sub-points per note", "Cap per note.", 12, 1, 40, 1, "data", { group: "Particles", fmt: "int", showIf: is("subPoints", true) }),
  slider(Pt, "subSize", "Sub-point size", "Size of heading sub-points.", 0.55, 0.1, 1.5, 0.01, "render", { group: "Particles", fmt: "x", showIf: is("subPoints", true) }),

  slider(Pt, "hoverScale", "Hover / selection size", "Size multiplier of the hovered or selected note.", 1.8, 1, 4, 0.05, "render", { group: "States", fmt: "x" }),
  color(Pt, "hoverColor", "Hover tint", "Colour mixed into the hovered note.", "#ffffff", "render", { group: "States" }),
  slider(Pt, "selectRing", "Selection ring", "Brightness of the ring around selected notes.", 0.9, 0, 2, 0.05, "render", { group: "States", fmt: "x" }),
  slider(Pt, "dimAlpha", "Dimmed opacity", "Opacity of points that don't match a search / isolate.", 0.12, 0, 1, 0.01, "render", { group: "States", fmt: "pct" }),

  // ===================== C. Edges =====================
  toggle(E, "edgesOn", "Show edges", "Draw connections between notes.", true, "render", { group: "Visibility" }),
  toggle(E, "edgeLinkOn", "Links", "One-way wiki links.", true, "edges", { group: "Visibility" }),
  toggle(E, "edgeMutualOn", "Mutual links (backlinks)", "Notes that link to each other.", true, "edges", { group: "Visibility" }),
  toggle(E, "edgeTagOn", "Tag edges", "Note → tag (needs tag nodes under Filters).", true, "edges", { group: "Visibility" }),
  toggle(E, "edgeFolderOn", "Folder edges", "Note → folder (needs folder nodes under Filters).", true, "edges", { group: "Visibility" }),
  toggle(E, "edgeSimilarOn", "Similarity edges", "Most similar notes by text.", false, "edges", { group: "Visibility" }),
  toggle(E, "edgesOnlyActive", "Only on hover / selection", "Hide all edges except those of the hovered or selected note.", false, "render", { group: "Visibility" }),
  slider(E, "maxEdges", "Max edges", "Most important edges are drawn first.", 60000, 0, 200000, 1000, "edges", { group: "Visibility", fmt: "int", showIf: is("quality", "custom") }),
  slider(E, "edgeLodDist", "Thin out beyond", "When zoomed out past this distance only half of the edges are drawn.", 6, 1, 20, 0.5, "render", { group: "Visibility" }),

  slider(E, "edgeWidth", "Width", "Line width in pixels.", 0.7, 0.2, 4, 0.05, "render", { group: "Look", fmt: "px" }),
  slider(E, "edgeOpacity", "Opacity", "Overall edge opacity.", 0.09, 0, 1, 0.01, "render", { group: "Look", fmt: "pct" }),
  select(E, "edgeColorMode", "Colour", "How edges are coloured.", "gradient", [["gradient", "Endpoint gradient"], ["uniform", "Uniform"], ["kind", "By kind"], ["cluster", "By source cluster"]], "render", { group: "Look" }),
  color(E, "edgeColor", "Uniform colour", "Edge colour in uniform mode.", "#9fb4ff", "render", { group: "Look", showIf: is("edgeColorMode", "uniform") }),
  select(E, "edgeShape", "Shape", "Straight, arced or bundled through the centre.", "bundled", [["straight", "Straight"], ["arc", "Arc"], ["bundled", "Bundled"]], "render", { group: "Look" }),
  slider(E, "edgeCurve", "Curvature", "Strength of arcs / bundling.", 0.35, 0, 1, 0.01, "render", { group: "Look", fmt: "pct", showIf: (s) => s.edgeShape !== "straight" }),
  slider(E, "edgeDepthFade", "Depth fade", "Far edges get dimmer.", 0.5, 0, 1, 0.01, "render", { group: "Look", fmt: "pct" }),
  slider(E, "edgeHighlight", "Highlight opacity", "Opacity of edges touching the hovered / selected note.", 0.85, 0, 1, 0.01, "render", { group: "Look", fmt: "pct" }),

  color(E, "edgeLinkColor", "Link colour", "Colour of links in 'by kind' mode.", "#8fb3ff", "render", { group: "Per kind", showIf: is("edgeColorMode", "kind") }),
  slider(E, "edgeLinkAlpha", "Link opacity", "Relative opacity of links.", 1, 0, 1, 0.01, "render", { group: "Per kind", fmt: "pct" }),
  color(E, "edgeMutualColor", "Mutual colour", "Colour of mutual links in 'by kind' mode.", "#ffd27a", "render", { group: "Per kind", showIf: is("edgeColorMode", "kind") }),
  slider(E, "edgeMutualAlpha", "Mutual opacity", "Relative opacity of mutual links.", 1, 0, 1, 0.01, "render", { group: "Per kind", fmt: "pct" }),
  color(E, "edgeTagColor", "Tag colour", "Colour of tag edges in 'by kind' mode.", "#7de3c4", "render", { group: "Per kind", showIf: is("edgeColorMode", "kind") }),
  slider(E, "edgeTagAlpha", "Tag opacity", "Relative opacity of tag edges.", 0.6, 0, 1, 0.01, "render", { group: "Per kind", fmt: "pct" }),
  color(E, "edgeFolderColor", "Folder colour", "Colour of folder edges in 'by kind' mode.", "#b9a4ff", "render", { group: "Per kind", showIf: is("edgeColorMode", "kind") }),
  slider(E, "edgeFolderAlpha", "Folder opacity", "Relative opacity of folder edges.", 0.5, 0, 1, 0.01, "render", { group: "Per kind", fmt: "pct" }),
  color(E, "edgeSimilarColor", "Similarity colour", "Colour of similarity edges in 'by kind' mode.", "#ff8fc7", "render", { group: "Per kind", showIf: is("edgeColorMode", "kind") }),
  slider(E, "edgeSimilarAlpha", "Similarity opacity", "Relative opacity of similarity edges.", 0.7, 0, 1, 0.01, "render", { group: "Per kind", fmt: "pct" }),

  toggle(E, "edgePulses", "Flow pulses", "Light pulses travelling along edges (keeps animating).", false, "render", { group: "Flow" }),
  slider(E, "pulseSpeed", "Pulse speed", "How fast pulses travel.", 0.25, 0.02, 2, 0.01, "render", { group: "Flow", showIf: is("edgePulses", true) }),
  slider(E, "pulseDensity", "Pulse density", "Pulses per edge.", 1.5, 0.2, 6, 0.1, "render", { group: "Flow", showIf: is("edgePulses", true) }),
  slider(E, "pulseLength", "Pulse length", "Length of each pulse.", 0.15, 0.02, 0.6, 0.01, "render", { group: "Flow", showIf: is("edgePulses", true) }),

  // ===================== D. Colour & theme =====================
  select(C, "uiTheme", "UI theme", "Colours of the whole view.", "midnight", THEME_OPTS, "ui", { group: "Theme" }),
  color(C, "customBg", "Background", "Custom theme background.", "#05070d", "ui", { group: "Theme", showIf: is("uiTheme", "custom") }),
  color(C, "customHaze", "Haze", "Custom theme glow behind the cloud.", "#0f2350", "ui", { group: "Theme", showIf: is("uiTheme", "custom") }),
  color(C, "customAccent", "Accent", "Custom theme accent.", "#8fb3ff", "ui", { group: "Theme", showIf: is("uiTheme", "custom") }),
  color(C, "customText", "Text", "Custom theme text colour.", "#e7e9ee", "ui", { group: "Theme", showIf: is("uiTheme", "custom") }),
  toggle(C, "autoAdapt", "Adapt to light backgrounds", "On light themes points use normal blending and darker colours.", true, "ui", { group: "Theme" }),

  select(C, "palette", "Data palette", "The single source of colour for every group.", "spectrum", PALETTE_OPTS, "style", { group: "Palette" }),
  { type: "palette", section: C, key: "customPalette", label: "Custom palette", help: "Colour stops of the custom palette (drag to reorder).", default: ["#ff7a59", "#ffd166", "#4cd4a6", "#4aa8ff", "#a78bfa", "#f472b6"], apply: "style", group: "Palette", showIf: is("palette", "custom") },
  select(C, "colorBy", "Colour by", "What decides a point's colour.", "group", [["group", "Layout group"], ["folder", "Top folder"], ["folderDeep", "Full folder path"], ["tag", "First tag"], ["property", "Frontmatter property"], ["date", "Date (gradient)"], ["degree", "Links (gradient)"]], "style", { group: "Palette" }),
  text(C, "colorProp", "Colour property", "Frontmatter key used for colouring.", "status", "style", { group: "Palette", showIf: is("colorBy", "property") }),
  toggle(C, "separation", "Neighbour separation", "Adjacent groups never get similar colours.", true, "style", { group: "Palette" }),
  slider(C, "dustVariation", "Particle variation", "Brightness variation of particles within a group.", 0.18, 0, 0.6, 0.01, "render", { group: "Palette", fmt: "pct" }),
  toggle(C, "fmColor", "Frontmatter colour", "A note's own colour property wins over everything.", true, "style", { group: "Rules" }),
  text(C, "fmColorKey", "Colour key", "Frontmatter key holding a CSS colour.", "color", "style", { group: "Rules", showIf: is("fmColor", true) }),
  { type: "rules", section: C, key: "colorRules", label: "Colour rules", help: "First matching rule wins. Folder, tag, property (key=value), regex or glob on the path.", default: [], apply: "style", group: "Rules", preset: false },

  toggle(C, "legendOn", "Legend", "Show the colour key.", true, "ui", { group: "Legend" }),
  select(C, "legendPos", "Legend position", "Corner of the legend.", "bottom-left", [["top-left", "Top left"], ["top-right", "Top right"], ["bottom-left", "Bottom left"], ["bottom-right", "Bottom right"]], "ui", { group: "Legend", showIf: is("legendOn", true) }),
  select(C, "legendSize", "Legend size", "Text size of the legend.", "s", [["s", "Small"], ["m", "Medium"], ["l", "Large"]], "ui", { group: "Legend", showIf: is("legendOn", true) }),
  select(C, "legendClick", "Legend click", "What clicking a legend entry does.", "isolate", [["isolate", "Isolate group (dim others)"], ["hide", "Hide group"]], "ui", { group: "Legend", showIf: is("legendOn", true) }),
  slider(C, "legendMax", "Legend entries", "Maximum groups listed.", 14, 3, 40, 1, "ui", { group: "Legend", fmt: "int", showIf: is("legendOn", true) }),

  select(C, "background", "Background", "Behind the cloud.", "gradient", [["gradient", "Haze gradient"], ["solid", "Solid"], ["transparent", "Transparent (Obsidian background)"]], "ui", { group: "Background" }),
  toggle(C, "stars", "Starfield", "Faint stars far behind the cloud.", true, "render", { group: "Background" }),
  toggle(C, "grain", "Film grain", "Subtle noise texture.", false, "ui", { group: "Background" }),
  slider(C, "vignette", "Vignette", "Darkened corners.", 0.45, 0, 1, 0.01, "ui", { group: "Background", fmt: "pct" }),
  slider(C, "brightness", "Brightness", "Global brightness of points and edges.", 1, 0.3, 2.5, 0.01, "render", { group: "Global", fmt: "x" }),
  slider(C, "saturation", "Saturation", "Global colour saturation.", 1.05, 0, 2, 0.01, "render", { group: "Global", fmt: "x" }),
  slider(C, "contrast", "Contrast", "Global colour contrast.", 1, 0.5, 1.6, 0.01, "render", { group: "Global", fmt: "x" }),

  // ===================== E. Camera & motion =====================
  select(Cam, "dimension", "Dimension", "2D locks the camera and flattens the force graph.", "3d", [["3d", "3D"], ["2d", "2D"]], "shape", { group: "Camera" }),
  select(Cam, "projection", "Projection", "Perspective or orthographic.", "perspective", [["perspective", "Perspective"], ["ortho", "Orthographic"]], "render", { group: "Camera" }),
  slider(Cam, "fov", "Field of view", "Perspective angle.", 40, 15, 90, 1, "render", { group: "Camera", fmt: "deg", showIf: is("projection", "perspective") }),
  select(Cam, "defaultView", "Start view", "Camera orientation on open and on reset. Automatic picks the angle that reads best for each shape.", "auto", [["auto", "Automatic (per shape)"], ["front", "Front"], ["side", "Side"], ["top", "Top"], ["threeq", "Three-quarter"]], "render", { group: "Camera" }),
  slider(Cam, "zoomMin", "Closest zoom", "Minimum camera distance.", 0.6, 0.2, 3, 0.05, "render", { group: "Camera" }),
  slider(Cam, "zoomMax", "Farthest zoom", "Maximum camera distance.", 14, 4, 40, 0.5, "render", { group: "Camera" }),
  slider(Cam, "inertia", "Inertia", "How long the view keeps spinning after you let go.", 0.9, 0, 0.98, 0.01, "render", { group: "Camera" }),
  slider(Cam, "parallax", "Mouse parallax", "View tilts slightly with the mouse.", 0.15, 0, 1, 0.01, "render", { group: "Camera", fmt: "pct" }),
  slider(Cam, "focusDuration", "Focus duration", "Camera flight time when focusing a note.", 0.9, 0.1, 3, 0.05, "render", { group: "Camera", fmt: "s" }),
  toggle(Cam, "autoRotate", "Auto-rotate", "Slowly rotate after a moment of inactivity (keeps animating).", false, "render", { group: "Rotation" }),
  slider(Cam, "rotateSpeed", "Rotation speed", "Degrees per second.", 6, 0.5, 60, 0.5, "render", { group: "Rotation", fmt: "deg", showIf: is("autoRotate", true) }),
  select(Cam, "rotateAxis", "Rotation axis", "Spin around the vertical or horizontal axis.", "vertical", [["vertical", "Vertical"], ["horizontal", "Horizontal"]], "render", { group: "Rotation", showIf: is("autoRotate", true) }),
  slider(Cam, "rotateIdle", "Idle delay", "Seconds of inactivity before rotating.", 4, 0, 60, 1, "render", { group: "Rotation", fmt: "s", showIf: is("autoRotate", true) }),
  select(Cam, "reducedMotion", "Reduced motion", "Auto follows the operating system setting.", "auto", [["auto", "Follow system"], ["on", "Always reduce"], ["off", "Never reduce"]], "render", { group: "Motion", preset: false }),
  slider(Cam, "animSpeed", "Animation speed", "Global speed of all animations.", 1, 0.25, 3, 0.05, "render", { group: "Motion", fmt: "x" }),
  toggle(Cam, "introGrowth", "Grow on open", "Play a short growth animation from the stem when the view opens.", true, "render", { group: "Motion" }),
  slider(Cam, "introDuration", "Intro length", "Duration of the opening growth.", 2.6, 0.5, 10, 0.1, "render", { group: "Motion", fmt: "s", showIf: is("introGrowth", true) }),

  // ===================== F. Labels & hover =====================
  toggle(L, "labelsOn", "Labels", "Show text labels on the canvas.", true, "ui", { group: "Labels" }),
  toggle(L, "clusterLabels", "Group labels", "Name + count of each group at its centre.", true, "ui", { group: "Labels", showIf: is("labelsOn", true) }),
  slider(L, "hubLabels", "Hub labels", "How many of the most important notes are named.", 8, 0, 80, 1, "ui", { group: "Labels", fmt: "int", showIf: is("labelsOn", true) }),
  slider(L, "labelZoom", "Hub labels within", "Hub labels only appear when the camera is closer than this.", 5, 1, 20, 0.5, "ui", { group: "Labels", showIf: is("labelsOn", true) }),
  select(L, "labelFont", "Font", "Typeface of canvas labels.", "mono", [["ui", "Interface (Obsidian)"], ["mono", "Monospace"], ["serif", "Serif"], ["custom", "Custom…"]], "ui", { group: "Labels", showIf: is("labelsOn", true) }),
  text(L, "labelFontCustom", "Custom font", "Any installed font family.", "Inter", "ui", { group: "Labels", showIf: (s) => s.labelsOn && s.labelFont === "custom" }),
  slider(L, "labelSize", "Size", "Label text size.", 10, 7, 22, 0.5, "ui", { group: "Labels", fmt: "px", showIf: is("labelsOn", true) }),
  color(L, "labelColor", "Colour", "Label text colour.", "#cfd6e6", "ui", { group: "Labels", showIf: is("labelsOn", true) }),
  toggle(L, "labelOutline", "Outline", "Dark halo behind labels for contrast.", true, "ui", { group: "Labels", showIf: is("labelsOn", true) }),
  toggle(L, "labelCollide", "Avoid overlaps", "Hide labels that would overlap more important ones.", true, "ui", { group: "Labels", showIf: is("labelsOn", true) }),

  toggle(L, "hoverCard", "Hover card", "Small card with details about the hovered note.", true, "ui", { group: "Hover" }),
  { type: "checklist", section: L, key: "hoverFields", label: "Card fields", help: "What the hover card shows (the title is always shown).", default: ["folder", "tags", "modified", "links", "backlinks", "group"], options: HOVER_FIELDS, apply: "ui", group: "Hover", showIf: is("hoverCard", true) },
  slider(L, "hoverDelay", "Card delay", "Delay before the card appears.", 60, 0, 1000, 10, "ui", { group: "Hover", fmt: "ms", showIf: is("hoverCard", true) }),
  toggle(L, "hoverPreview", "Obsidian page preview", "Show Obsidian's native page preview (respects the Page preview core plugin; usually needs Ctrl).", true, "ui", { group: "Hover", preset: false }),
  slider(L, "hoverPreviewDelay", "Preview delay", "Delay before asking Obsidian for a preview.", 350, 0, 2000, 10, "ui", { group: "Hover", fmt: "ms", showIf: is("hoverPreview", true), preset: false }),

  // ===================== G. Filters & scope =====================
  toggle(F, "includeCanvas", "Canvas files", "Include .canvas files as notes.", false, "data", { group: "Include", preset: false }),
  toggle(F, "includeAttachments", "Attachments", "Images, PDFs and other linked files (placed in the stem).", false, "data", { group: "Include", preset: false }),
  toggle(F, "includeTags", "Tag nodes", "One node per tag, linked to its notes.", false, "data", { group: "Include", preset: false }),
  toggle(F, "includeFolders", "Folder nodes", "One node per folder, linked to its notes.", false, "data", { group: "Include", preset: false }),
  toggle(F, "includeUnresolved", "Unresolved links", "Links to notes that don't exist yet.", false, "data", { group: "Include", preset: false }),
  toggle(F, "hideOrphans", "Hide orphans", "Hide notes without any link.", false, "data", { group: "Include", preset: false }),
  slider(F, "minLinks", "Minimum links", "Hide notes with fewer links than this.", 0, 0, 10, 1, "data", { group: "Include", fmt: "int", preset: false }),
  list(F, "excludeFolders", "Exclude folders", "One folder per line.", [], "data", { group: "Exclude", preset: false, placeholder: "Templates\nArchive/Old" }),
  list(F, "excludeTags", "Exclude tags", "One tag per line (with or without #).", [], "data", { group: "Exclude", preset: false, placeholder: "#private" }),
  list(F, "excludeGlobs", "Exclude paths (glob)", "One glob per line, e.g. **/drafts/** or *.excalidraw.md.", [], "data", { group: "Exclude", preset: false }),
  list(F, "sensitiveTerms", "Sensitive file names", "Files whose name contains any of these words are skipped entirely.", ["password", "passwort", "secret", "geheim", "token", "apikey", "api-key", "credential", "private-key"], "data", { group: "Exclude", preset: false }),
  slider(F, "localDepth", "Local graph depth", "Link distance shown around the active note in local mode.", 2, 1, 5, 1, "data", { group: "Local graph", fmt: "int", preset: false }),
  select(F, "localShape", "Local graph shape", "Shape used in local mode.", "force", SHAPE_OPTS, "data", { group: "Local graph", preset: false }),
  text(F, "periodFrom", "Period from", "Only show notes dated on/after (YYYY-MM-DD). Applies to every view.", "", "state", { group: "Period", preset: false, placeholder: "2024-01-01" }),
  text(F, "periodTo", "Period to", "Only show notes dated on/before (YYYY-MM-DD).", "", "state", { group: "Period", preset: false, placeholder: "2025-12-31" }),

  // ===================== H. Time =====================
  select(T, "dateField", "Date field", "Which date defines a note's age and growth order.", "created", [["created", "File created"], ["modified", "File modified"], ["frontmatter", "Frontmatter key"]], "data", { group: "Dates", preset: false }),
  text(T, "dateKey", "Frontmatter date key", "Key holding a date (falls back to created).", "date", "data", { group: "Dates", preset: false, showIf: is("dateField", "frontmatter") }),
  select(T, "growthOrder", "Growth order", "Replay direction of the growth animation.", "oldest", [["oldest", "Oldest first"], ["newest", "Newest first"]], "style", { group: "Growth" }),
  slider(T, "growthDuration", "Replay length", "Duration of a full growth replay.", 14, 2, 120, 1, "render", { group: "Growth", fmt: "s" }),
  slider(T, "growthWindow", "Arrival smoothness", "How long each point takes to fly in.", 0.06, 0.005, 0.5, 0.005, "render", { group: "Growth", fmt: "pct" }),
  toggle(T, "heatOn", "Activity heat", "Recently edited notes glow brighter.", true, "state", { group: "Heat" }),
  slider(T, "heatDays", "Heat window", "Edits within this many days count as recent.", 14, 1, 120, 1, "state", { group: "Heat", fmt: "d", showIf: is("heatOn", true) }),
  slider(T, "heatIntensity", "Heat intensity", "How much brighter recent notes are.", 1.2, 0, 4, 0.05, "render", { group: "Heat", fmt: "x", showIf: is("heatOn", true) }),
  toggle(T, "heatPulse", "Heat pulse", "Recent notes pulse (keeps animating).", false, "render", { group: "Heat", showIf: is("heatOn", true) }),
  toggle(T, "fadeOn", "Fade untouched notes", "Notes not edited for a long time fade out.", false, "state", { group: "Ageing" }),
  slider(T, "fadeDays", "Fade after", "Days without edits before fading starts.", 365, 7, 2000, 1, "state", { group: "Ageing", fmt: "d", showIf: is("fadeOn", true) }),
  slider(T, "fadeAmount", "Fade amount", "How transparent old notes become.", 0.6, 0, 1, 0.01, "render", { group: "Ageing", fmt: "pct", showIf: is("fadeOn", true) }),
  toggle(T, "histogram", "Timeline histogram", "Notes per month at the bottom. Click or drag to filter the period.", true, "ui", { group: "Timeline" }),

  // ===================== I. Interaction =====================
  select(I, "clickAction", "Click", "Single click on a note.", "open", [["open", "Open note"], ["select", "Select"], ["focus", "Fly to note"]], "ui", { group: "Mouse", preset: false }),
  select(I, "dblClickAction", "Double-click", "Double click on a note.", "focus", [["focus", "Fly to note"], ["open", "Open note"], ["none", "Nothing"]], "ui", { group: "Mouse", preset: false }),
  select(I, "ctrlClickAction", "Ctrl / Cmd + click", "Modifier click on a note.", "tab", [["tab", "Open in new tab"], ["split", "Open to the right"], ["window", "Open in new window"], ["none", "Nothing"]], "ui", { group: "Mouse", preset: false }),
  select(I, "altClickAction", "Alt + click", "Alt click on a note.", "split", [["split", "Open to the right"], ["tab", "Open in new tab"], ["none", "Nothing"]], "ui", { group: "Mouse", preset: false }),
  select(I, "middleClickAction", "Middle click", "Middle mouse button on a note.", "tab", [["tab", "Open in new tab"], ["none", "Nothing"]], "ui", { group: "Mouse", preset: false }),
  toggle(I, "dragPin", "Drag to pin", "Dragging a note moves and pins it.", true, "ui", { group: "Mouse", preset: false }),
  select(I, "lassoMod", "Lasso modifier", "Hold this key and drag to lasso-select notes.", "shift", [["shift", "Shift"], ["alt", "Alt"], ["ctrl", "Ctrl"], ["off", "Off"]], "ui", { group: "Mouse", preset: false }),
  {
    type: "shortcuts",
    section: I,
    key: "shortcuts",
    label: "Keyboard shortcuts",
    help: "Keys while the graph is focused. Click a field and press a key.",
    default: { nextShape: " ", grow: "g", search: "/", cleanView: "h", settings: ",", legend: "l", resetCamera: "r", focusSelected: "f", shape1: "1", shape2: "2", shape3: "3", shape4: "4", shape5: "5", toggle2d: "t", clear: "Escape" },
    apply: "ui",
    group: "Keyboard",
    preset: false,
  },

  // ===================== J. Performance =====================
  select(Pf, "quality", "Quality", "Auto lowers quality when frames get slow.", "auto", [["auto", "Auto"], ["low", "Low"], ["medium", "Medium"], ["high", "High"], ["ultra", "Ultra"], ["custom", "Custom"]], "layout", { group: "Quality", preset: false }),
  slider(Pf, "maxPoints", "Max particles", "Upper limit of decorative particles.", 200000, 0, 500000, 5000, "layout", { group: "Quality", fmt: "int", showIf: is("quality", "custom"), preset: false }),
  slider(Pf, "dprCap", "Pixel ratio cap", "Limits render resolution on high-DPI screens.", 2, 0.5, 3, 0.25, "render", { group: "Quality", fmt: "x", showIf: is("quality", "custom"), preset: false }),
  toggle(Pf, "bloom", "Bloom", "Soft light bleeding around bright areas.", true, "render", { group: "Bloom" }),
  select(Pf, "bloomScale", "Bloom resolution", "Lower is faster.", "0.5", [["0.5", "Half"], ["0.25", "Quarter"]], "render", { group: "Bloom", showIf: is("bloom", true) }),
  slider(Pf, "bloomStrength", "Bloom strength", "Intensity of the bloom.", 0.8, 0, 3, 0.05, "render", { group: "Bloom", fmt: "x", showIf: is("bloom", true) }),
  slider(Pf, "bloomThreshold", "Bloom threshold", "Only brighter areas bloom.", 0.25, 0, 1, 0.01, "render", { group: "Bloom", showIf: is("bloom", true) }),
  select(Pf, "fpsCap", "Frame rate cap", "Maximum frames per second while animating.", "60", [["30", "30"], ["60", "60"], ["120", "120"], ["0", "Unlimited"]], "render", { group: "Rendering", preset: false }),
  toggle(Pf, "pauseUnfocused", "Pause when unfocused", "Stop animations while Obsidian is in the background.", true, "render", { group: "Rendering", preset: false }),
  toggle(Pf, "stats", "Stats overlay", "FPS, counts, wasm time and GPU memory estimate.", false, "ui", { group: "Diagnostics", preset: false }),

  // ===================== K. Data & privacy =====================
  toggle(D, "cacheLayout", "Cache layout", "Store computed positions in layout.json in the plugin folder for instant opening.", true, "render", { group: "Cache", preset: false }),
  text(D, "ollamaEndpoint", "Ollama endpoint", "Only contacted when similarity method is Ollama. Must be a local address.", "http://localhost:11434", "layout", { group: "Local embeddings", preset: false }),
  text(D, "ollamaModel", "Ollama model", "Embedding model name.", "nomic-embed-text", "layout", { group: "Local embeddings", preset: false }),
  slider(D, "exportScale", "PNG scale", "Resolution multiplier for PNG export.", 2, 1, 4, 1, "render", { group: "Export", fmt: "x", preset: false }),
  toggle(D, "exportTransparent", "Transparent PNG", "Export without the background.", false, "render", { group: "Export", preset: false }),
];

export const SCHEMA_BY_KEY: Record<string, SettingDef> = Object.fromEntries(SCHEMA.map((d) => [d.key, d]));

export const SETTINGS_VERSION = 1;

export function defaults(): Settings {
  const s: Settings = {};
  for (const d of SCHEMA) s[d.key] = structuredClone(d.default);
  return s;
}

/** Clamp / coerce one value to its definition. Returns undefined if unusable. */
export function coerce(def: SettingDef, v: unknown): unknown {
  switch (def.type) {
    case "slider": {
      const n = typeof v === "string" ? parseFloat(v) : (v as number);
      if (typeof n !== "number" || !isFinite(n)) return undefined;
      return Math.min(def.max, Math.max(def.min, n));
    }
    case "toggle":
      return typeof v === "boolean" ? v : undefined;
    case "select":
      return def.options.some((o) => o[0] === v) ? v : undefined;
    case "color":
      return typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v : undefined;
    case "text":
      return typeof v === "string" ? v.slice(0, 500) : undefined;
    case "list":
      return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 500) : undefined;
    case "checklist":
      return Array.isArray(v) ? v.filter((x) => def.options.some((o) => o[0] === x)) : undefined;
    case "palette":
      return Array.isArray(v) ? v.filter((x) => typeof x === "string" && /^#[0-9a-fA-F]{6}$/.test(x)).slice(0, 24) : undefined;
    case "rules":
      return Array.isArray(v)
        ? v
            .filter((r) => r && typeof r.pattern === "string" && typeof r.color === "string")
            .map((r) => ({
              type: ["folder", "tag", "property", "regex", "glob"].includes(r.type) ? r.type : "folder",
              pattern: String(r.pattern).slice(0, 300),
              color: /^#[0-9a-fA-F]{6}$/.test(r.color) ? r.color : "#ffffff",
              enabled: r.enabled !== false,
            }))
        : undefined;
    case "shortcuts":
      if (!v || typeof v !== "object") return undefined;
      return { ...(def.default as object), ...Object.fromEntries(Object.entries(v as object).filter(([, k]) => typeof k === "string")) };
  }
}

/** Validate a (possibly partial / foreign) object against the schema. Unknown keys are dropped. */
export function validate(raw: Record<string, unknown>, base: Settings = defaults()): Settings {
  const out: Settings = { ...base };
  for (const d of SCHEMA) {
    if (!(d.key in raw)) continue;
    const v = coerce(d, raw[d.key]);
    if (v !== undefined) out[d.key] = v;
  }
  return out;
}

/** Migrations from older stored versions. Each step mutates the raw object. */
const MIGRATIONS: Record<number, (raw: Record<string, unknown>) => void> = {
  // 0 -> 1: initial schema; nothing to rename yet. Future renames go here, e.g.
  // 1: (r) => { r.newKey = r.oldKey; delete r.oldKey; },
  0: () => {},
};

export function migrate(raw: Record<string, unknown>, from: number): Record<string, unknown> {
  const r = { ...raw };
  for (let v = from; v < SETTINGS_VERSION; v++) MIGRATIONS[v]?.(r);
  return r;
}

export function sectionDefaults(section: SectionId): Settings {
  const s: Settings = {};
  for (const d of SCHEMA) if (d.section === section) s[d.key] = structuredClone(d.default);
  return s;
}

export function presetKeys(): string[] {
  return SCHEMA.filter((d) => d.preset !== false).map((d) => d.key);
}
