/**
 * Zpráva do Průkazu – ověření přihlášeného poskytovatele proti agendě „Průkaz – poskytovatelé“ (0.11.150).
 * Poskytovatelé a jejich 8místné PINy jsou v databázi fakturace (CLB1 dbo.JHNICO_PrukazPoskytovatel – agenda ve Fakturaci JHN,
 * server jhn-apps, aplikace prukaz-overeni; zdroj: repozitář DialogusPrukaz, složka poskytovatele/). Lékař se ve Zprávě do Průkazu
 * přihlásí IČO + PINem a dostane podepsané přihlášení na 12 h; to posílá v hlavičce x-prukaz-prihlaseni. Tady se jen zeptáme
 * agendy, jestli přihlášení platí a poskytovatel je aktivní – PIN ani jeho otisk Karta nikdy nevidí a nic si neukládá.
 */
import { createHash } from 'node:crypto';
import { config } from './config.js';
import { chyba } from './http.js';

const KES_MS = 2 * 60e3;   // kladnou odpověď si pamatujeme 2 minuty (rozbor + zásilka = jedno ověření); deaktivace se projeví nejdéle za 2 min
const kes = new Map();     // otisk tokenu → { poskytovatel, do }
setInterval(() => { const t = Date.now(); for (const [k, v] of kes) if (v.do <= t) kes.delete(k); }, 60e3).unref();

/** Ověří přihlášení poskytovatele; vrací { ico, nazev, mesto } nebo vyhodí chybu (401 / 403 / 503). */
export async function overPoskytovatele(token, { volej = fetch, ted = Date.now() } = {}) {
  const t = String(token || '').trim();
  if (!t || t.length > 600 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(t)) throw chyba('Přihlaste se prosím svým IČO a PINem', 401);
  const klic = createHash('sha256').update(t).digest('hex');
  const k = kes.get(klic);
  if (k && k.do > ted) return k.poskytovatel;
  if (!config.prukazOvereniUrl) throw chyba('Ověření poskytovatelů není na serveru nastavené', 503);
  let r, j = null;
  try {
    r = await volej(config.prukazOvereniUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ akce: 'over', tokenPrihlaseni: t }), signal: AbortSignal.timeout(8000) });
    try { j = await r.json(); } catch { /* */ }
  } catch { throw chyba('Ověření přihlášení teď není dostupné – zkuste to prosím za chvíli', 503); }
  if (r.status === 401) throw chyba('Přihlášení vypršelo – přihlaste se prosím znovu', 401);
  if (r.status === 403) throw chyba('Přístup poskytovatele není aktivní – obraťte se na provozovatele', 403);
  const p = j && j.ok !== false && j.result && j.result.poskytovatel;
  if (!r.ok || !p || !/^\d{8}$/.test(String(p.ico || ''))) throw chyba('Ověření přihlášení teď není dostupné – zkuste to prosím za chvíli', 503);
  const poskytovatel = { ico: String(p.ico), nazev: String(p.nazev || '').slice(0, 300), mesto: String(p.mesto || '').slice(0, 100) };
  kes.set(klic, { poskytovatel, do: ted + KES_MS });
  return poskytovatel;
}
export const zapomenOvereni = () => kes.clear();   // pro testy
