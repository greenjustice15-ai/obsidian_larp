// Fails (exit 1) when the shipped files exceed the size budget.
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const budget = [
  { file: "build/synapse_core.wasm", gzipMax: 300 * 1024 },
  // Raised from 120 KB with the owner's approval (2026-12-05): full settings schema + help texts.
  // Raised to 220 KB with the owner's approval (2026-12-09): UI overhaul (toolbar, camera pad,
  // focus mode, bookmarks, history, time-lapse video, Obsidian theme styling).
  { file: "build/main.js", rawMax: 220 * 1024 },
];
let ok = true;
for (const b of budget) {
  const buf = readFileSync(join(root, b.file));
  const gz = gzipSync(buf, { level: 9 }).length;
  const line = `${b.file}: ${(buf.length / 1024).toFixed(1)} KB raw, ${(gz / 1024).toFixed(1)} KB gzip`;
  if ((b.gzipMax && gz > b.gzipMax) || (b.rawMax && buf.length > b.rawMax)) {
    console.error(`SIZE BUDGET EXCEEDED  ${line}  (limit ${b.gzipMax ? (b.gzipMax / 1024) + " KB gzip" : (b.rawMax / 1024) + " KB raw"})`);
    ok = false;
  } else {
    console.log(`ok  ${line}`);
  }
}
process.exit(ok ? 0 : 1);
