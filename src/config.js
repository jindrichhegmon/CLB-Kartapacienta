/**
 * Konfigurace z .env. Spojení na PeceDomaPlus používá stejné názvy proměnných jako jhn-apps
 * (DB_PECEDOMAPLUS_*), takže na VPS stačí hodnoty převzít z /opt/jhn-apps/.env.
 */
import 'dotenv/config';
import fs from 'node:fs';
import dotenv from 'dotenv';

const env = (k, d = '') => (process.env[k] ?? d).toString().trim();
// Twilio pro SMS: když v .env karty chybí, převezme se ze sdíleného .env jhn-apps na stejném VPS (stejné názvy proměnných)
const jhnApps = (() => { try { return dotenv.parse(fs.readFileSync(process.env.JHN_APPS_ENV || '/opt/jhn-apps/.env')); } catch { return {}; } })();
const tw = (...k) => { for (const x of k) { const v = env(x) || String(jhnApps[x] ?? '').trim(); if (v) return v; } return ''; };
const bool = (v, d) => (v === '' ? d : /^(1|true|yes|ano)$/i.test(v));

export const config = {
  port: Number(env('PORT', '3120')),
  host: env('HOST', '127.0.0.1'),
  verejnaAdresa: env('KP_VEREJNA_ADRESA', 'https://kartapacienta.95-216-201-2.sslip.io'),
  db: {
    server: env('DB_PECEDOMAPLUS_SERVER', env('SQL_SERVER', '90.182.39.103')),
    port: Number(env('DB_PECEDOMAPLUS_PORT', env('SQL_PORT', '1433'))),
    database: env('DB_PECEDOMAPLUS_DATABASE', 'PeceDomaPlus'),
    user: env('DB_PECEDOMAPLUS_USER', 'pecedomaplus_app'),
    password: env('DB_PECEDOMAPLUS_PASSWORD'),
    encrypt: bool(env('SQL_ENCRYPT'), false),
    trustServerCertificate: bool(env('SQL_TRUST_CERT'), true),
  },
  // klíč k podpisu session, šifrování tajemství zařízení a prvních hesel (min. 32 znaků)
  secret: env('KP_SECRET'),
  // heslo do správy tenantů (superadmin provozovatele platformy)
  adminHeslo: env('KP_ADMIN_HESLO'),
  // 0.11.154: hlas ze serveru pro chat nápovědy (ElevenLabs, src/hlas.js) – stejný hlas jako v nápovědě Ordinace (PéčeDoma): když
  // nastavení v .env Karty není, převezme se ze sdíleného .env jhn-apps na stejném VPS. KP_HLAS=vypnuto hlas vypne. Klíč nikdy do gitu.
  hlas: {
    vypnuto: /^(vypnuto|ne|0|off)$/i.test(env('KP_HLAS')),
    klic: tw('KP_ELEVENLABS_KEY', 'PECEDOMA_ELEVENLABS_KEY', 'CENTRUM_ELEVENLABS_KEY'),
    id: tw('KP_HLAS_ID', 'PECEDOMA_HLAS_ID', 'CENTRUM_HLAS_ID'),
    model: tw('KP_HLAS_MODEL', 'PECEDOMA_HLAS_MODEL', 'CENTRUM_HLAS_MODEL') || 'eleven_multilingual_v2',
    nazev: (tw('KP_HLAS_NAZEV', 'PECEDOMA_HLAS_NAZEV', 'CENTRUM_HLAS_NAZEV') || 'Iva').slice(0, 20),
    rychlost: Math.min(1.2, Math.max(0.7, Number(tw('KP_HLAS_RYCHLOST', 'PECEDOMA_HLAS_RYCHLOST', 'CENTRUM_HLAS_RYCHLOST')) || 0.85)),   // ElevenLabs dovoluje 0.7–1.2
    maxDen: Number(env('KP_HLAS_MAX_ZNAKU_DEN')) || 60000,
  },
  ai: {
    apiKey: env('ANTHROPIC_API_KEY'),
    model: env('KP_AI_MODEL', 'claude-sonnet-5-5'),
    // 0.11.149: ceník AI v USD za milion tokenů (výchozí = Claude Sonnet 5.5: vstup 2, výstup 10) a kurz pro přepočet na Kč – jen pro
    // přehled nákladů (Zpráva do Průkazu); při změně modelu nebo ceníku upravit v .env
    cenaVstup: Number(env('KP_AI_CENA_VSTUP', '2')),
    cenaVystup: Number(env('KP_AI_CENA_VYSTUP', '10')),
    kurzUsd: Number(env('KP_KURZ_USD', '22')),
  },
  // SMS s odkazem na spárování telefonu s kartou (Twilio – stejné proměnné jako jhn-apps; účet + token, nebo API klíč + tajemství)
  sms: {
    ucet: tw('TWILIO_ACCOUNT_SID'),
    token: tw('TWILIO_AUTH_TOKEN'),
    klic: tw('TWILIO_API_KEY_SID', 'TWILIO_API_KEY'),
    tajemstvi: tw('TWILIO_API_KEY_SECRET', 'TWILIO_API_SECRET'),
    from: tw('TWILIO_SMS_FROM', 'TWILIO_FROM') || '+420736354150',   // odesílací číslo jako v jhn-apps
  },
  // server videohovorů Jitsi Meet (od 0.11.45): např. https://jitsi.95-216-201-2.sslip.io (deploy/vps-jitsi.sh); prázdné = videohovory vypnuté
  video: { server: env('KP_JITSI_URL') },
  // klíč pro partnerské API (/api/partner/* – PéčeDoma na stejném VPS si bere kód lékaře dne); prázdné = API vypnuté
  partnerKlic: env('KP_PARTNER_KLIC'),
  // 0.11.65: odkud smí být stránka /pd/ vložená do rámu (portál PéčeDoma) – více adres oddělených mezerou
  pdOriginy: env('KP_PD_ORIGINY', 'https://web-pecedoma.netlify.app').split(/\s+/).filter(Boolean),
  // 0.11.109: Průkaz pacienta – samostatný projekt DialogusPrukaz (web na Netlify) smí z prohlížeče volat párování, synchronizaci, sdílení a nápovědu
  prukazOriginy: env('KP_PRUKAZ_ORIGINY', 'https://dialogusprukaz.netlify.app').split(/\s+/).filter(Boolean),
  // 0.11.111: adresa aplikace Průkaz pacienta – odkaz v SMS a v QR kódu pro telefon pacienta (Můj průkaz /pacient/ je zrušený)
  prukazAdresa: env('KP_PRUKAZ_ADRESA', 'https://dialogusprukaz.netlify.app').replace(/\/+$/, ''),
  // 0.11.148: malá aplikace „Zpráva do Průkazu“ (repozitář JHN-PrukazPacientaAIscan, Netlify) – rozbor zprávy a předání zásilky
  zpravaOriginy: env('KP_ZPRAVA_ORIGINY', 'https://zprava-do-prukazu.netlify.app').split(/\s+/).filter(Boolean),
  // 0.11.149: Zpráva do Průkazu – rozbor zprávy jen s 8místným kódem lékaře. Kódy jsou jen v .env na serveru (KP_ZPRAVA_KODY, oddělené
  // mezerou nebo čárkou) – do gitu nepatří; při nasazení se na ně zeptá deploy/vps-deploy.sh. Bez kódů je rozbor vypnutý.
  // Správa kódů a fakturace přijde v samostatné aplikaci.
  zpravaKody: env('KP_ZPRAVA_KODY').split(/[\s,;]+/).filter((k) => /^\d{8}$/.test(k)),
  // 0.11.150: poskytovatelé a jejich PINy jsou v databázi fakturace (agenda Průkaz – poskytovatelé, jhn-apps aplikace prukaz-overeni) –
  // přihlášení ze Zprávy do Průkazu (hlavička x-prukaz-prihlaseni) se ověřuje tam; prázdné = jen kódy z KP_ZPRAVA_KODY
  prukazOvereniUrl: env('KP_PRUKAZ_OVERENI_URL', 'https://95-216-201-2.sslip.io/api/apps/prukaz-overeni'),
  // 0.11.151: každý rozbor přihlášeného poskytovatele (tokeny AI, cena – bez obsahu a pacienta) se ohlásí agendě do Fakturace JHN
  // (prukaz-overeni, akce rozbor). Sdílený token = PRUKAZ_OVERENI_TOKEN v /opt/jhn-apps/.env – doplní DialogusPrukaz/poskytovatele/nasadit.sh.
  prukazOvereniToken: env('KP_PRUKAZ_OVERENI_TOKEN'),
  // kam se zapisuje spotřeba (jeden řádek JSON na rozbor); složka data/zprava se při nasazení nemaže (deploy/vps-deploy.sh)
  zpravaData: env('KP_ZPRAVA_DATA', 'data/zprava'),
  verze: '0.11.158',
};

export function zkontrolujKonfiguraci() {
  const chyby = [];
  if (!config.db.password) chyby.push('DB_PECEDOMAPLUS_PASSWORD');
  if (config.secret.length < 32) chyby.push('KP_SECRET (aspoň 32 znaků)');
  if (config.adminHeslo.length < 10) chyby.push('KP_ADMIN_HESLO (aspoň 10 znaků)');
  return chyby;
}
