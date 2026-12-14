#!/usr/bin/env bash
# Centrála Karty pacienta na Netlify (od 0.11.159, pokyn vlastníka 14. 12. 2026).
# Složí statický web z public/ do složky (výchozí ./dist-centrala). Server zůstává na VPS: Netlify jen předává /api/*
# na stávající adresu (pro prohlížeč stejný původ; přihlášení je hlavičkou Authorization, cookies se nepoužívají).
# Karta v telefonu a všechny adresy na VPS zůstávají beze změny; odkazy na spárování telefonu skládá server (KP_VEREJNA_ADRESA).
# Nasazení: ./nastroje/centrala-netlify/nasadit.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
SERVER="${KP_SERVER:-https://kartapacienta.95-216-201-2.sslip.io}"
OUT="${1:-dist-centrala}"
rm -rf "$OUT" && mkdir -p "$OUT"
# aplikace pro zavedení telefonu (.apk) na Netlify nepatří – stahuje se jen ze serveru
cp -R public/. "$OUT/" && rm -rf "$OUT/android" && find "$OUT" -name .DS_Store -delete
cat > "$OUT/_redirects" <<R
/api/*      ${SERVER}/api/:splat      200!
/android/*  ${SERVER}/android/:splat  200!
/           /centrala/                302
R
cat > "$OUT/_headers" <<'H'
/*
  Cache-Control: no-cache
  X-Content-Type-Options: nosniff
  Referrer-Policy: same-origin
/karta/*
  Service-Worker-Allowed: /karta/
H
echo "Centrála složena do $OUT (API -> $SERVER)"
