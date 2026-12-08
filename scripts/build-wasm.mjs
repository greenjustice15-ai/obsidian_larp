// Build the Rust core to wasm32 and shrink it with wasm-opt -Oz.
import { execFileSync } from "node:child_process";
import { mkdirSync, copyFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const cargoBin = join(homedir(), ".cargo", "bin");
const env = { ...process.env, PATH: `${cargoBin}${process.platform === "win32" ? ";" : ":"}${process.env.PATH}` };

execFileSync("cargo", ["build", "--release", "--target", "wasm32-unknown-unknown", "--manifest-path", join(root, "core", "Cargo.toml")], {
  stdio: "inherit",
  env,
  shell: process.platform === "win32",
});

const raw = join(root, "core", "target", "wasm32-unknown-unknown", "release", "synapse_core.wasm");
mkdirSync(join(root, "build"), { recursive: true });
const out = join(root, "build", "synapse_core.wasm");
const wasmOpt = join(root, "node_modules", ".bin", process.platform === "win32" ? "wasm-opt.cmd" : "wasm-opt");
if (existsSync(wasmOpt)) {
  execFileSync(wasmOpt, ["-Oz", "--strip-debug", "--strip-producers", "--enable-bulk-memory", "--enable-nontrapping-float-to-int", "--enable-sign-ext", "--enable-mutable-globals", raw, "-o", out], {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
} else {
  console.warn("wasm-opt not found, copying unoptimised wasm");
  copyFileSync(raw, out);
}
console.log(`wasm: ${statSync(raw).size} B raw -> ${statSync(out).size} B optimised`);
