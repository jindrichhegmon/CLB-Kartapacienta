/**
 * Zpráva do Průkazu – /api/z/* (0.11.148). Veřejné API bez přihlášení a bez vazby na Kartu pacienta (žádný tenant, nic do databáze).
 *   POST /kod             { kod } → { ok }                   ověření 8místného kódu lékaře (0.11.149) – rozbor je zpoplatněný
 *   POST /rozbor          { kod, mime, nazev, data(base64) } → { vysledek:{dg, alergie, medikace, opioidy, parenteralni, sos, chybi}, zdroj, pocetNahrad }
 *                         zpráva se přečte (i OCR) a rozebere přes rozborZpravy() – do AI jde jen anonymizovaný text (bez jména, RČ,
 *                         adresy, telefonů); identita se nevrací ani neukládá, soubor se zahodí
 *   POST /zasilka         { kod, id, sifra } → { platnostDo } zašifrované údaje (klíč zná jen aplikace a Průkaz – src/zasilka.js);
 *                         jen s kódem lékaře → zásilka nese příznak lekar (Průkaz údaje uloží jako ověřené lékařem)
 *   POST /zasilka/stav    { id } → { ceka }
 *   POST /zasilka/zrusit  { id }
 *   POST /vyzvednout      { id } → { sifra, lekar }                  Průkaz pacienta – jednou, pak se zásilka smaže; převzetí se započítá
 *                         poskytovateli, který zprávu odeslal (jen počet)
 * Proti zneužití: kód lékaře, limity na IP (i na hádání kódu) a denní strop rozborů pro celý server. Každý rozbor se zapíše
 * do spotřeby (src/uziti.js – kód, tokeny, cena; bez obsahu a identity) – podklad pro fakturaci.
 * 0.11.152: počítá se i každá zpráva odeslaná do Průkazu a zda si ji pacient převzal (na poskytovatele; data/zprava/zasilky.jsonl
 * a agenda ve Fakturaci JHN). Jen čas, velikost a poskytovatel – o pacientovi ani jeho telefonu se nezapisuje nic (ani IP).
 */
import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { h, chyba, omez, ip, text } from '../http.js';
import { textZeZpravy } from '../pdftext.js';
import { rozborZpravy } from '../ai.js';
import { zalozZasilku, vyzvedniZasilku, zrusZasilku, cekaZasilka, ZASILKA_ID_RE } from '../zasilka.js';
import { platnyKod, zapisUziti, zapisZasilku } from '../uziti.js';
import { config } from '../config.js';
import { overPoskytovatele } from '../poskytovatel.js';
import { nahlasRozbor, nahlasZasilku } from '../hlaseni.js';

export const zprava = Router();
const MIME = ['application/pdf', 'image/jpeg', 'image/png'];
const DENNE_MAX = Number(process.env.KP_ZPRAVA_DENNE_MAX || 400);
let den = '', dnes = 0;
const pocitej = () => { const d = new Date().toISOString().slice(0, 10); if (d !== den) { den = d; dnes = 0; } if (++dnes > DENNE_MAX) throw chyba('Rozbor zpráv je pro dnešek vyčerpaný – zkuste to prosím zítra', 429); };
const id = (b) => { const x = String((b || {}).id || ''); if (!ZASILKA_ID_RE.test(x)) throw chyba('Neplatný kód zprávy'); return x; };
const radky = (v) => (Array.isArray(v) ? v : String(v || '').split(/\r?\n/)).map((x) => String(x || '').trim()).filter(Boolean).slice(0, 60).map((x) => x.slice(0, 300));

