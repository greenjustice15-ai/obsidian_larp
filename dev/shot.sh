#!/usr/bin/env bash
# Window screenshot for the README: runs optional JS (dev/ox.sh scope), waits, captures the
# Obsidian window and writes docs/screenshots/<name>.jpg (1600 px wide, JPEG q86).
#   SYNAPSE_VAULT_NAME=Synapse-Demo dev/shot.sh galaxy "e.applyPresetById('nebula-galaxy')" 6
O="${OBSIDIAN_CLI:-/c/Users/User/AppData/Local/Programs/Obsidian/Obsidian.com}"
V="vault=${SYNAPSE_VAULT_NAME:-obsidan_larp}"
D="$(cd "$(dirname "$0")/.." && pwd -W)"
TMP="$D/dev/out/shot-raw.png"; OUT="$D/docs/screenshots/$1.jpg"
mkdir -p "$D/dev/out" "$D/docs/screenshots"
[ -n "$2" ] && "$(dirname "$0")/ox.sh" "$2; return 1" >/dev/null
sleep "${3:-5}"
"$O" "$V" dev:screenshot path="$TMP" >/dev/null
"$O" "$V" eval code="(()=>{const {nativeImage}=require('electron'); const im=nativeImage.createFromPath('$TMP'); const r=im.resize({width:1600, quality:'best'}); require('fs').writeFileSync('$OUT', r.toJPEG(86)); return JSON.stringify(r.getSize())})()"
