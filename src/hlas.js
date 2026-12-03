/**
 * Hlas ze serveru pro chat nápovědy (od 0.11.154, pokyn vlastníka: stejně jako nápověda Ordinace v PéčeDoma – tam „Ivča“).
 * Převod textu na řeč dělá ElevenLabs; klíč, hlas i jeho jméno jsou jen na serveru (KP_ELEVENLABS_KEY, KP_HLAS_ID, KP_HLAS_NAZEV,
 * KP_HLAS_MODEL, KP_HLAS_RYCHLOST – když v .env Karty nejsou, převezmou se z /opt/jhn-apps/.env, takže mluví stejný hlas jako v Ordinaci).
 * Převzato z PéčeDoma (jhn-apps/lib/pecedoma-hlas.js) včetně pravidla vlastníka: do ElevenLabs smí JEN text bez údajů pacientů.
 * O tom, co se smí přečíst, rozhoduje server, ne stránka:
 *   - pevné věty chatu (FRAZE) vždy;
 *   - odpověď nápovědy jen s podpisem serveru (hlasNapovedy), který dostane, když v ní není
 *       1. slovo s velkým písmenem z dotazů uživatele, které návod nezná (mohlo by to být jméno),
 *       2. příjmení ani jméno pacienta organizace,
 *       3. řada šesti a více číslic, která není z návodu (telefon, rodné číslo),
 *       4. značka anonymizace ([OSOBA_1] …).
 *     Text bez platného podpisu se nepřečte (403) – chybná nebo upravená stránka tak do ElevenLabs nic s údaji pacientů nepošle.
 *     Co podpis nedostane, čte hlas zařízení v prohlížeči (ten nikam neodchází).
 * Nápověda odpovídá jen z návodu a dotazy jdou přes anonymizační bránu, data pacientů nevidí – kontroly jsou pojistka navíc.
 * Do logu jde jen kdo a počet znaků, nikdy text ani klíč. KP_HLAS=vypnuto hlas ze serveru vypne.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';
import { chyba } from './http.js';

const bezDia = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export const HLAS_MAX_ZNAKU = 1200;                       // nejvýš tolik znaků na jedno přečtení (delší text se zkrátí na konci věty)
const HLAS_MAX_NA_UCET = 40, OKNO_MS = 10 * 60 * 1000;    // přečtení jednoho uživatele / telefonu za 10 minut
export const hlasNastaveni = () => ({ ...config.hlas, tajemstvi: config.secret });
export const hlasDostupny = (n = hlasNastaveni()) => !n.vypnuto && !!(n.klic && n.tajemstvi && /^[A-Za-z0-9]{8,64}$/.test(n.id));

/* pevné věty chatu (public/shared/kp-napoveda.js) – bez údajů, smí se přečíst vždy */
export const FRAZE = ['Nebylo rozumět. Zkuste to prosím znovu.'];