/* kód lékaře: 8 číslic; špatné pokusy se počítají na IP (hádání 8místného kódu) */
const pokusy = new Map();   // ip → { n, od }
function overKod(req) {
  const kod = String((req.body || {}).kod || '').replace(/\s/g, ''), adresa = ip(req), ted = Date.now();
  const p = pokusy.get(adresa);
  if (p && ted - p.od > 3600e3) pokusy.delete(adresa);
  if ((pokusy.get(adresa) || { n: 0 }).n >= 10) throw chyba('Příliš mnoho pokusů se špatným kódem – zkuste to prosím za hodinu', 429);
  if (!config.zpravaKody.length) throw chyba('Čtení zpráv zatím není zapnuté – provozovatel nenastavil kódy lékařů', 503);
  if (!platnyKod(kod)) { const x = pokusy.get(adresa) || { n: 0, od: ted }; x.n++; pokusy.set(adresa, x); throw chyba(/^\d{8}$/.test(kod) ? 'Tento kód lékaře neplatí' : 'Zadejte svůj 8místný kód lékaře', 403); }
  return kod;
}
setInterval(() => { const t = Date.now(); for (const [k, v] of pokusy) if (t - v.od > 3600e3) pokusy.delete(k); }, 600e3).unref();

/* 0.11.150: kdo zprávu čte a odesílá. Poskytovatelé a PINy jsou v databázi fakturace (agenda Průkaz – poskytovatelé): aplikace pošle
   přihlášení v hlavičce x-prukaz-prihlaseni a ověří ho agenda (src/poskytovatel.js). Dočasně platí i kód lékaře z nastavení serveru
   (KP_ZPRAVA_KODY – simulace před zavedením agendy). Vrací { ico, nazev } nebo { kod }. */
async function overPristup(req) {
  const prihlaseni = req.headers['x-prukaz-prihlaseni'];
  if (prihlaseni) { const p = await overPoskytovatele(prihlaseni); return { ico: p.ico, nazev: p.nazev }; }
  return { kod: overKod(req) };
}

zprava.post('/kod', h(async (req) => { overKod(req); return {}; }));
/* platí přihlášení poskytovatele? (aplikace se zeptá po načtení) */
zprava.post('/pristup', h(async (req) => { const kdo = await overPristup(req); return { poskytovatel: kdo.ico ? { ico: kdo.ico, nazev: kdo.nazev } : null }; }));

