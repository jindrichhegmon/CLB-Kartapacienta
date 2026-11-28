/**
 * Zpráva do Průkazu – záznam spotřeby (0.11.149). Každý rozbor zprávy = jeden řádek JSON v souboru data/zprava/uziti.jsonl:
 * čas, poskytovatel (IČO a název z agendy Průkaz – poskytovatelé) nebo kód lékaře, velikost souboru, tokeny AI a cena. Žádný obsah zprávy ani identita pacienta. Soubor je podklad pro
 * pozdější správu kódů a fakturaci (samostatná aplikace) – jen se doplňuje. Přehled: GET /api/admin/zprava-uziti.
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

export function nactiUziti() {
  let t = ''; try { t = fs.readFileSync(souborUziti(), 'utf8'); } catch { return []; }
  return t.split('\n').filter(Boolean).map((r) => { try { return JSON.parse(r); } catch { return null; } }).filter(Boolean);
}

/** Souhrn po kódech a měsících + celkem (pro správu a fakturaci). */
export function souhrnUziti(zaznamy = nactiUziti()) {
  const mapa = new Map();
  const pridej = (klic, zaklad, r) => { const s = mapa.get(klic) || { ...zaklad, rozboru: 0, sAi: 0, vstup: 0, vystup: 0, usd: 0, kc: 0 }; s.rozboru++; if (r.zdroj === 'ai') s.sAi++; s.vstup += r.vstup || 0; s.vystup += r.vystup || 0; s.usd += r.usd || 0; s.kc += r.kc || 0; mapa.set(klic, s); };
  for (const r of zaznamy) { const mesic = String(r.cas || '').slice(0, 7), kdo = r.ico ? 'IČO ' + r.ico : r.kod; pridej(`${mesic}|${kdo}`, { mesic, kod: kdo, poskytovatel: r.poskytovatel || '' }, r); pridej('celkem', { mesic: 'celkem', kod: '' }, r); }
  const zaokrouhli = (s) => ({ ...s, usd: Math.round(s.usd * 10000) / 10000, kc: Math.round(s.kc * 100) / 100, prumerKc: s.sAi ? Math.round((s.kc / s.sAi) * 100) / 100 : 0 });
  const celkem = zaokrouhli(mapa.get('celkem') || { mesic: 'celkem', kod: '', rozboru: 0, sAi: 0, vstup: 0, vystup: 0, usd: 0, kc: 0 });
  mapa.delete('celkem');
  return { celkem, radky: [...mapa.values()].map(zaokrouhli).sort((a, b) => b.mesic.localeCompare(a.mesic) || a.kod.localeCompare(b.kod)) };
}
