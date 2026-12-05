#!/bin/sh
# Puts the vAmigaHook emulator into a folder (default public/emu), so the
# test pages can load it from their own site: static files from the fork's
# source, the built ones (page, JS, WebAssembly) from its published site.
# Used by CI and by `npm run emu` for local work.
set -e
dest="${1:-public/emu}"
tmp="$(mktemp -d)"
git clone --quiet --depth 1 https://github.com/StefanHQ/vAmigaHook.git "$tmp/src"
mkdir -p "$dest"
cp -r "$tmp/src/js" "$tmp/src/css" "$tmp/src/img" "$tmp/src/roms" "$tmp/src/sounds" "$dest/"
cp "$tmp/src/manifest.json" "$dest/"
for f in index.html vAmiga.js vAmiga.wasm; do
  curl -fsSL "https://stefanhq.github.io/vAmigaHook/$f" -o "$dest/$f"
done
rm -rf "$tmp"
echo "emulator in $dest"
