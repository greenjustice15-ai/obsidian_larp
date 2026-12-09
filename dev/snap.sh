#!/usr/bin/env bash
# Renders the current Synapse view via the engine's own PNG export (independent of window
# repaint/occlusion) after running optional JS, and writes dev/out/shots/<name>.png.
#   dev/snap.sh <name> ["await e.setShape('galaxy'); tick(3)"]
# tick(sec) advances the engine by hand-fed 60 fps frames: an occluded Obsidian window gets
# no requestAnimationFrame callbacks, so wall-clock waiting would not animate anything.
O="${OBSIDIAN_CLI:-/c/Users/User/AppData/Local/Programs/Obsidian/Obsidian.com}"
V="vault=${SYNAPSE_VAULT_NAME:-obsidan_larp}"
OUT="$(cd "$(dirname "$0")" && pwd -W)/out/shots/$1.png"
JS="${2:-}"
"$O" "$V" eval code="(async()=>{const wait=(ms)=>new Promise(r=>setTimeout(r,ms)); const v=app.workspace.getLeavesOfType('synapse-graph-view')[0].view; const e=v.engine; let T=performance.now()+1e5; const tick=(sec)=>{for(let i=0;i<sec*60;i++){T+=1000/60; e.frame(T)}}; $JS; const h=e.host; const orig=h.savePng; let bytes=0; h.savePng=async(b)=>{const buf=Buffer.from(await b.arrayBuffer()); bytes=buf.length; require('fs').writeFileSync('${OUT//\/\\}', buf)}; try{ await e.exportPng(1,false) } finally { h.savePng=orig } return JSON.stringify({shape:e.curShape, bytes, stats:e.debugStats()})})()"