/* ---------- text pro hlas (stejná pravidla jako PéčeDoma) ---------- */
const CISLICE = ['nula', 'jedna', 'dva', 'tři', 'čtyři', 'pět', 'šest', 'sedm', 'osm', 'devět'];
/* trojice číslic oddělené čárkou; osamocená poslední číslice se přidá k předchozí trojici */
const poCislicich = (cislo) => (String(cislo).replace(/\D/g, '').match(/\d{4}$|\d{1,3}(?=(?:\d{3})*(?:\d{4})?$)/g) || []).map((sk) => sk.split('').map((c) => CISLICE[c]).join(' ')).join(', ');
const TELEFON_RE = /(?<![\d/-])(?:(\+|00) ?420[ .-]?(\d{3})|([2-9]\d{2}))[ .-]?(\d{3})[ .-]?(\d{3})(?![ .-]?\d)(?! ?(?:Kč|korun|,-))/g;
const sPauzou = (slova, cely, misto) => slova + (/^ ?[\p{L}\d(]/u.test(cely.slice(misto)) ? ',' : '');
export function textProHlas(t) {
  let s = String(t || '').replace(/https?:\/\/\S+|www\.\S+/gi, 'odkaz').replace(/[*_#`]+/g, '').replace(/\s+/g, ' ').trim();
  s = s.replace(TELEFON_RE, (shoda, plus, a1, a2, b, c, misto, cely) => sPauzou((plus ? 'plus čtyři dva nula, ' : '') + [a1 || a2, b, c].map(poCislicich).join(', '), cely, misto + shoda.length));
  if (s.length > HLAS_MAX_ZNAKU) {
    const usek = s.slice(0, HLAS_MAX_ZNAKU), konec = Math.max(usek.lastIndexOf('. '), usek.lastIndexOf('? '), usek.lastIndexOf('! '));
    s = (konec > HLAS_MAX_ZNAKU * 0.5 ? usek.slice(0, konec + 1) : usek) + ' Zbytek odpovědi si prosím přečtěte v chatu.';
  }
  return s;
}

/* ---------- co smí do ElevenLabs ---------- */
/* kmen příjmení pro porovnání se skloňovanými tvary: Nováková → novak, Svoboda → svobod, Veselý → vesel, Krejčí → krejc */
export function kmenPrijmeni(p) {
  const n = bezDia(p).replace(/[^a-z]/g, '');
  const k = n.endsWith('ova') ? n.slice(0, -3) : n.replace(/[aeiouy]+$/, '');
  return k.length >= 3 ? k : n;
}
/* Je v textu jméno? Porovnávají se slova psaná s velkým písmenem s kmeny zadaných jmen. bezna = slova, která návod píše malým
   písmenem (pacienti, léky…) – taková slova nejsou jméno, i když stojí na začátku věty nebo v názvu obrazovky. Shoda navíc
   (běžné slovo na začátku věty) jen znamená, že čte hlas zařízení. */
export function obsahujeJmeno(text, jmena, bezna = null) {
  const slova = (String(text || '').match(/\p{Lu}[\p{L}]+/gu) || []).map(bezDia).filter((s) => !(bezna && bezna.has(s)));
  if (!slova.length) return false;
  const kmeny = new Set();
  for (const p of jmena || []) for (const cast of String(p || '').split(/[\s,-]+/)) { const k = kmenPrijmeni(cast); if (k.length >= 3) kmeny.add(k); }
  if (!kmeny.size) return false;
  return slova.some((s) => { for (let d = 3; d <= s.length; d++) if (kmeny.has(s.slice(0, d))) return true; return false; });
}
const hmac = (n, kdo, text) => createHmac('sha256', n.tajemstvi + '|kp-hlas').update(String(kdo || '') + '\n' + String(text || '')).digest('hex').slice(0, 40);
/** Podpis odpovědi, kterou smí přečíst hlas ze serveru (váže se na tazatele a přesný text). Bez nastaveného hlasu ''. */
export function podpisHlasu(kdo, text, n = hlasNastaveni()) { return hlasDostupny(n) ? hmac(n, kdo, text) : ''; }
export function overPodpisHlasu(kdo, text, podpis, n = hlasNastaveni()) {
  if (!hlasDostupny(n) || !/^[0-9a-f]{40}$/.test(String(podpis || ''))) return false;
  return timingSafeEqual(Buffer.from(hmac(n, kdo, text)), Buffer.from(String(podpis)));
}

/* co se z odpovědi nápovědy čte: bez řádků „Kapitola: 8. …“ (chat z nich dělá odkaz) */
export const mluvenyText = (t) => String(t || '').replace(/^[ \t]*Kapitol[ay]:.*$/gim, '').replace(/[*_#`]+/g, '').replace(/\s+/g, ' ').trim();
const RADA_CISLIC = /\d(?:[ ./-]?\d){5,}/g;
const ZNACKA_ANONYMIZACE = /\[[\p{Lu}_]+_\d+\]/u;
const znalostiPamet = new Map();   // otisk návodu → { bezna, slova, cisla }
function normZnalosti(znalosti) {
  const z = String(znalosti || ''), klic = z.length + '|' + z.slice(0, 80);
  if (!znalostiPamet.has(klic)) {
    if (znalostiPamet.size > 6) znalostiPamet.clear();
    znalostiPamet.set(klic, { bezna: new Set((z.match(/\p{L}{3,}/gu) || []).filter((w) => w === w.toLowerCase()).map(bezDia)), slova: ' ' + bezDia(z).split(/[^a-z]+/).filter(Boolean).join(' ') + ' ', cisla: (z.match(RADA_CISLIC) || []).map((c) => c.replace(/\D/g, '')) });
  }
  return znalostiPamet.get(klic);
}
/* slova z dotazů uživatele, která návod nezná – mohou to být jména (i napsaná malým písmenem); v odpovědi pro hlas ze serveru být nesmí */
export function slovaMimoZnalosti(dotazy, znalosti) {
  const z = normZnalosti(znalosti), ven = [];
  for (const d of dotazy || []) for (const s of String(d || '').match(/\p{L}{3,}/gu) || []) { const k = kmenPrijmeni(s); if (k.length >= 3 && !z.slova.includes(' ' + k)) ven.push(s); }
  return ven;
}
/** Smí odpověď nápovědy přečíst hlas ze serveru? Vrací { nazev, podpis, text } (text = co se čte), nebo null (čte hlas zařízení).
 *  dotazy = dotazy uživatele tak, jak je napsal (před anonymizací), jmena = jména a příjmení pacientů organizace. */
export function hlasNapovedy({ kdo, odpoved, dotazy = [], znalosti = '', jmena = [] }, n = hlasNastaveni()) {
  if (!hlasDostupny(n)) return null;
  const text = mluvenyText(odpoved);
  if (!text || ZNACKA_ANONYMIZACE.test(String(odpoved))) return null;   // značka se hledá v původní odpovědi (mluvený text už je bez podtržítek)
  const z = normZnalosti(znalosti);
  if (obsahujeJmeno(text, jmena, z.bezna)) return null;                         // jméno pacienta (běžná slova návodu se nepočítají)
  if (obsahujeJmeno(text, slovaMimoZnalosti(dotazy, znalosti))) return null;   // jméno nebo slovo z dotazu, které návod nezná
  if ((text.match(RADA_CISLIC) || []).some((c) => { const x = c.replace(/\D/g, ''); return !z.cisla.some((m) => m.includes(x)); })) return null;   // číslo, které není z návodu
  return { nazev: n.nazev, podpis: podpisHlasu(kdo, text, n), text };
}

/* ---------- ElevenLabs ---------- */
const pamet = new Map();          // otisk(model|hlas|rychlost|text) → base64 (posledních 60 nahrávek; stejná odpověď stojí kredit jen jednou)
const naUcet = new Map();
let den = { den: '', znaku: 0 };
export function zapomenHlas() { pamet.clear(); naUcet.clear(); den = { den: '', znaku: 0 }; znalostiPamet.clear(); }   // pro testy
/** Přečte text hlasem ze serveru: pevná věta, nebo text s platným podpisem – jinak 403. Vrací { mime, audio (base64), znaku }. */
export async function prectiHlasem({ kdo, text, podpis }, { volej = fetch, n = hlasNastaveni() } = {}) {
  if (!hlasDostupny(n)) throw chyba('Hlas není na serveru nastaven', 503);
  text = String(text || '');
  if (!FRAZE.includes(text) && !overPodpisHlasu(kdo, text, podpis, n)) throw chyba('Tento text hlas ze serveru číst nesmí', 403);
  const t = textProHlas(text);
  if (!t) throw chyba('Chybí text k přečtení', 400);
  const otisk = createHash('sha1').update(`${n.model}|${n.id}|${n.rychlost}|${t}`).digest('hex');
  if (pamet.has(otisk)) return { mime: 'audio/mpeg', audio: pamet.get(otisk), znaku: t.length, zPameti: true };
  const ted = Date.now(), ucet = String(kdo || 'neznámý');
  const casy = (naUcet.get(ucet) || []).filter((x) => ted - x < OKNO_MS);
  if (casy.length >= HLAS_MAX_NA_UCET) throw chyba('Příliš mnoho přečtení za sebou', 429);
  const dnes = new Date(ted).toISOString().slice(0, 10);
  if (den.den !== dnes) den = { den: dnes, znaku: 0 };
  if (den.znaku + t.length > n.maxDen) throw chyba('Denní limit předčítání je vyčerpán', 429);
  casy.push(ted); naUcet.set(ucet, casy); den.znaku += t.length;
  const telo = { text: t, model_id: n.model, voice_settings: { speed: n.rychlost } };
  if (/flash_v2_5|turbo_v2_5|eleven_v3|eleven_v4/.test(n.model)) telo.language_code = 'cs';   // multilingual_v2 jazyk pozná sám a parametr nepodporuje
  let r;
  try {
    r = await volej(`https://api.elevenlabs.io/v1/text-to-speech/${n.id}?output_format=mp3_44100_64`, {
      method: 'POST', headers: { 'xi-api-key': n.klic, 'Content-Type': 'application/json', Accept: 'audio/mpeg' }, body: JSON.stringify(telo), signal: AbortSignal.timeout(30000),
    });
  } catch { throw chyba('Služba pro hlas neodpovídá', 502); }
  if (!r.ok) {
    const popis = await r.text().catch(() => '');
    console.warn('napoveda hlas: ElevenLabs HTTP ' + r.status, String(popis).slice(0, 200));   // klíč v odpovědi není
    throw chyba('Hlas teď není k dispozici', 502);
  }
  const audio = Buffer.from(await r.arrayBuffer()).toString('base64');
  pamet.set(otisk, audio);
  if (pamet.size > 60) pamet.delete(pamet.keys().next().value);
  console.log(new Date().toISOString(), 'napoveda hlas', ucet, `${t.length} znaků, dnes ${den.znaku}`);
  return { mime: 'audio/mpeg', audio, znaku: t.length };
}
