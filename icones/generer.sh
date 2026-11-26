#!/usr/bin/env bash
set -euo pipefail
# Render the PNG icons the install prompts need (Chrome wants 192 and 512)
# iOS ignores an SVG apple-touch-icon and wants an opaque 180 PNG
cd "$(dirname "$0")"
sortie=../public
rsvg-convert -w 192 -h 192 ../public/icone.svg -o "$sortie/icone-192.png"
rsvg-convert -w 512 -h 512 ../public/icone.svg -o "$sortie/icone-512.png"
rsvg-convert -w 512 -h 512 icone-maskable.svg -o "$sortie/icone-maskable-512.png"
rsvg-convert -w 180 -h 180 icone-plein.svg -o "$sortie/apple-touch-icon.png"
echo "Icônes : $(ls "$sortie"/*.png | wc -l) PNG dans public/"
