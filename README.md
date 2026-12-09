<p align="center">
  <img src="docs/screenshots/banner.jpg" alt="Synapse rendering a 1 500-note vault as a glowing point-cloud brain" width="100%">
</p>

<h1 align="center">Synapse</h1>

<p align="center">
  <b>A GPU-rendered point-cloud graph view for Obsidian.</b><br>
  Your notes become a glowing cloud of particles shaped like a brain, a sphere, a galaxy or a force graph.<br>
  Morph between shapes, replay how your vault grew, fly to any note, and customise nearly everything.
</p>

<p align="center">
  <img alt="Obsidian 1.4+" src="https://img.shields.io/badge/Obsidian-1.4%2B-7c3aed?logo=obsidian&logoColor=white">
  <img alt="Desktop only" src="https://img.shields.io/badge/platform-desktop-2b2d42">
  <img alt="Rust + WebAssembly" src="https://img.shields.io/badge/core-Rust%20%E2%86%92%20WASM-b7410e?logo=rust&logoColor=white">
  <img alt="WebGL2" src="https://img.shields.io/badge/renderer-WebGL2-990000?logo=webgl&logoColor=white">
  <img alt="No network" src="https://img.shields.io/badge/network-none-2a9d8f">
  <img alt="MIT license" src="https://img.shields.io/badge/license-MIT-blue">
</p>

<p align="center">
  <a href="#installation">Installation</a> ·
  <a href="#gallery">Gallery</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="#features">Features</a> ·
  <a href="#privacy">Privacy</a> ·
  <a href="#performance-measured">Performance</a> ·
  <a href="#building-from-source">Building</a>
</p>

---

<p align="center">
  <img src="docs/screenshots/hero-brain.jpg" alt="Synapse view with the fly-to search, Global/Local switch, legend, toolbar, timeline and camera pad" width="100%">
</p>

## Why Synapse

- **Fast on big vaults.** 20 000 notes render in about 4 ms per frame. The layout runs in a
  Rust/WebAssembly worker, so the UI never blocks.
- **Pretty by default.** Bloom, glow, particle dust, label collision avoidance and smooth,
  staggered morphs between six shapes.
- **Nothing leaves your machine.** No telemetry, no network requests, and your notes are
  never modified.
- **Yours to tune.** About 250 settings, live in a drawer next to the graph, plus presets you
  can save, export and share.

## Installation

Synapse is desktop only (Windows, macOS, Linux). It is not in the Obsidian community store
yet, so pick one of these ways.

### Option 1: one command (recommended)

Open **PowerShell** (Windows: Start menu → type *PowerShell*) and paste:

```powershell
irm https://raw.githubusercontent.com/greenjustice15-ai/obsidian_larp/main/install.ps1 | iex
```

The installer:

1. lists the Obsidian vaults on your computer and asks which one to use;
2. downloads the latest release (`main.js`, `manifest.json`, `styles.css`, `synapse_core.wasm`);
3. copies them to `<vault>/.obsidian/plugins/synapse-graph/` and enables the plugin.

Then restart Obsidian (or run *Reload app without saving* from the command palette). If
Obsidian shows **Restricted mode**, turn it off under *Settings → Community plugins*.

Run the same command again to **update**. Your Synapse settings (`data.json`) are kept.

<details>
<summary>Installer options</summary>

```powershell
# Install into a specific vault without the prompt
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/greenjustice15-ai/obsidian_larp/main/install.ps1))) -Vault "D:\Notes"

# A specific version instead of the latest
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/greenjustice15-ai/obsidian_larp/main/install.ps1))) -Version v0.1.0

# From a local build folder or zip (no download), e.g. after `npm run build`
.\install.ps1 -Source .\build
```

- `irm … | iex` works even when running `.ps1` files is disabled by the execution policy.
  To run the file directly use `powershell -ExecutionPolicy Bypass -File .\install.ps1`.
