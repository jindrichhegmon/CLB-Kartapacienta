/**
 * Zpráva do Průkazu – záznam spotřeby (0.11.149). Každý rozbor zprávy = jeden řádek JSON v souboru data/zprava/uziti.jsonl:
 * čas, poskytovatel (IČO a název z agendy Průkaz – poskytovatelé) nebo kód lékaře, velikost souboru, tokeny AI a cena. Žádný obsah zprávy ani identita pacienta. Soubor je podklad pro
 * pozdější správu kódů a fakturaci (samostatná aplikace) – jen se doplňuje. Přehled: GET /api/admin/zprava-uziti.
 * 0.11.152: vedle toho data/zprava/zasilky.jsonl – každá zpráva odeslaná do Průkazu (řádek odeslano) a její převzetí pacientem (řádek prevzato):
 * čas, náhodné číslo zásilky, poskytovatel nebo kód lékaře, velikost. O pacientovi ani jeho telefonu nic (žádná IP, žádný kód zprávy, žádný obsah).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';

const koren = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const souborUziti = () => path.join(path.isAbsolute(config.zpravaData) ? config.zpravaData : path.join(koren, config.zpravaData), 'uziti.jsonl');

/** Platný kód lékaře? (zatím seznam v konfiguraci) */
export const platnyKod = (kod) => /^\d{8}$/.test(String(kod || '')) && config.zpravaKody.includes(String(kod));

/** Zapíše jeden rozbor; chyba zápisu rozbor nezastaví (jen se ohlásí do logu). */
export function zapisUziti(z) {
  const usd = Number(z.usd) || 0;
  const radek = { cas: new Date().toISOString(), kod: String(z.kod || ''), ...(z.ico ? { ico: String(z.ico), poskytovatel: String(z.poskytovatel || '').slice(0, 300) } : {}), kB: Math.round((z.bajtu || 0) / 1024), ocr: !!z.ocr, zdroj: z.zdroj || '', model: z.model || '',
    vstup: z.vstup || 0, vystup: z.vystup || 0, volani: z.volani || 0, usd: Math.round(usd * 1e6) / 1e6, kc: Math.round(usd * config.ai.kurzUsd * 1000) / 1000, sekund: z.sekund || 0 };
  try { const f = souborUziti(); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, JSON.stringify(radek) + '\n'); }
  catch (e) { console.error('[zprava] spotřebu se nepodařilo zapsat:', e.message, JSON.stringify(radek)); }
  return radek;
}

const nactiSoubor = (f) => {
  let t = ''; try { t = fs.readFileSync(f, 'utf8'); } catch { return []; }
  return t.split('\n').filter(Boolean).map((r) => { try { return JSON.parse(r); } catch { return null; } }).filter(Boolean);
};
export const nactiUziti = () => nactiSoubor(souborUziti());

/* ---------- zprávy odeslané do Průkazu a převzaté pacientem (0.11.152) ---------- */
export const souborZasilek = () => path.join(path.dirname(souborUziti()), 'zasilky.jsonl');
/** typ 'odeslano' | 'prevzato'; puvod = { zid, odeslano, kod, ico, poskytovatel, kB } ze zásilky. Chyba zápisu nic nezastaví. */
export function zapisZasilku(typ, puvod, cas = new Date().toISOString()) {
  const p = puvod || {};
  const radek = { cas, typ, zid: String(p.zid || ''), ...(typ === 'prevzato' ? { odeslano: p.odeslano || '' } : {}), kod: String(p.kod || ''),
    ...(p.ico ? { ico: String(p.ico), poskytovatel: String(p.poskytovatel || '').slice(0, 300) } : {}), kB: p.kB || 0 };
  try { const f = souborZasilek(); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, JSON.stringify(radek) + '\n'); }
  catch (e) { console.error('[zprava] zásilku se nepodařilo zapsat:', e.message, JSON.stringify(radek)); }
  return radek;
}
export const nactiZasilky = () => nactiSoubor(souborZasilek());

/** Souhrn po kódech a měsících + celkem (pro správu a fakturaci); odeslano / prevzato = zprávy odeslané do Průkazu a z nich převzaté. */
export function souhrnUziti(zaznamy = nactiUziti(), zasilky = nactiZasilky()) {
  const mapa = new Map();
  const NULA = { rozboru: 0, sAi: 0, vstup: 0, vystup: 0, usd: 0, kc: 0, odeslano: 0, prevzato: 0 };
  const pridej = (klic, zaklad, r) => { const s = mapa.get(klic) || { ...zaklad, ...NULA }; s.rozboru++; if (r.zdroj === 'ai') s.sAi++; s.vstup += r.vstup || 0; s.vystup += r.vystup || 0; s.usd += r.usd || 0; s.kc += r.kc || 0; mapa.set(klic, s); };
  for (const r of zaznamy) { const mesic = String(r.cas || '').slice(0, 7), kdo = r.ico ? 'IČO ' + r.ico : r.kod; pridej(`${mesic}|${kdo}`, { mesic, kod: kdo, poskytovatel: r.poskytovatel || '' }, r); pridej('celkem', { mesic: 'celkem', kod: '' }, r); }
  /* převzetí se počítá do měsíce, kdy byla zpráva odeslána */
  for (const z of zasilky) {
    if (z.typ !== 'odeslano' && z.typ !== 'prevzato') continue;
    const mesic = String(z.odeslano || z.cas || '').slice(0, 7), kdo = z.ico ? 'IČO ' + z.ico : z.kod;
    for (const [klic, zaklad] of [[`${mesic}|${kdo}`, { mesic, kod: kdo, poskytovatel: z.poskytovatel || '' }], ['celkem', { mesic: 'celkem', kod: '' }]]) {
      const s = mapa.get(klic) || { ...zaklad, ...NULA }; s[z.typ]++; mapa.set(klic, s);
    }
  }
  const zaokrouhli = (s) => ({ ...s, usd: Math.round(s.usd * 10000) / 10000, kc: Math.round(s.kc * 100) / 100, prumerKc: s.sAi ? Math.round((s.kc / s.sAi) * 100) / 100 : 0 });
  const celkem = zaokrouhli(mapa.get('celkem') || { mesic: 'celkem', kod: '', ...NULA });
  mapa.delete('celkem');
  return { celkem, radky: [...mapa.values()].map(zaokrouhli).sort((a, b) => b.mesic.localeCompare(a.mesic) || a.kod.localeCompare(b.kod)) };
}