zprava.post('/rozbor', h(async (req) => {
  const b = req.body || {};
  const kdo = await overPristup(req);
  const mime = text(b.mime, 80);
  if (!MIME.includes(mime)) throw chyba('Nahrajte zprávu v PDF nebo fotku zprávy (JPG, PNG)');
  const data = b.data ? Buffer.from(String(b.data), 'base64') : null;
  if (!data || !data.length) throw chyba('Chybí soubor se zprávou');
  if (data.length > 8 * 1024 * 1024) throw chyba('Soubor je větší než 8 MB');
  omez('zprava-rozbor:' + ip(req), 20, 3600e3);
  omez('zprava-rozbor-kdo:' + (kdo.ico || kdo.kod), 60, 3600e3);
  pocitej();
  const t0 = Date.now();
  let z;
  try { z = await textZeZpravy(data, mime); } catch (e) { throw chyba('Zprávu se nepodařilo přečíst: ' + String(e.message || e).slice(0, 160)); }
  if (z.text.replace(/\s/g, '').length < 40) throw chyba(z.ocr ? 'Ve zprávě se nepodařilo rozpoznat text (nečitelný sken nebo fotka)' : 'Zpráva neobsahuje text');
  const r = await rozborZpravy(z.text.slice(0, 60000), { telefony: [], osoby: [] }, { priBlokuLokalne: true });
  const v = r.vysledek || {};
  const sp = r.spotreba || {};
  const uz = zapisUziti({ kod: kdo.kod, ico: kdo.ico, poskytovatel: kdo.nazev, bajtu: data.length, ocr: z.ocr, zdroj: r.zdroj, model: r.model, vstup: sp.vstup, vystup: sp.vystup, volani: sp.volani, usd: sp.usd, sekund: Math.round((Date.now() - t0) / 1000) });
  // 0.11.151: tokeny a cena rozboru do agendy poskytovatelů ve Fakturaci JHN (na pozadí, bez obsahu a pacienta)
  if (kdo.ico) nahlasRozbor(req.headers['x-prukaz-prihlaseni'], uz, ip(req)).catch(() => {});
  /* pojistka: kdyby se jméno nebo RČ pacienta dostalo do navržených řádků (rozbor vrací text s obnovenými zástupnými značkami),
     v odpovědi se nahradí „…“ – jméno patří jen do Průkazu, kam si ho pacient napíše sám */
  const id0 = r.identita || {}, rcCisla = String(id0.rc || '').replace(/\D/g, '');
  const hledej = [id0.jmenoCele, id0.prijmeni, id0.adresa].filter((x) => x && String(x).length >= 3).map((x) => new RegExp(String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'));
  const bez = (s) => { let x = String(s); for (const re of hledej) x = x.replace(re, '…'); if (rcCisla.length >= 9) x = x.replace(/\d{6}\s?\/?\s?\d{3,4}/g, (m) => (m.replace(/\D/g, '') === rcCisla ? '…' : m)); return x; };
  const radkyB = (pole) => radky(pole).map(bez);
  // jen anonymní souhrn do logu serveru (bez obsahu a bez identity)
  console.log(`[zprava] rozbor ${Math.round(data.length / 1024)} kB · ${z.ocr ? 'OCR ' : ''}${Math.round((Date.now() - t0) / 1000)} s · ${r.zdroj}${r.aiBlokovano ? ' (AI blokováno)' : ''} · skryto ${r.pocetNahrad || 0} · ${kdo.ico ? 'IČO ' + kdo.ico : 'kód ' + kdo.kod} · ${uz.vstup}+${uz.vystup} tokenů · ${uz.kc} Kč · ${ip(req)}`);
  // identita (jméno, RČ, adresa…) se nevrací – aplikace ani Průkaz ji nedostanou
  return { vysledek: { dg: radkyB(v.dg), alergie: radkyB(String(v.alergie || '').split(/[;\n]/)), medikace: radkyB(v.medikace), opioidy: radkyB(v.opioidy), parenteralni: radkyB(v.parenteralni), sos: radkyB(v.sos), chybi: radkyB(v.chybi) },
    zdroj: r.zdroj, pocetNahrad: r.pocetNahrad || 0, ocr: !!z.ocr };
}));

zprava.post('/zasilka', h(async (req) => {
  omez('zprava-zasilka:' + ip(req), 40, 3600e3);
  /* 0.11.149: zásilku smí vytvořit jen držitel kódu lékaře – údaje před odesláním zkontroloval, proto je Průkaz uloží jako
     ověřené lékařem. Příznak drží server (ne zašifrovaný obsah), takže ho nejde podvrhnout bez kódu. */
  const kdo = await overPristup(req);
  const sifra = (req.body || {}).sifra;
  /* 0.11.152: kdo zprávu odeslal a její náhodné číslo (ne kód zprávy) – jen pro počet odeslaných a převzatých zpráv na poskytovatele */
  const puvod = { zid: randomBytes(16).toString('hex'), odeslano: new Date().toISOString(), kod: kdo.kod || '', ico: kdo.ico || '', poskytovatel: kdo.nazev || '',
    kB: Math.round((typeof sifra === 'string' ? sifra.length : 0) * 3 / 4 / 1024), prihlaseni: kdo.ico ? String(req.headers['x-prukaz-prihlaseni'] || '') : '' };
  const v = zalozZasilku({ id: id(req.body), sifra, lekar: true, puvod });
  zapisZasilku('odeslano', puvod, puvod.odeslano);
  nahlasZasilku(puvod).catch(() => {});
  return v;
}));
zprava.post('/zasilka/stav', h(async (req) => ({ ceka: cekaZasilka(id(req.body)) })));
zprava.post('/zasilka/zrusit', h(async (req) => { zrusZasilku(id(req.body)); return {}; }));

zprava.post('/vyzvednout', h(async (req) => {
  omez('zprava-vyzvednout:' + ip(req), 30, 3600e3);
  const z = vyzvedniZasilku(id(req.body));
  if (!z) throw chyba('Zpráva už není k dispozici – kód platí 30 minut a jen jednou. Požádejte o nový.', 404);
  /* 0.11.152: převzetí se započítá poskytovateli, který zprávu odeslal – o telefonu, který si ji vzal, se nezapisuje nic (ani IP) */
  if (z.puvod) { const prevzato = new Date().toISOString(); zapisZasilku('prevzato', z.puvod, prevzato); nahlasZasilku(z.puvod, prevzato).catch(() => {}); }
  return { sifra: z.sifra, lekar: !!z.lekar };
}));
