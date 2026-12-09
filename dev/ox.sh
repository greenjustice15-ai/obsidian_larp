#!/usr/bin/env bash
# Runs an async JS snippet in the running Obsidian test vault with `v` (Synapse view),
# `e` (its engine) and `sleep(ms)` in scope; prints the JSON result.
#   dev/ox.sh 'return e.debugStats()'
O="${OBSIDIAN_CLI:-/c/Users/User/AppData/Local/Programs/Obsidian/Obsidian.com}"
V="vault=${SYNAPSE_VAULT_NAME:-obsidan_larp}"
"$O" eval "$V" code="(async()=>{const sleep=(ms)=>new Promise(r=>setTimeout(r,ms)); const v=app.workspace.getLeavesOfType('synapse-graph-view')[0]?.view; const e=v?.engine; try { const r=await (async()=>{ $1 })(); return JSON.stringify(r); } catch(err) { return 'ERR '+(err&&err.stack||err); } })()"