- On macOS / Linux install [PowerShell](https://learn.microsoft.com/powershell/scripting/install/installing-powershell)
  (`pwsh`) first, or use option 2.
- For a private fork, pass `-Repo owner/name` and set `$env:GITHUB_TOKEN` to a token that can read it
  before running the installer.
- The script only writes into the plugin folder and `community-plugins.json`. It never
  touches your notes.

</details>

### Option 2: manual

1. Download `synapse-graph.zip` from the [latest release](https://github.com/greenjustice15-ai/obsidian_larp/releases/latest).
2. Unzip it into `<your vault>/.obsidian/plugins/` so that you get
   `.obsidian/plugins/synapse-graph/main.js` (plus `manifest.json`, `styles.css`, `synapse_core.wasm`).
3. In Obsidian: *Settings → Community plugins* → reload the list → enable **Synapse**.

> All four files are required. Without `synapse_core.wasm` the view cannot compute a layout.

### Option 3: from source

See [Building from source](#building-from-source).

## Gallery

| | |
|---|---|
| ![Cortex preset: dense round cloud coloured by folder with white hub labels](docs/screenshots/cortex.jpg) | ![Galaxy preset: spiral disc in pink and cyan](docs/screenshots/galaxy.jpg) |
| **Cortex.** A dense, round cloud coloured by folder, thin links, white hub labels. | **Nebula galaxy.** Notes spread over a spiral disc. |
| ![Ocean sphere preset with orbit rings and folder satellites](docs/screenshots/sphere.jpg) | ![Force graph shape](docs/screenshots/force.jpg) |
| **Ocean sphere.** Rings and satellites for top folders and bookmarks. | **Force graph.** The classic link layout, as a particle cloud. |
| ![Lava brain preset in red and orange](docs/screenshots/lava.jpg) | ![Blueprint preset: light background, outlined nodes, folder clusters](docs/screenshots/blueprint.jpg) |
| **Lava brain.** Warm palette on black. | **Blueprint.** Light, technical look with folder shells. |
| ![Local graph around one note](docs/screenshots/local.jpg) | ![Growth replay with the timeline playhead in the middle](docs/screenshots/growth.jpg) |
| **Local graph.** The neighbourhood of the selected note. | **Growth replay.** Scrub through the timeline and watch the vault grow; record it as a WebM video. |

<p align="center">
  <img src="docs/screenshots/settings.jpg" alt="The settings drawer next to the graph, with presets and the Shape & layout section" width="100%"><br>
  <sub>The settings drawer: every change is live. Presets at the top, then 13 sections with a filter.</sub>
</p>

The screenshots show a synthetic demo vault (1 500 notes) made with `npm run gen-vault`.

## Getting started

Open Synapse with the **brain icon** in the left ribbon or the command **Synapse: Open graph**.

### The screen

| Area | What it does |
|---|---|
| **Fly to note…** (top left) | Fuzzy search. Pick a note and the camera flies to it. |
| **Global / Local** | Whole vault, or only the neighbourhood of the selected (or active) note. |
| **Key** (legend) | Colours by folder, tag or cluster, with note counts. Click an entry to isolate that group. |
| **Toolbar** (top right) | Labels · Focus mode · Activity heat · Time-lapse · Bookmarks · History · Shape · Settings. Order and visibility are configurable. |
| **Timeline** (bottom) | Notes per month. Play, reverse, change speed, record video, drag to brush a date range (double-click clears it). |
| **Camera pad** (bottom right) | Move, rotate, zoom, fit, drag-to-pan. Hold a button to keep moving. |

### Mouse

- **Drag** rotates (or pans with drag-to-pan on), **wheel** zooms.
- **Click** a note to select it, **double-click** to fly to it.
- **Ctrl/Cmd + click** opens the note in a new tab, **Alt + click** to the right, **middle click** in a new tab.
- **Shift + drag** lasso-selects notes. **Drag a note** to move and pin it.
- **Right-click** opens a context menu; hovering shows a card and Obsidian's page preview.

### Keyboard (while the graph has focus, all rebindable)

| Key | Action | Key | Action |
|---|---|---|---|
| `Space` | next shape | `1`–`6` | brain, sphere, galaxy, force, shells, cloud |
| `/` | search | `g` | growth replay |
| `n` | label mode | `c` | focus mode |
| `f` | fly to selection | `r` | reset camera |
| `0` | fit all | `t` | 2D / 3D |
| `Arrows` | move | `q` / `e` | rotate |
| `+` / `-` | zoom | `m` | drag-to-pan |
| `b` | bookmark view | `[` / `]` | history back / forward |
| `l` | legend | `h` | clean view (hide UI) |
| `,` | settings | `Esc` | clear selection |

### Search syntax

Plain text matches titles. Prefixes narrow it down and can be combined:
`tag:project`, `path:Work/`, `prop:status=done`, `date:2025-03`.

## Features

| | |
|---|---|
| Shapes | Brain, sphere (rings + satellites for bookmarks and top folders), galaxy, force graph, folder shells, round cloud, with animated morphing |
| Clustering | Louvain communities on links, optionally blended with TF-IDF text similarity or local Ollama embeddings |
| Growth replay & time-lapse | Timeline by creation date, modified date or a frontmatter date; the time-lapse can be recorded as a WebM video |
| Search | Free text plus `tag:`, `path:`, `prop:key=value`, `date:` prefixes; "Fly to note…" fuzzy search in the toolbar |
| Toolbar | Global / Local switch and icon buttons (labels, focus, heat, time-lapse, bookmarks, history, shape, legend, PNG, 2D/3D, settings); order and visibility in the settings |
| Camera pad | Move, rotate, zoom, fit and drag-to-pan, with hold-to-repeat; the same actions on keys |
| Local graph | Neighbourhood of the active (or selected) note, follows the open file |
| Focus mode | Dims everything outside the neighbourhood (1–3 link steps) of the hovered or selected note |
| Hubs & labels | Hubs = top N or above a link threshold; glow only on hubs; labels never / hubs / by zoom / always, centred or to the right, with overlap avoidance |
| Bookmarks & history | Saved views (camera + shape) and notes; back / forward through visited notes, including notes opened in Obsidian |
| Legend, hover card, context menu, page preview on hover | |
| Presets | Cortex, Brain void, Lava brain, Ocean sphere, Nebula galaxy, Mono minimal, Blueprint, plus your own (save, export, import) |
| Obsidian theme (optional, off by default) | Folder pills in the file explorer, tag pills, accent links and headings, `[!hub]` / `[!insight]` callouts, task states `[/] [!] [>] [?] [l]`, in the graph's colours |
| PNG export | 1×–4× scale, optional transparent background |
| Settings | ~250 options in 13 sections, live in the in-view drawer and in Obsidian's settings tab (incl. folder / tag colour editors and toolbar order) |
| Quality | Fps cap, pause when unfocused, and an "Auto" level that lowers resolution and point count only when frames are really too slow |

### Commands

- Open graph, open local graph, switch global / local
- Recalculate layout, switch shape, apply preset
- Toggle growth replay, time-lapse, labels, focus mode
- Bookmark current view, history back / forward
- Camera: move, rotate, zoom, fit, toggle drag-to-pan
- Export PNG
- Toggle Obsidian theme styling

## Privacy

**This plugin makes no network requests unless "Ollama embeddings" is selected as the
similarity method, and then only to a localhost address.** It sends no telemetry. Note text
never leaves your machine.

- It **never modifies your notes.** The only files it writes are `data.json` (settings) and
  `layout.json` (layout cache) in its own plugin folder. PNG export is a normal browser
  download and is not written into the vault.
- Files whose name contains a sensitive term are skipped entirely. The default terms are
  `password`, `passwort`, `secret`, `geheim`, `token`, `apikey`, `api-key`, `credential` and
  `private-key`; you can edit the list under *Settings → Data → Exclude*.
  The match is a plain substring, so `geheim` also skips notes named "Geheimnis…". That is
  deliberately conservative: remove the term if you don't want this.
- Vault-derived strings are never inserted as HTML.

## Performance (measured)

Measured on Windows 11 with an RTX 5070 and Node 24. Reproduce with `npm run bench` (core)
and `dev/gpu-bench.sh` (GPU, inside a running Obsidian).

| | Result | Budget |
|---|---|---|
| Cold layout, 8 000 notes, core only, text similarity on (base pipeline + brain) | 1.9 s | < 3 s |
| Incremental update after a vault edit (1 500 notes, in Obsidian): changed link / new note | 16 ms / 46 ms | < 50 ms |
| Frame time at 20 000 nodes / 160 000 points / 60 000 edges, 1920×1080 (CPU + GPU, synced with `gl.finish` + 1-pixel `readPixels`) | median 4.3 ms, p95 5.4 ms | 16.7 ms (60 fps) |
| Frame time at 5 000 nodes / 40 000 points / 15 000 edges with labels on (~60 labels), 1920×1080 | median 2.9 ms, p95 4.7 ms (labels ≈ 1.5 ms of it) | 16.7 ms (60 fps) |
| Live frame rate, same graph, camera rotating, 144 Hz display | 60 fps with the default 60 fps cap, 142 fps uncapped | 60 fps |
| Idle | 0 frames | 0 fps |
| `synapse_core.wasm` | 74.1 KB gzip | ≤ 300 KB gzip |
| `main.js` | 210.1 KB raw (70.0 KB gzip) | ≤ 220 KB raw |

Weaker GPUs were not measured. The "Auto" quality level lowers resolution and point count
when frames take clearly longer than the frame-rate cap allows (> 21 ms at 60 fps).

## Troubleshooting

| Problem | Fix |
|---|---|
| Synapse is not in the plugin list | Check that `.obsidian/plugins/synapse-graph/manifest.json` exists, then reload the list under *Community plugins*. |
| "Restricted mode" | *Settings → Community plugins → Turn on community plugins*. |
| The view stays empty or shows a wasm error | `synapse_core.wasm` is missing from the plugin folder. Reinstall with the installer or the zip. |
| `install.ps1 cannot be loaded because running scripts is disabled` | Use the `irm … \| iex` one-liner, or `powershell -ExecutionPolicy Bypass -File .\install.ps1`. |
| Installer: "Download failed … 404" | The version you asked for has no release, or a private fork is missing `$env:GITHUB_TOKEN`. |
| Low frame rate | Lower *Quality* in the settings drawer, or leave it on *Auto*. Turning labels off saves about 1.5 ms per frame. |

## Building from source

Requirements: Node 20+ and Rust (stable) with the `wasm32-unknown-unknown` target.

```sh
rustup target add wasm32-unknown-unknown
npm install
npm run build     # wasm + main.js + size gate
npm test          # cargo tests of the core
npm run lint      # TypeScript type check
npm run bench     # core benchmark on synthetic vaults
npm run dev       # browser harness on http://localhost:5173/harness.html (synthetic data)
```

Install the build into a vault with `.\install.ps1 -Source .\build`, or copy `build/main.js`,
`build/manifest.json`, `build/styles.css` and `build/synapse_core.wasm` into
`<vault>/.obsidian/plugins/synapse-graph/`. `node scripts/build.mjs --deploy` does this for the
development vault next to this folder.

`npm run gen-vault` writes a deterministic test vault: 1 500 notes plus MOCs, and two decoy
files with sensitive names.

### Releasing

Bump `version` in `manifest.json` and `package.json`, commit, then push a matching tag:

```sh
git tag v0.1.1
git push origin v0.1.1
```

The `release` workflow builds the plugin on GitHub Actions and publishes a release with
`synapse-graph.zip`, the four plugin files and `install.ps1`. The installer always fetches the
latest release.

## Design notes and deviations

- **Raw WASM ABI instead of wasm-bindgen.** The core exports a small `sy_*` C-style API and
  the TypeScript side copies typed arrays in and out. This keeps the wasm small and the
  build free of extra tooling.
- **Picking and search run in TypeScript, not in the core.** Both need the current
  (animated) screen positions and the note metadata, which live on the JS side anyway.
  Moving them into wasm would add copies without making anything faster at these sizes.
- **No inline base64 fallback for the wasm.** It is loaded from the plugin folder with
  `adapter.readBinary`. Inlining would add about 245 KB to `main.js`. This is also why the
  plugin ships four files instead of the usual three.
- **`main.js` budget raised from 120 KB to 200 KB, later to 220 KB**, with the owner's
  approval. The renderer, the settings schema and the drawer UI do not fit into 120 KB
  minified.
- Text similarity uses an approximate kNN (the strongest 24 query terms per note, posting
  lists capped at 320 entries) to keep large vaults fast.

## License

MIT, see [LICENSE](LICENSE).
