#!/usr/bin/env bash
# Staged local install helper for trackwell0.dispatch v0.1.0.
# Default is a dry run. This repository never ran this script.
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source_dir="$repo_root/plugin"
config_root="${XDG_CONFIG_HOME:-$HOME/.config}"
install_dir="$config_root/omarchy/plugins/trackwell0.dispatch"

if [[ ! -f "$source_dir/manifest.json" ]]; then
  echo "missing plugin/manifest.json" >&2
  exit 1
fi

if [[ "${1:-}" != "--confirm" ]]; then
  cat <<EOF
Dry run — no files changed.

Review before installing:
  source: $source_dir
  target: $install_dir

To install after owner approval:
  1. mkdir -p "$(dirname "$install_dir")"
  2. cp -a "$source_dir" "$install_dir"
  3. omarchy plugin enable trackwell0.dispatch

After updating an already-loaded plugin, restart the shell:
  omarchy restart shell

Candidate keybind: SUPER+SHIFT+T. Verify it is free before binding.
EOF
  exit 0
fi

mkdir -p "$(dirname "$install_dir")"
if [[ -e "$install_dir" ]]; then
  echo "refusing to overwrite existing plugin: $install_dir" >&2
  exit 1
fi
cp -a "$source_dir" "$install_dir"
echo "installed $install_dir"
echo "Run: omarchy plugin enable trackwell0.dispatch"
echo "After updating an already-loaded plugin: omarchy restart shell"
