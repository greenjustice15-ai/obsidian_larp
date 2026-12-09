# Synapse

A GPU-rendered point-cloud graph view for Obsidian. Your notes become a glowing cloud of
particles shaped like a brain, a ringed sphere, a galaxy, a force graph or nested folder
shells, and you can morph between them, replay how the vault grew, search, filter and
customise nearly everything.

- Layout core in **Rust → WebAssembly**, running in a worker so the UI never blocks.
- Hand-written **WebGL2** renderer; draws only when something changes (0 fps when idle).
- **No UI framework.** Plain DOM, built with `createEl`/`createDiv`.
- Desktop only (`isDesktopOnly: true`).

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
| Presets | Built-in looks (e.g. "Cortex": dark round cloud coloured by folder, white hub labels), plus your own |
| Obsidian theme (optional, off by default) | Folder pills in the file explorer, tag pills, accent links and headings, `[!hub]` / `[!insight]` callouts, task states `[/] [!] [>] [?] [l]`, in the graph's colours |
| PNG export | 1×–4× scale, optional transparent background |
| Settings | ~250 options in 13 sections, live in the in-view drawer and in Obsidian's settings tab (incl. folder / tag colour editors and toolbar order) |

### Commands

- Open graph, open local graph, switch global / local
- Recalculate layout, switch shape, apply preset
- Toggle growth replay, time-lapse, labels, focus mode
- Bookmark current view, history back / forward
- Camera: move, rotate, zoom, fit, toggle drag-to-pan
- Export PNG
- Toggle Obsidian theme styling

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
| `main.js` | 209.9 KB raw (70.0 KB gzip) | ≤ 220 KB raw |

Weaker GPUs were not measured. The "Auto" quality level lowers resolution and point count
when frames take clearly longer than the frame-rate cap allows (> 21 ms at 60 fps).

## Building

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

To install, copy `build/main.js`, `manifest.json`, `plugin/src/styles.css` and
`build/synapse_core.wasm` into `<vault>/.obsidian/plugins/synapse-graph/`.
`node scripts/build.mjs --deploy` does this for the development vault next to this folder.

`npm run gen-vault` writes a deterministic test vault: 1 500 notes plus MOCs, and two decoy
files with sensitive names.

## Design notes and deviations

- **Raw WASM ABI instead of wasm-bindgen.** The core exports a small `sy_*` C-style API and
  the TypeScript side copies typed arrays in and out. This keeps the wasm small and the
  build free of extra tooling.
- **Picking and search run in TypeScript, not in the core.** Both need the current
  (animated) screen positions and the note metadata, which live on the JS side anyway.
  Moving them into wasm would add copies without making anything faster at these sizes.
- **No inline base64 fallback for the wasm.** It is loaded from the plugin folder with
  `adapter.readBinary`. Inlining would add about 245 KB to `main.js`.
- **`main.js` budget raised from 120 KB to 200 KB**, with the owner's approval. The renderer,
  the settings schema and the drawer UI do not fit into 120 KB minified.
- Text similarity uses an approximate kNN (the strongest 24 query terms per note, posting
  lists capped at 320 entries) to keep large vaults fast.

## License

MIT, see [LICENSE](LICENSE).
