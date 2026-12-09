#!/usr/bin/env bash
# Runs dev/gpu-bench.js inside the running Obsidian (synthetic graph, vault untouched).
#   dev/gpu-bench.sh [nodes=20000] [labels=0|1]
O="${OBSIDIAN_CLI:-/c/Users/User/AppData/Local/Programs/Obsidian/Obsidian.com}"
"$O" eval "vault=${SYNAPSE_VAULT_NAME:-obsidan_larp}" code="globalThis.__syBench={n:${1:-20000},labels:${2:-0}===1}; eval(require('fs').readFileSync('$(cd "$(dirname "$0")" && pwd -W)/gpu-bench.js','utf8'))"
# (the script is loaded from disk: the CLI cuts long code arguments)
