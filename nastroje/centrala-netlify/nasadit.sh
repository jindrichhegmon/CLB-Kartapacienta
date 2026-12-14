#!/usr/bin/env bash
# Nasazení centrály Karty pacienta na Netlify (web kartapacienta-centrala, https://kartapacienta-centrala.netlify.app).
# Spouštět z Macu ve složce repozitáře. Poprvé se netlify-cli zeptá na přihlášení (otevře prohlížeč).
# Web není napojený na git – nasazuje se jen tímto skriptem (main obsahuje starou verzi).
set -euo pipefail
cd "$(dirname "$0")/../.."
SITE="${NETLIFY_SITE:-38e5fec3-a7ab-49ba-b5d3-104e184cfc85}"
./nastroje/centrala-netlify/sestavit.sh dist-centrala
npx -y netlify-cli deploy --prod --no-build --dir dist-centrala --site "$SITE" --message "centrála $(grep -o "verze: '[^']*'" src/config.js)"
echo "Hotovo: https://kartapacienta-centrala.netlify.app/centrala/"
