// Bundles the worker (inlined as a string), the plugin, the dev harness and the bench runner.
//   node scripts/build.mjs            -> build/main.js + styles.css + manifest.json
//   node scripts/build.mjs --deploy   -> also copies into the test vault's plugin folder
//   node scripts/build.mjs --serve    -> dev harness on http://localhost:5173 (watch)
//   node scripts/build.mjs --bench-only
import * as esbuild from "esbuild";
import { copyFileSync, mkdirSync, existsSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const args = new Set(process.argv.slice(2));
const out = join(root, "build");
mkdirSync(out, { recursive: true });
const vault = process.env.SYNAPSE_VAULT ?? resolve(root, "..", "obsidan_larp");
const pluginDir = join(vault, ".obsidian", "plugins", "synapse-graph");

// GLSL is embedded as text: strip comments and redundant whitespace (keeps //@ stage markers
// and preprocessor lines intact).
const glslMin = {
  name: "glsl-min",
  setup(b) {
    b.onLoad({ filter: /\.glsl$/ }, async (a) => {
      const { readFileSync } = await import("node:fs");
      const src = readFileSync(a.path, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .split("\n")
        .map((l) => (l.trim().startsWith("//@") ? l.trim() : l.replace(/\/\/.*$/, "").trim()))
        .filter(Boolean)
        .map((l) => (l.startsWith("#") || l.startsWith("//@") ? "\n" + l + "\n" : l.replace(/\s*([=+\-*/<>!&|,;:?(){}[\]])\s*/g, "$1") + " "))
        .join("")
        .replace(/\n+/g, "\n")
        .trim();
      return { contents: `export default ${JSON.stringify(src)};`, loader: "js" };
    });
  },
};

const common = {
  bundle: true,
  target: "es2022",
  plugins: [glslMin],
  logLevel: "warning",
  legalComments: "none",
  charset: "utf8",
};

async function workerSource(minify) {
  const r = await esbuild.build({
    ...common,
    entryPoints: [join(root, "plugin/src/engine/worker.ts")],
    format: "iife",
    minify,
    write: false,
  });
  return r.outputFiles[0].text;
}

if (args.has("--bench-only")) {
  await esbuild.build({ ...common, entryPoints: [join(root, "dev/bench-core.ts")], format: "esm", platform: "node", outfile: join(root, "dev/out/bench-core.mjs") });
  process.exit(0);
}

if (args.has("--serve")) {
  const worker = await workerSource(false);
  mkdirSync(join(root, "dev/out"), { recursive: true });
  copyFileSync(join(out, "synapse_core.wasm"), join(root, "dev/out/synapse_core.wasm"));
  copyFileSync(join(root, "plugin/src/styles.css"), join(root, "dev/out/styles.css"));
  const ctx = await esbuild.context({
    ...common,
    entryPoints: [join(root, "dev/harness.ts")],
    format: "iife",
    sourcemap: true,
    outfile: join(root, "dev/out/harness.js"),
    define: { __SYNAPSE_WORKER__: JSON.stringify(worker) },
  });
  await ctx.watch();
  const { port } = await ctx.serve({ servedir: join(root, "dev"), port: 5173 });
  console.log(`harness: http://localhost:${port}/harness.html`);
} else {
  const worker = await workerSource(true);
  await esbuild.build({
    ...common,
    entryPoints: [join(root, "plugin/src/obsidian/main.ts")],
    format: "cjs",
    platform: "browser",
    minify: true,
    outfile: join(out, "main.js"),
    external: ["obsidian", "electron", "@codemirror/*", "@lezer/*"],
    define: { __SYNAPSE_WORKER__: JSON.stringify(worker) },
  });
  copyFileSync(join(root, "plugin/src/styles.css"), join(out, "styles.css"));
  copyFileSync(join(root, "manifest.json"), join(out, "manifest.json"));
  console.log("built build/main.js");
  if (args.has("--deploy")) {
    mkdirSync(pluginDir, { recursive: true });
    for (const f of ["main.js", "manifest.json", "styles.css", "synapse_core.wasm"]) {
      if (existsSync(join(out, f))) copyFileSync(join(out, f), join(pluginDir, f));
    }
    // hot-reload marker for the "Hot Reload" community plugin (harmless otherwise)
    writeFileSync(join(pluginDir, ".hotreload"), "");
    console.log(`deployed to ${pluginDir}`);
  }
}
