/**
 * Zpráva do Průkazu – hlášení rozboru do agendy „Průkaz – poskytovatelé“ ve Fakturaci JHN (0.11.151).
 * Po každém rozboru přihlášeného poskytovatele se agendě (jhn-apps prukaz-overeni, akce rozbor) pošlou jen čísla ze záznamu
 * spotřeby: čas, velikost, OCR, zdroj, model, tokeny AI, cena (USD, Kč), doba a IP lékaře – nikdy obsah zprávy ani údaje pacienta.
 * Kdo rozbor udělal, agenda pozná z podepsaného přihlášení (x-prukaz-prihlaseni); server se prokáže tokenem KP_PRUKAZ_OVERENI_TOKEN.
 * Odesílá se na pozadí: chyba hlášení rozbor nezastaví (jen do logu, bez tokenů); záznam zůstává i v data/zprava/uziti.jsonl.
 * 0.11.152: stejně se hlásí zpráva odeslaná do Průkazu a její převzetí pacientem (akce zasilka) – jen počty, bez údajů pacienta.
 */
import { randomBytes } from 'node:crypto';
import { config } from './config.js';

async function posli(telo, co, volej) {
  for (let pokus = 1; pokus <= 2; pokus++) {
    try {
      const r = await volej(config.prukazOvereniUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(telo), signal: AbortSignal.timeout(8000) });
      if (r.ok) return true;
      if (r.status < 500) { console.error(`[zprava] agenda ${co} nepřijala (HTTP ${r.status})`); return false; }
    } catch (e) { if (pokus === 2) console.error(`[zprava] hlášení (${co}) do agendy selhalo:`, String(e.message || e).slice(0, 120)); }
  }
  return false;
}

export async function nahlasRozbor(prihlaseni, uz, ip, { volej = fetch } = {}) {
  if (!prihlaseni || !config.prukazOvereniUrl || !config.prukazOvereniToken) return false;
  const telo = { akce: 'rozbor', tokenServeru: config.prukazOvereniToken, tokenPrihlaseni: String(prihlaseni), rozborId: uz.rozborId || randomBytes(16).toString('hex'),
    cas: uz.cas, kB: uz.kB, ocr: !!uz.ocr, zdroj: uz.zdroj || '', model: uz.model || '', vstup: uz.vstup || 0, vystup: uz.vystup || 0, volani: uz.volani || 0,
    usd: uz.usd || 0, kc: uz.kc || 0, sekund: uz.sekund || 0, ip: String(ip || '').slice(0, 64) };
  return posli(telo, 'rozbor', volej);
}

/** 0.11.152: zpráva odeslaná do Průkazu (puvod ze zásilky) a – s časem prevzato – její převzetí pacientem. Agendě jde jen náhodné číslo
 *  zásilky, čas odeslání, velikost a čas převzetí; kdo ji odeslal, pozná z přihlášení. O pacientovi ani jeho telefonu nic (žádná IP). */
export async function nahlasZasilku(puvod, prevzato = '', { volej = fetch } = {}) {
  const p = puvod || {};
  if (!p.prihlaseni || !p.zid || !config.prukazOvereniUrl || !config.prukazOvereniToken) return false;
  const telo = { akce: 'zasilka', tokenServeru: config.prukazOvereniToken, tokenPrihlaseni: String(p.prihlaseni), zasilkaId: p.zid, cas: p.odeslano, kB: p.kB || 0, ...(prevzato ? { prevzato } : {}) };
  return posli(telo, prevzato ? 'převzetí zprávy' : 'odeslání zprávy', volej);
}
