#!/usr/bin/env bash
# Nasazení / aktualizace Karty pacienta na VPS (spouštět z Macu ve složce repozitáře):
#   ./deploy/vps-deploy.sh
# - zkopíruje kód (bez node_modules, .env, .git) do /opt/clb-kartapacienta
# - při prvním nasazení vytvoří .env: spojení PeceDomaPlus a klíč AI převezme z /opt/jhn-apps/.env,
#   vygeneruje KP_SECRET a heslo správy tenantů KP_ADMIN_HESLO (vypíše ho jednou)
# - nainstaluje balíčky, spustí migraci tabulek A_KP_* (idempotentní), (re)startuje pm2
# - doplní do Caddy doménu kartapacienta.95-216-201-2.sslip.io → 127.0.0.1:3120
# - od 0.6.0: vygeneruje KP_PARTNER_KLIC a zapíše ho i do /opt/jhn-apps/.env (KARTA_URL, KARTA_PARTNER_KLIC, KARTA_TENANT –
#   tenant Centra LB; jiný: KARTA_TENANT=… ./deploy/vps-deploy.sh), aby PéčeDoma ukázalo lékaři kód lékaře dne
set -e
VPS="${VPS:-root@95.216.201.2}"
KEY="${KEY:-$HOME/.ssh/id_ed25519_jhnapps}"
DIR=/opt/clb-kartapacienta
DOMENA="${DOMENA:-kartapacienta.95-216-201-2.sslip.io}"
PORT=3120

cd "$(dirname "$0")/.."
# Jedno sdílené SSH spojení (ControlMaster) s opakováním: server odmítá spojení otevřená rychle po sobě („Connection reset by peer“)
CM="$HOME/.ssh/cm-jhnapps-%r@%h-%p"
SSH="ssh -i $KEY -o BatchMode=yes -o ConnectTimeout=20 -o ControlMaster=auto -o ControlPath=$CM -o ControlPersist=180"
trap 'ssh -o ControlPath="$CM" -O exit "$VPS" >/dev/null 2>&1 || true' EXIT
echo "1/3 Připojuji se k serveru ${VPS}…"
for i in 1 2 3 4 5 6; do
  if $SSH "$VPS" true 2>/dev/null; then break; fi
  if [ "$i" = 6 ]; then echo "Server $VPS nepřijímá SSH spojení ani po 2 minutách – zkuste skript spustit znovu za pár minut." >&2; exit 1; fi
  echo "   server zatím nepřijímá SSH spojení – zkusím znovu za 20 s ($i/5)"; sleep 20
done
$SSH "$VPS" "mkdir -p $DIR"
# APK pro nastavení telefonů QR kódem je jen na Macu, kde se sestavuje (není v gitu): když tu chybí (jiný Mac), nesmí ho
# --delete na serveru smazat – QR kód by pak nefungoval
CHRAN=()
[ -f public/android/kartapacienta.apk ] || CHRAN=(--exclude 'public/android/*.apk')
echo "2/3 Kopíruji kód na server…"
# data/zprava = spotřeba aplikace Zpráva do Průkazu (podklad pro fakturaci) – vzniká jen na serveru, --delete ji nesmí smazat
rsync -az --delete -e "$SSH" --exclude node_modules --exclude .git --exclude .DS_Store --exclude .env --exclude 'data/zprava' \
  --exclude 'android/app/build' --exclude 'android/build' --exclude 'android/.gradle' --exclude 'android/app/release' \
  "${CHRAN[@]}" ./ "$VPS:$DIR/"
