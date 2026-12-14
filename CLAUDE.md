# Pravidla pro práci v tomto repozitáři

- Komunikace a texty v UI česky. Kód: ES moduly, Node 22, Express, `mssql`; frontend bez build kroku (čisté HTML/JS v `public/`).
- **Nepoužívat Make.** Vše běží na vlastním serveru (`src/server.js`) na VPS. Výjimka (od 0.11.159, pokyn vlastníka 14. 12. 2026):
  centrála se spouští i z Netlify **kartapacienta-centrala** (https://kartapacienta-centrala.netlify.app, bez napojení na git) – jen statické
  stránky z `public/`, `/api/*` Netlify předává na server na VPS (`nastroje/centrala-netlify/sestavit.sh`, nasazení `nasadit.sh`).
  Karta v telefonu a adresy na VPS se nemění. Po změně `public/` nasadit VPS i Netlify.
- Databáze PeceDomaPlus: každá nová tabulka má prefix `A_KP_`, první sloupec `IDTENANT char(16)` s `DEFAULT SESSION_CONTEXT`,
  FK na `dbo.Tenants`, index `IX_<tab>_Tenant` a predikáty v `sec.TenantPolicy` (doplní `sql/02_kp_rls.sql`). DDL idempotentní.
- Do DB jen přes `vTenantu(tenant, q => …)` z `src/db.js`. `'*'` jen ve správě tenantů a migracích. Žádné SQL z prohlížeče.
- Deník a audit log jsou jen pro doplňování. Plán péče = nová verze, nikdy UPDATE.
- Do AI nikdy neposílat identitu pacienta – vždy přes `rozborZpravy()` (`src/ai.js` → `src/anonym.js`). Po úpravě anonymizace spustit `npm test`.
  Od 0.11.156 (pokyn vlastníka 8. 12. 2026): zpráva, která pacienta **nejmenuje** (jen rodné číslo na řádku s datem a poli diagnóz, žádný
  štítek pacienta ani adresy – `zpravaBezJmenaPacienta()`), smí do AI po skrytí rodného čísla; jakékoli slovo s velkým písmenem na řádku
  s rodným číslem ji dál blokuje. Rozbor podle pravidel čte i zkratky anamnézy: diagnózy z „OA:“ (když chybí oddíl Dg.), léky z „FA:“, alergie z „AA:“.
- Standard aplikací jako PéčeDoma: 📖 nápověda s obrázky, 💬 chat nad ní a 🎨 vzhled (`public/shared/kp-napoveda.js`). Od 0.11.153 má chat hlas
  jako PéčeDoma (🎙 diktování rozpoznáváním řeči prohlížeče, 🔊 čtení; dotaz s `hlasem: true` dostane krátkou odpověď, `POKYN_HLASEM`)
  a jde roztáhnout na 70 % obrazovky (⤢). Od 0.11.154 (pokyn vlastníka: okopírovat z nápovědy Ordinace) čte odpovědi hlas ze serveru
  🗣 „Ivča“ (ElevenLabs, `src/hlas.js`, převzato z `jhn-apps/lib/pecedoma-hlas.js`; nastavení `KP_ELEVENLABS_KEY`, `KP_HLAS_*`, jinak ze
  sdíleného `/opt/jhn-apps/.env` – klíč nikdy do gitu). **Do ElevenLabs smí jen text bez údajů pacientů:** rozhoduje server podpisem
  (`hlasNapovedy` – bez slov z dotazu mimo návod, bez jmen pacientů organizace, bez cizích čísel a značek anonymizace); `POST /api/napoveda/hlas`
  přečte jen podepsaný text nebo pevnou větu (`FRAZE`), ostatní čte hlas zařízení. Stránka sama zvuk nenahrává ani neposílá. Když se změní obrazovka
  nebo postup, uprav `napoveda/napoveda.md` (číslované kapitoly `## N. Název` – na čísla odkazují aplikace i chat) a obnov snímky
  `node scripts/napoveda-snimky.mjs` + `python3 scripts/napoveda-zmensit.py` (smyšlená data v napodobeném API ve skriptu).
- Telefon má dva režimy (`A_KP_Zarizeni.Rezim`): zapůjčený (`/karta/`) a vlastní telefon pacienta (`PACIENT`). Vlastní telefon pacienta
  je od 0.11.111 jen aplikace **Průkaz pacienta** (repozitář DialogusPrukaz): přes `/api/d/parovat` a `/api/d/sync` si na pokyn pacienta
  jednosměrně kopíruje údaje a **do Karty nic neposílá**. Dřívější Můj průkaz (`/pacient/`) je zrušený – automatické posílání záznamů týmu přes
  `/api/d/sdilet` platilo jen pro něj; endpoint zůstává kvůli kompatibilitě a dřívější záznamy se dál ukazují (Od pacienta). Do telefonu pacienta
  nikdy deník, PINy týmu ani tajemství kódu lékaře. Nikdy přímo do jiných tabulek. Dokumenty pacientovi (od 0.11.118) jen ty s
  `A_KP_Dokument.ProPacienta = 1`: v balíku jen metadata a otisk, obsah jen přes `GET /api/d/dokument/:id` (vlastnictví ověřit v jednom dotazu, jinak 404).
  Od 0.11.148 aplikace **Zpráva do Průkazu** (web je od 28. 11. 2026 v samostatném repozitáři **JHN-PrukazPacientaAIscan**, Netlify site
  zprava-do-prukazu nasazuje jeho `main`; tady zůstává jen server) – pokyn vlastníka: **bez přihlášení
  a bez vazby na Kartu pacienta**, jen analyzátor zprávy a posílač do Průkazu. API `/api/z/*` (`src/routes/zprava.js`): rozbor zprávy
  přes `rozborZpravy()` (identita se nevrací), šifra jen v paměti (`src/zasilka.js`, 30 min, jednou), žádný tenant, nic do DB. Kód (12 znaků)
  → HKDF → číslo zásilky + klíč AES-GCM v prohlížeči i v Průkazu; na server nikdy kód ani jméno. CORS `KP_ZPRAVA_ORIGINY` (`src/cors.js`).
  Od 0.11.149 je rozbor zpoplatněný: jen s 8místným **kódem lékaře** (`KP_ZPRAVA_KODY` jen v `.env` na serveru – kódy nikdy do gitu; ptá se na ně `deploy/vps-deploy.sh`) a každý rozbor se zapíše do
  spotřeby `data/zprava/uziti.jsonl` (`src/uziti.js` – kód, tokeny, cena; nikdy obsah ani identita; soubor se jen doplňuje a při nasazení
  se nemaže). Přehled `GET /api/admin/zprava-uziti` (správa tenantů).
  Od 0.11.150 (pokyn vlastníka: kódy patří do databáze fakturace): poskytovatelé a jejich 8místné PINy jsou v agendě **Průkaz – poskytovatelé**
  (Fakturace JHN, CLB1 `JHNICO_PrukazPoskytovatel`, jhn-apps `prukaz-overeni`; zdroj DialogusPrukaz `poskytovatele/`). Web pošle přihlášení
  v hlavičce `x-prukaz-prihlaseni` a Karta se jen zeptá agendy (`src/poskytovatel.js`, `KP_PRUKAZ_OVERENI_URL`) – PIN nikdy nevidí, do CLB1
  nesahá. Spotřeba se pak počítá IČO poskytovatele. `KP_ZPRAVA_KODY` zůstává jen jako dočasná náhrada do zavedení přihlášení na webu.
  Od 0.11.151 se každý rozbor přihlášeného poskytovatele ohlásí agendě (`src/hlaseni.js`, akce `rozbor`, token `KP_PRUKAZ_OVERENI_TOKEN`
  doplní `DialogusPrukaz/poskytovatele/nasadit.sh`): jen čísla ze spotřeby (čas, kB, OCR, zdroj, model, tokeny, cena, doba, IP lékaře) –
  nikdy obsah ani pacient. Fakturace JHN je ukazuje v agendě (Přihlášení a rozbory). Hlášení běží na pozadí a rozbor nezastaví.
  Od 0.11.152 (pokyn vlastníka) se poskytovateli počítá i každá zpráva **odeslaná do Průkazu a převzatá pacientem** (`data/zprava/zasilky.jsonl`,
  agendě akce `zasilka`): jen náhodné číslo zásilky serveru, čas odeslání, velikost a čas převzetí. O pacientovi ani jeho telefonu nikdy nic –
  žádná IP telefonu, žádný kód zprávy ani číslo zásilky z kódu. Počet jedinečných Průkazů se nepočítá (telefon o sobě nic neposílá).
- Přihlášení do centrály rovnou z PéčeDoma (od 0.11.144; sloučeno do 0.11.153 a znovu do 0.11.155 – větev dazzling-davinci ho neobsahuje, dokud si nesloučí claude/kind-cerf-qy8zi5): partnerské API `POST /api/partner/prihlaseni`
  (`src/routes/partner.js`) vydá jednorázovou vstupenku, centrála ji přijme z `#sso=` přes `POST /api/c/sso` (`src/routes/central.js`).
  **Při slučování větví a nasazení ji nevynechat** – bez ní se PéčeDoma (tlačítko 🪪 Karta pacienta) pořád ptá na přihlášení.
- Jednoduchý režim organizace (`A_KP_Nastaveni.REZIM_JEDNODUCHY = '1'`, Správa → Nastavení): jen skrývá obrazovky (centrála: třída `jednoduchy`
  na `<html>`, prvky `jen-plny`), data ani audit se nemění. V něm smí sestra totéž co lékař (`opravneni()`, `sUzivatelem`) a garantem nového
  pacienta je vždy pracoviště přihlášeného uživatele.
- Po změně: `npm test`, commit, push a nasazení `./deploy/vps-deploy.sh` z Macu (SQL je dostupné jen z VPS).
- Po nasazení nové verze poslat MUDr. Kabelkovi (kontakt „Kabelka“ v AJA Kontakty) a v kopii Jindřichovi e-mail o verzi: co je nového
  a co vyzkoušet, oslovení „Ahoj Laďo“, tykání (skill odeslat-mail).
