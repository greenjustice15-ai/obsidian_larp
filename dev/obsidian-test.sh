#!/usr/bin/env bash
# Reloads the deployed plugin in the running Obsidian test vault, reopens the graph,
# prints engine stats + captured errors and writes a screenshot.
#   dev/obsidian-test.sh <shot-name> [js to run after load]
set -e
O="${OBSIDIAN_CLI:-/c/Users/User/AppData/Local/Programs/Obsidian/Obsidian.com}"
V="vault=${SYNAPSE_VAULT_NAME:-obsidan_larp}"
SHOT="$(cd "$(dirname "$0")" && pwd -W)/out/shots/$1.png"
EXTRA="${2:-0}"
"$O" plugin:reload id=synapse-graph "$V" >/dev/null
sleep 2
"$O" eval "$V" code="(async()=>{app.workspace.getLeavesOfType('synapse-graph-view').forEach(l=>l.detach()); await app.commands.executeCommandById('synapse-graph:open-graph'); await new Promise(r=>setTimeout(r,9000)); const v=app.workspace.getLeavesOfType('synapse-graph-view')[0].view; const x=await (async()=>{ $EXTRA })(); await new Promise(r=>setTimeout(r,2500)); return JSON.stringify({msg:v.contentEl.querySelector('.sy-message')?.textContent, stats:v.engine&&v.engine.debugStats(), extra:x})})()"
"$O" dev:console "$V" 2>&1 | grep -E "\[(ERROR|WARN)" | tail -5 || true
"$O" dev:screenshot path="$SHOT" "$V"