[ ${#CHRAN[@]} -eq 0 ] || echo "   (aplikace pro QR kód public/android/kartapacienta.apk na tomto Macu není – na serveru zůstává ta stávající)"
# Zpráva do Průkazu (0.11.149): kódy lékařů jsou jen v .env na serveru (do gitu nepatří). Když tam ještě nejsou, zeptat se na ně tady.
# Změna později: KODY_ZPRAVA="11112222 33334444" ./deploy/vps-deploy.sh  (přepíše seznam), nebo ruční úprava .env na serveru.
# 0.11.150: s napojenou agendou poskytovatelů (KP_PRUKAZ_OVERENI_TOKEN, doplní DialogusPrukaz/poskytovatele/nasadit.sh) jsou kódem
# lékaře PINy poskytovatelů z Fakturace JHN – pak se na kódy neptá.
if [ -n "${KODY_ZPRAVA:-}" ] || ! $SSH "$VPS" "grep -q '^KP_ZPRAVA_KODY=' $DIR/.env 2>/dev/null || grep -q '^KP_PRUKAZ_OVERENI_TOKEN=.' $DIR/.env 2>/dev/null"; then
  KODY="${KODY_ZPRAVA:-}"
  if [ -z "$KODY" ] && [ -t 0 ]; then
    echo "Zpráva do Průkazu: zadejte 8místné kódy lékařů oddělené mezerou (Enter = zatím žádné, čtení zpráv zůstane vypnuté):"
    read -r KODY || KODY=""
  fi
  KODY="$(printf '%s' "$KODY" | tr -cs '0-9' ' ' | sed -E 's/^ +| +$//g')"
  if [ -n "$KODY" ]; then
    for K in $KODY; do [ ${#K} -eq 8 ] || { echo "Kód „$K“ nemá 8 číslic – nic jsem neuložil, spusťte nasazení znovu." >&2; exit 1; }; done
    $SSH "$VPS" "touch $DIR/.env && chmod 600 $DIR/.env && sed -i '/^KP_ZPRAVA_KODY=/d' $DIR/.env && printf 'KP_ZPRAVA_KODY=%s\n' '$KODY' >> $DIR/.env"
    echo "   kódy lékařů uloženy na serveru (počet: $(printf '%s\n' $KODY | wc -l | tr -d ' '))"
  else
    echo "   kódy lékařů nezadány – Zpráva do Průkazu zatím zprávy číst nebude"
  fi
fi
echo "3/3 Instaluji balíčky, aktualizuji databázi a restartuji aplikaci na serveru (1–2 minuty)…"

$SSH "$VPS" bash -s <<EOF
set -e
cd $DIR
if [ ! -f .env ]; then
  J=/opt/jhn-apps/.env
  {
    echo "PORT=$PORT"
    echo "HOST=127.0.0.1"
    echo "KP_VEREJNA_ADRESA=https://$DOMENA"
    grep -E '^(DB_PECEDOMAPLUS_(DATABASE|USER|PASSWORD|SERVER|PORT)|SQL_SERVER|SQL_PORT|SQL_ENCRYPT|SQL_TRUST_CERT|ANTHROPIC_API_KEY)=' \$J || true
    echo "KP_SECRET=\$(openssl rand -base64 48 | tr -d '\n')"
    echo "KP_ADMIN_HESLO=\$(openssl rand -base64 18 | tr -d '/+=\n' | cut -c1-20)"
  } > .env
  chmod 600 .env
  echo "=== Vytvořen .env – heslo správy tenantů (uschovejte): \$(grep ^KP_ADMIN_HESLO= .env | cut -d= -f2) ==="
fi
# SMS s odkazem na spárování telefonu (od 0.2.0): Twilio převezme z jhn-apps, když v .env ještě není
if ! grep -qE '^[[:space:]]*(export[[:space:]]+)?TWILIO_' .env && grep -qE '^[[:space:]]*(export[[:space:]]+)?TWILIO_' /opt/jhn-apps/.env 2>/dev/null; then
  grep -E '^[[:space:]]*(export[[:space:]]+)?TWILIO_' /opt/jhn-apps/.env | sed -E 's/^[[:space:]]*(export[[:space:]]+)?//' >> .env
  echo "=== Do .env doplněno nastavení SMS (TWILIO_*) z /opt/jhn-apps/.env ==="
fi
# Kód lékaře dne pro PéčeDoma (od 0.6.0): partnerský klíč sdílený s jhn-apps na stejném VPS (/api/partner/kod-dne)
if ! grep -q '^KP_PARTNER_KLIC=' .env; then
  echo "KP_PARTNER_KLIC=\$(openssl rand -hex 24)" >> .env
  echo "=== Do .env doplněn KP_PARTNER_KLIC (partnerské API pro PéčeDoma) ==="
fi
J=/opt/jhn-apps/.env
if [ -f "\$J" ] && ! grep -q '^KARTA_PARTNER_KLIC=' "\$J"; then
  {
    echo "KARTA_URL=http://127.0.0.1:$PORT"
    echo "KARTA_PARTNER_KLIC=\$(grep ^KP_PARTNER_KLIC= .env | cut -d= -f2)"
    echo "KARTA_TENANT=${KARTA_TENANT:-02570459DSIDEQAJ}"
  } >> "\$J"
  su - jhnapps -c "pm2 restart jhn-apps --update-env >/dev/null" || true
  echo "=== Do /opt/jhn-apps/.env doplněno KARTA_URL, KARTA_PARTNER_KLIC a KARTA_TENANT (PéčeDoma → kód lékaře dne); jhn-apps restartován ==="
fi
chown -R jhnapps:jhnapps $DIR
su - jhnapps -c "cd $DIR && npm install --omit=dev --no-audit --no-fund 2>&1 | tail -1 && npm run migrate 2>&1 | tail -4"
# 0.11.126: kontrola čtení zpráv z obrázku (OCR) přímo na serveru + volná paměť
su - jhnapps -c "cd $DIR && timeout 120 node scripts/ocr-kontrola.mjs" || echo "OCR: kontrola neprošla – rozbor naskenovaných zpráv nemusí fungovat (pošlete tento výpis)"
free -m | awk 'NR==2{print "Paměť serveru: celkem " \$2 " MB, volno " \$7 " MB"}'
# nastavení z ecosystem.config.cjs (např. limit paměti) se při pouhém restartu nepřenačte – proces se založí znovu
su - jhnapps -c "pm2 delete clb-kartapacienta >/dev/null 2>&1; cd $DIR && pm2 start deploy/ecosystem.config.cjs >/dev/null && pm2 save >/dev/null && echo 'pm2: clb-kartapacienta spuštěn znovu (limit paměti 1G)'"
if ! grep -q "$DOMENA" /etc/caddy/Caddyfile; then
  printf '\n$DOMENA {\n\tencode gzip\n\trequest_body {\n\t\tmax_size 12MB\n\t}\n\treverse_proxy 127.0.0.1:$PORT\n}\n' >> /etc/caddy/Caddyfile
  systemctl reload caddy
  echo "Caddy: doplněna doména $DOMENA"
fi
sleep 2
curl -s localhost:$PORT/api/health; echo
EOF
echo
echo "Hotovo: https://$DOMENA  (log: ssh -i $KEY $VPS \"su - jhnapps -c 'pm2 logs clb-kartapacienta --lines 50'\")"
# 0.11.100: aplikace pro zavedení telefonu QR kódem musí být na serveru – jinak telefon hlásí „Zařízení nelze nastavit“
APKKOD=$(curl -s -o /dev/null -w "%{http_code}" "https://$DOMENA/android/kartapacienta.apk" || true)
if [ "$APKKOD" = "200" ]; then echo "Aplikace pro zavedení telefonu QR kódem: na serveru ✅"
else echo "POZOR: na serveru chybí aplikace pro zavedení telefonu QR kódem (https://$DOMENA/android/kartapacienta.apk → $APKKOD)."
  echo "       Zkopírujte app-release.apk do public/android/kartapacienta.apk a spusťte nasazení znovu – jinak nový telefon hlásí „Zařízení nelze nastavit“."; fi
