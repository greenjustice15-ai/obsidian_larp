#!/usr/bin/env bash
# Runs dev/gpu-bench.js inside the running Obsidian (synthetic 20k graph, vault untouched).
O="${OBSIDIAN_CLI:-/c/Users/User/AppData/Local/Programs/Obsidian/Obsidian.com}"
"$O" eval "vault=${SYNAPSE_VAULT_NAME:-obsidan_larp}" code="$(cat "$(dirname "$0")/gpu-bench.js")"
