#!/usr/bin/env bash
set -eu
pkg=$1
mkdir -p "${RUNNER_TEMP:-/tmp}"
scratch=$(mktemp -d "${RUNNER_TEMP:-/tmp}/instant-tex-deb.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
root=$scratch/payload; mkdir -p "$root" "$scratch/home/.config"
dpkg-deb -x "$pkg" "$root"
bin=$(find "$root/usr/bin" -maxdepth 1 -type f -executable | head -1)
test -n "$bin"
# --version exits before creating a GUI or loading the personal workspace.
out=$(HOME="$scratch/home" XDG_CONFIG_HOME="$scratch/home/.config" "$bin" --version)
printf '%s\n' "$out"; case "$out" in 'Instant TeX 1.1.1'*) ;; *) exit 1;; esac
if find "$root" \( -iname codex -o -iname tectonic -o -iname "*.gguf" \) -print -quit | grep -q .; then
  echo "Unexpected external tool or model in the installer" >&2
  exit 1
fi
test -n "$(find "$root" -name UI-COMPONENT-LICENSES.txt -print -quit)"
test ! -e "$scratch/home/.config/InstantTeX/workspace.json"
