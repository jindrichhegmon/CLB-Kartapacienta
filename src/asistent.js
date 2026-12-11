/**
 * Chat nad nápovědou a daty centrály (od 0.11.158, pokyn vlastníka 11. 12. 2026 – vzor Ája v portálu PéčeDoma, apps/pecedoma-asistent.js).
 * Chat „Zeptat se nápovědy“ v centrální aplikaci odpovídá z návodu I z dat Karty pacienta – jen čte, nic nezapisuje ani neodesílá.
 *
 * Kdo co vidí: stejná pravidla jako obrazovky centrály. Uživatel se načte stejně jako u /api/c (nactiUzivatele – i přepnutá role
 * správce X-KP-Role), seznamy jsou omezené na pacienty, které uživatel vidí (VIDITELNI – pracoviště v týmu kolem pacienta, navržená
 * garance, správce vše), detail pacienta projde opravneni() jako obrazovka Detail pacienta a zapíše se do logu přístupů.
 *
 * Do AI nikdy identita pacienta (CLAUDE.md): Claude pracuje jen se značkami. Server před odesláním nahradí v dotazech jména pacientů
 * ([PACIENT_12] / [JMENO_1]), telefony, e-maily, rodná čísla… (anonymizuj); výsledky nástrojů dostane model taky jen se značkami
 * (pacient, kontakty, lidé, telefony, adresa; volné texty deníku přes anonymizuj se známými údaji pacienta). Rodné číslo, datum narození
 * a PINy se nevrací vůbec, rok narození jen jako věkové rozmezí. Mapa značka → hodnota zůstává jen v paměti serveru po dobu dotazu;
 * do odpovědi uživateli se značky vrátí na skutečné údaje (obnov). Do logu jde jen počet znaků a nástrojů, nikdy text.
 */
import { config } from './config.js';
import { anonymizuj, obnov, vzorJmena } from './anonym.js';
import { audit, opravneni, planAktualni, garant, CILE } from './kp.js';
import { nactiPrehled, upozorneniPrehledu, VIDITELNI } from './routes/central.js';

export const MAX_KOL = 6;                 // nejvýš tolik kol s nástroji na jeden dotaz
const bez = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const ZNACKA_RE = /\[[A-Z_]+_\d+\]/g;

/** Značky pro jeden dotaz: hodnoty zůstávají na serveru, model vidí jen [TYP_n]. */
export class Maska {
  constructor() { this.mapa = {}; this.zpet = new Map(); this.cit = {}; this.pacienti = new Map(); }
  znacka(typ, hodnota) {
    const h = String(hodnota == null ? '' : hodnota).trim();
    if (!h) return null;
    const k = typ + '|' + h;
    if (this.zpet.has(k)) return this.zpet.get(k);
    this.cit[typ] = (this.cit[typ] || 0) + 1;
    const z = `[${typ}_${this.cit[typ]}]`;
    this.mapa[z] = h; this.zpet.set(k, z);
    return z;
  }
  /** Pacient = [PACIENT_<id>] (id z databáze, aby značka platila v celé konverzaci); hodnota = „Příjmení Jméno“. */
  pacient(p) {
    const z = `[PACIENT_${Number(p.id)}]`;
    this.mapa[z] = `${p.prijmeni || ''} ${p.jmeno || ''}`.trim() || 'pacient';
    this.pacienti.set(z, Number(p.id));
    return z;
  }
  pacientId(z) { return this.pacienti.get(String(z || '').trim()) || null; }
  hodnota(z) { return this.mapa[String(z || '').trim()]; }
  /** Volný text přes anonymizační bránu (znamo = údaje pacienta) – značky brány se přečíslují do této masky. */
  text(t, znamo = {}, pacientZnacka = null) {
    if (!t) return t || '';
    const a = anonymizuj(String(t), znamo);
    if (a.blokovano) return '(text obsahuje osobní údaje – v chatu ho nelze ukázat, je v Deníku pacienta)';
    return a.text.replace(/\[[A-Z_]+(?:_\d+)?\]/g, (z) => {
      if (!(z in a.mapa)) return z;
      const typ = z.slice(1, -1).replace(/_\d+$/, '');
      if (typ === 'PACIENT' && pacientZnacka) return pacientZnacka;
      return this.znacka(typ, a.mapa[z]) || z;
    });
  }
  obnov(t) { return obnov(t, this.mapa); }
}

const zacinaVelkym = (s) => /^\p{Lu}/u.test(s);
/**
 * Dotaz uživatele → text pro model. Jména pacientů, které uživatel vidí: celé jméno jednoho pacienta = [PACIENT_id], jinak (jen příjmení,
 * shoda víc pacientů) = [JMENO_n] – nástroj pacienti si ho najde sám. Pak anonymizační brána (telefony, e-maily, rodná čísla, adresy…);
 * běžná data (11. 12. 2026) zůstávají, nejsou to údaje o osobě. Vrací { text, blokovano }.
 */
export function maskujDotaz(text, pacienti, maska) {
  let t = String(text || '');
  const vzory = [];
  for (const p of pacienti || []) {
    const P = vzorJmena(p.prijmeni), J = vzorJmena(p.jmeno);
    if (P) vzory.push({ p, P, J });
  }
  // 1) celé jméno (obě pořadí) – jen když sedí na jediného pacienta
  const cele = new Map();
  for (const v of vzory) {
    if (!v.J) continue;
    for (const re of [new RegExp(`${v.J.source}\\s+${v.P.source}`, 'giu'), new RegExp(`${v.P.source}\\s+${v.J.source}`, 'giu')]) {
      for (const m of t.matchAll(re)) if (zacinaVelkym(m[0])) { const k = bez(m[0]); if (!cele.has(k)) cele.set(k, new Set()); cele.get(k).add(v.p.id); }
    }
  }
  for (const v of vzory) {
    if (!v.J) continue;
    for (const re of [new RegExp(`${v.J.source}\\s+${v.P.source}`, 'giu'), new RegExp(`${v.P.source}\\s+${v.J.source}`, 'giu')]) {
      t = t.replace(re, (m) => {
        if (!zacinaVelkym(m)) return m;
        const ids = cele.get(bez(m));
        return ids && ids.size === 1 ? maska.pacient(v.p) : maska.znacka('JMENO', m);
      });
    }
  }
  // 2) samotné příjmení (s velkým písmenem – „malý“ není paní Malá)
  for (const v of vzory) t = t.replace(v.P, (m) => (zacinaVelkym(m) ? maska.znacka('JMENO', m) : m));
  // 3) anonymizační brána na zbytek; data nechat
  const a = anonymizuj(t);
  if (a.blokovano) return { text: '', blokovano: true };
  const out = a.text.replace(/\[[A-Z_]+(?:_\d+)?\]/g, (z) => {
    if (!(z in a.mapa)) return z;
    const typ = z.slice(1, -1).replace(/_\d+$/, '');
    return typ === 'DATUM' ? a.mapa[z] : (maska.znacka(typ, a.mapa[z]) || z);
  });
  return { text: out, blokovano: false };
}

const vek = (rok) => {
  const v = new Date().getFullYear() - Number(rok);
  if (!rok || !Number.isFinite(v) || v < 0 || v > 120) return null;
  const od = Math.floor(v / 5) * 5; return `${od}–${od + 4} let`;
};
const cisla = (t) => String(t || '').replace(/\D/g, '').slice(-9);
const CIL = (c) => (CILE[c] ? CILE[c].split(' (')[0] : c || null);

/* ---------------- nástroje (jen čtení) ---------------- */
export const NASTROJE = [
  {
    name: 'pacienti',
    description: 'Seznam pacientů, které přihlášený uživatel vidí (obrazovka Pacienti): značka pacienta, kód průkazu, věkové rozmezí, pobyt, garant, platnost plánu, cíl péče, telefon u lůžka (počet, baterie, poslední spojení), poslední krize a zápis. S upozorneni=true i upozornění z přehledu (plán po platnosti, zhoršení, vybitý telefon, chybí garant…). Hledat jde podle značky ([PACIENT_n], [JMENO_n], [TELEFON_n]), kódu průkazu nebo textu (pobyt, garant, domov).',
    input_schema: { type: 'object', properties: {
      hledat: { type: 'string', description: 'značka z dotazu, kód průkazu nebo text; prázdné = všichni' },
      stav: { type: 'string', enum: ['AKTIVNI', 'UZAVRENY'], description: 'výchozí AKTIVNI' },
      upozorneni: { type: 'boolean', description: 'přidat upozornění z přehledu' },
    } },
  },
  {
    name: 'pacient',
    description: 'Podrobnosti jednoho pacienta (jako Detail pacienta): základní údaje, plán péče (cíl, limitace, diagnózy, funkční stav, alergie, léky SOS / opioidy / medikace), důležité kontakty, tým a garance, telefony a Průkazy pacienta, kdo má PIN, lidé u pacienta, poslední zápisy deníku, dokumenty a co smí přihlášený uživatel u pacienta dělat. Zápis do logu přístupů.',
    input_schema: { type: 'object', required: ['pacient'], properties: {
      pacient: { type: 'string', description: 'značka [PACIENT_n] z nástroje pacienti' },
      zapisu: { type: 'integer', description: 'kolik posledních zápisů deníku (výchozí 15, nejvýš 40)' },
    } },
  },
  {
    name: 'zapisy',
    description: 'Zápisy deníku za posledních N dní u všech viditelných pacientů nebo u jednoho (typ, čas, autor, role, ověřeno, text). Typy: Zhoršení stavu, Stav stabilizován, Podán SOS lék, Návštěva lékaře, Telefonát, Výjezd ZZS, Návrat z nemocnice, Revize, Úprava údajů, Systém…',
    input_schema: { type: 'object', properties: {
      pacient: { type: 'string', description: 'značka [PACIENT_n]; prázdné = všichni viditelní' },
      dni: { type: 'integer', description: 'kolik dní zpět (1–31, výchozí 7)' },
      typ: { type: 'string', description: 'jen tento typ zápisu (přesný název)' },
    } },
  },
  {
    name: 'telefony',
    description: 'Spárované telefony u lůžka a Průkazy pacienta ve vlastních telefonech u viditelných pacientů: číslo (značka), štítek, poslední spojení, baterie, verze aplikace, zápisy ve frontě, verze plánu v telefonu proti aktuální. problemy=true jen telefony s potíží (baterie pod 20 %, nespojil se 12 h, starý plán, fronta).',
    input_schema: { type: 'object', properties: { problemy: { type: 'boolean' } } },
  },
];

const ZAKAZ = (e) => ({ chyba: String((e && e.message) || e || 'Chyba').slice(0, 200) });

/**
 * Provede nástroj. ctx = { s (uživatel), db: (fn) => vTenantu(tenant, fn), maska }. Vrací objekt pro model (jen se značkami).
 */
export async function provedNastroj(nazev, vstup = {}, ctx) {
  const { s, db, maska } = ctx;
  const admin = s.role.includes('admin');
  const pacZ = (v) => { const id = maska.pacientId(v); if (!id) throw new Error('Neznámá značka pacienta – nejdřív ho najděte nástrojem pacienti.'); return id; };
  try {
    if (nazev === 'pacienti') {
      const stav = vstup.stav === 'UZAVRENY' ? 'UZAVRENY' : 'AKTIVNI';
      let rows = await db((q) => nactiPrehled(q, s, stav));
      const hledat = String(vstup.hledat || '').trim();
      if (hledat) {
        const pids = new Set(), jmena = [], tel = [];
        let volne = hledat.replace(ZNACKA_RE, (z) => {
          const id = maska.pacientId(z); if (id) { pids.add(id); return ' '; }
          const h = maska.hodnota(z); if (h == null) return ' ';
          if (/^\[(JMENO|PACIENT|OSOBA)/.test(z)) jmena.push(h); else if (/^\[TELEFON/.test(z)) tel.push(cisla(h));
          return ' ';
        }).trim();
        const vzJ = jmena.flatMap((j) => String(j).split(/\s+/)).map(vzorJmena).filter(Boolean);
        rows = rows.filter((p) => pids.has(p.id)
          || (vzJ.length && vzJ.every((re) => { re.lastIndex = 0; const a = re.test(p.prijmeni || ''); re.lastIndex = 0; return a || re.test(p.jmeno || ''); }))
          || (tel.length && tel.includes(cisla(p.telefonKarty)))
          || (volne && !pids.size && !vzJ.length && !tel.length && [p.kod, p.pobyt, p.garant, p.domov, p.kde].some((x) => bez(x).includes(bez(volne)))));
      }
      const tvar = (p) => ({ pacient: maska.pacient(p), kod: p.kod, stav: p.stav, vek: vek(p.rok), pobyt: p.kde || p.pobyt || null, domov: p.domov || null, garant: p.garant || null,
        planVerze: p.verze || null, platnostPlanuDo: p.platnostDo || null, cilPece: CIL(p.cil), telefonKarty: maska.znacka('TELEFON', p.telefonKarty),
        telefonuULuzka: p.telefonu, prukazuPacienta: p.prukazu, baterie: p.baterie, posledniSpojeni: p.sync || null, posledniKrize: p.posledniKrize || null,
        posledniZapis: p.posledniZapis || null, predavaSeGarance: !!p.predavaSe, propojenSPeceDoma: !!p.pd, zalozeno: p.zalozeno, uzavreno: p.uzavreno || null });
      const out = { pocet: rows.length, pacienti: rows.slice(0, 80).map(tvar) };
      if (rows.length > 80) out.poznamka = `Zobrazeno prvních 80 z ${rows.length}.`;
      if (vstup.upozorneni) out.upozorneni = upozorneniPrehledu(rows, s, (p) => maska.pacient(p)).slice(0, 60).map((u) => ({ uroven: u.uroven, text: u.text }));
      return out;
    }

    if (nazev === 'pacient') {
      const id = pacZ(vstup.pacient);
      const nZapisu = Math.min(Math.max(Number(vstup.zapisu) || 15, 1), 40);
      return await db(async (q) => {
        const op = await opravneni(q, s, id);
        const p = await q.one(`SELECT PacientID AS id, KodPrukazu AS kod, Jmeno AS jmeno, Prijmeni AS prijmeni, RodneCislo AS rc, CONVERT(char(10), DatumNarozeni, 23) AS datumNarozeni,
            ISNULL(RokNarozeni, YEAR(DatumNarozeni)) AS rok, Pohlavi AS pohlavi, Pojistovna AS pojistovna, Adresa AS adresa, Pobyt AS pobyt, TelefonKarty AS telefonKarty, Email AS email,
            Stav AS stav, Souhlas AS souhlas, CASE WHEN PdKlientID IS NULL THEN 0 ELSE 1 END AS pd, CONVERT(char(16), Zalozeno, 120) AS zalozeno, CONVERT(char(16), Uzavreno, 120) AS uzavreno, DuvodUzavreni AS duvodUzavreni
          FROM dbo.A_KP_Pacient WHERE PacientID = @p`, { p: id });
        const kontakty = await q.all(`SELECT Jmeno AS jmeno, Telefon AS tel, Skupina AS skupina, Poznamka AS pozn FROM dbo.A_KP_Kontakt WHERE PacientID = @p AND Aktivni = 1 ORDER BY Poradi, KontaktID`, { p: id });
        const piny = await q.all(`SELECT Jmeno AS jmeno, Role AS role, CONVERT(char(10), Vytvoreno, 23) AS vytvoreno FROM dbo.A_KP_Pin WHERE PacientID = @p AND Aktivni = 1 ORDER BY PinID`, { p: id });
        const lide = await q.all(`SELECT o.Jmeno AS jmeno, o.Role AS role, ps.Nazev AS poskytovatel, CASE WHEN o.Hash IS NULL THEN 0 ELSE 1 END AS maPin
          FROM dbo.A_KP_PacientOsoba po JOIN dbo.A_KP_Osoba o ON o.OsobaID = po.OsobaID JOIN dbo.A_KP_Poskytovatel ps ON ps.PoskytovatelID = o.PoskytovatelID
          WHERE po.PacientID = @p AND po.Aktivni = 1 AND o.Aktivni = 1 ORDER BY ps.Nazev, o.Jmeno`, { p: id });
        const znamo = { jmeno: p.jmeno, prijmeni: p.prijmeni, rc: p.rc, datumNarozeni: p.datumNarozeni, adresa: p.adresa,
          telefony: [p.telefonKarty, ...kontakty.map((k) => k.tel)].filter(Boolean), osoby: [...kontakty, ...piny, ...lide].map((x) => x.jmeno).filter(Boolean) };
        const zp = maska.pacient(p);
        const txt = (t) => maska.text(t, znamo, zp);
        const plan = await planAktualni(q, id);
        const g = await garant(q, id);
        const tym = await q.all(`SELECT ps.Nazev AS nazev, ps.Typ AS typ, ps.Telefon24 AS telefon24, t.Role AS role, CONVERT(char(10), t.Od, 23) AS od
          FROM dbo.A_KP_Tym t JOIN dbo.A_KP_Poskytovatel ps ON ps.PoskytovatelID = t.PoskytovatelID WHERE t.PacientID = @p AND t.Aktivni = 1 ORDER BY CASE t.Role WHEN 'GARANT' THEN 0 ELSE 1 END, ps.Nazev`, { p: id });
        const zarizeni = await q.all(`SELECT TOP 10 Rezim AS rezim, Stav AS stav, Stitek AS stitek, Telefon AS telefon, CONVERT(char(16), Sparovano, 120) AS sparovano, CONVERT(char(16), PosledniSync, 120) AS sync,
            Baterie AS baterie, VerzeAplikace AS verzeAplikace, DelkaFronty AS fronta, VerzePlanuVZarizeni AS verzePlanu FROM dbo.A_KP_Zarizeni WHERE PacientID = @p ORDER BY ZarizeniID DESC`, { p: id });
        const denik = await q.all(`SELECT TOP (${nZapisu}) Typ AS typ, Text AS text, Autor AS autor, Role AS role, CONVERT(char(16), CasZapisu, 120) AS cas, Overeno AS overeno
          FROM dbo.A_KP_Denik WHERE PacientID = @p ORDER BY CasZapisu DESC, DenikID DESC`, { p: id });
        const dokumenty = await q.all(`SELECT TOP 10 Typ AS typ, Nazev AS nazev, CONVERT(char(10), DatumDokumentu, 23) AS datum, Pracoviste AS pracoviste, ProPacienta AS proPacienta
          FROM dbo.A_KP_Dokument WHERE PacientID = @p ORDER BY DokumentID DESC`, { p: id });
        await audit(q, { uzivatelId: s.uzivatelId, kdo: s.jmeno, pacientId: id, akce: 'chat nápovědy: údaje pacienta', ip: s.ip });
        const d = (plan && plan.data) || {};
        const pole = (a) => (Array.isArray(a) ? a.map(txt) : []);
        return {
          pacient: zp, kod: p.kod, stav: p.stav, vek: vek(p.rok), pohlavi: p.pohlavi || null, pojistovna: p.pojistovna || null, pobyt: p.pobyt || null,
          adresa: maska.znacka('ADRESA', p.adresa), telefonKarty: maska.znacka('TELEFON', p.telefonKarty), email: maska.znacka('EMAIL', p.email),
          souhlasPodepsan: !!p.souhlas, propojenSPeceDoma: !!p.pd, zalozeno: p.zalozeno, uzavreno: p.uzavreno || null, duvodUzavreni: txt(p.duvodUzavreni) || null,
          coSmimUPacienta: { zapisovat: !!op.zapis, lekar: !!op.lekar, garant: !!op.garant, aktivni: !!op.aktivni },
          plan: plan ? { verze: plan.verze, platnostDo: plan.platnostDo, ulozil: maska.znacka('OSOBA', plan.podepsal), vytvoreno: plan.vytvoreno,
            cilPece: CIL(d.cil), kpr: d.kpr || null, limitace: pole(d.limity), diagnozy: txt(d.dg), funkcniStav: txt(d.funkce), alergie: txt(d.alergie),
            lekySOS: pole(d.sos), opioidy: pole(d.opioidy), medikace: pole(d.medikace), parenteralne: pole(d.parenteralni) } : null,
          garant: g ? { pracoviste: g.Poskytovatel, typ: g.Typ, telefon24: g.Telefon24, lekar: maska.znacka('OSOBA', g.Lekar), od: g.Od } : null,
          tym: tym.map((t) => ({ pracoviste: t.nazev, typ: t.typ, role: t.role, telefon24: t.telefon24, od: t.od })),
          kontakty: kontakty.map((k) => ({ jmeno: maska.znacka('OSOBA', k.jmeno), telefon: maska.znacka('TELEFON', k.tel), skupina: k.skupina, poznamka: txt(k.pozn) || null })),
          piny: piny.map((x) => ({ komu: maska.znacka('OSOBA', x.jmeno), role: x.role, vydan: x.vytvoreno })),
          lide: lide.map((x) => ({ jmeno: maska.znacka('OSOBA', x.jmeno), role: x.role, pracoviste: x.poskytovatel, maPin: !!x.maPin })),
          telefony: zarizeni.map((z) => ({ druh: z.rezim === 'PACIENT' ? 'Průkaz pacienta (vlastní telefon)' : 'telefon u lůžka', stav: z.stav, stitek: z.stitek, cislo: maska.znacka('TELEFON', z.telefon),
            sparovano: z.sparovano, posledniSpojeni: z.sync, baterie: z.baterie, verzeAplikace: z.verzeAplikace, zapisuVeFronte: z.fronta, verzePlanuVTelefonu: z.verzePlanu })),
          denik: denik.map((x) => ({ cas: x.cas, typ: x.typ, autor: maska.znacka('OSOBA', x.autor), role: x.role, overeno: !!x.overeno, text: txt(x.text) })),
          dokumenty: dokumenty.map((x) => ({ typ: x.typ, nazev: txt(x.nazev), datum: x.datum, pracoviste: x.pracoviste, vPrukazuPacienta: !!x.proPacienta })),
        };
      });
    }

    if (nazev === 'zapisy') {
      const dni = Math.min(Math.max(Number(vstup.dni) || 7, 1), 31);
      const id = vstup.pacient ? pacZ(vstup.pacient) : null;
      const typ = vstup.typ ? String(vstup.typ).slice(0, 60) : null;
      const rows = await db(async (q) => {
        const r = await q.all(`SELECT TOP 60 p.PacientID AS id, p.Jmeno AS jmeno, p.Prijmeni AS prijmeni, d.Typ AS typ, d.Text AS text, d.Autor AS autor, d.Role AS role, d.Overeno AS overeno, CONVERT(char(16), d.CasZapisu, 120) AS cas
          FROM dbo.A_KP_Denik d JOIN dbo.A_KP_Pacient p ON p.PacientID = d.PacientID
          WHERE d.CasZapisu >= DATEADD(day, -@dni, SYSDATETIME()) AND (@id IS NULL OR p.PacientID = @id) AND (@typ IS NULL OR d.Typ = @typ) AND ${VIDITELNI}
          ORDER BY d.CasZapisu DESC, d.DenikID DESC`, { dni, id, typ, admin: admin ? 1 : 0, ps: s.poskytovatelId });
        if (r.length) await audit(q, { uzivatelId: s.uzivatelId, kdo: s.jmeno, pacientId: id, akce: 'chat nápovědy: zápisy deníku', detail: `${r.length} zápisů za ${dni} dní`, ip: s.ip });
        return r;
      });
      return { dni, pocet: rows.length, zapisy: rows.map((x) => { const zp = maska.pacient(x); return { pacient: zp, cas: x.cas, typ: x.typ, autor: maska.znacka('OSOBA', x.autor), role: x.role, overeno: !!x.overeno, text: maska.text(x.text, { jmeno: x.jmeno, prijmeni: x.prijmeni }, zp) }; }) };
    }

    if (nazev === 'telefony') {
      const rows = await db((q) => q.all(`SELECT TOP 200 p.PacientID AS id, p.Jmeno AS jmeno, p.Prijmeni AS prijmeni, z.Rezim AS rezim, z.Stitek AS stitek, z.Telefon AS telefon,
          CONVERT(char(16), z.PosledniSync, 120) AS sync, DATEDIFF(minute, z.PosledniSync, SYSDATETIME()) AS minutOdSpojeni, z.Baterie AS baterie, z.VerzeAplikace AS verzeAplikace,
          z.DelkaFronty AS fronta, z.VerzePlanuVZarizeni AS verzePlanu, (SELECT MAX(v.Verze) FROM dbo.A_KP_PlanVerze v WHERE v.PacientID = p.PacientID) AS verzePlanuAktualni
        FROM dbo.A_KP_Zarizeni z JOIN dbo.A_KP_Pacient p ON p.PacientID = z.PacientID
        WHERE z.Stav = 'SPAROVANO' AND p.Stav = 'AKTIVNI' AND ${VIDITELNI} ORDER BY p.Prijmeni, p.Jmeno, z.ZarizeniID`, { admin: admin ? 1 : 0, ps: s.poskytovatelId }));
      const potiz = (z) => [z.baterie != null && z.baterie < 20 ? 'baterie' : null, z.rezim !== 'PACIENT' && (z.minutOdSpojeni == null || z.minutOdSpojeni > 720) ? 'dlouho bez spojení' : null,
        z.rezim !== 'PACIENT' && z.verzePlanuAktualni && z.verzePlanu !== z.verzePlanuAktualni ? 'starý plán v telefonu' : null, z.fronta > 0 ? 'neodeslané zápisy' : null].filter(Boolean);
      const vse = rows.map((z) => ({ pacient: maska.pacient(z), druh: z.rezim === 'PACIENT' ? 'Průkaz pacienta (vlastní telefon)' : 'telefon u lůžka', stitek: z.stitek, cislo: maska.znacka('TELEFON', z.telefon),
        posledniSpojeni: z.sync, baterie: z.baterie, verzeAplikace: z.verzeAplikace, zapisuVeFronte: z.fronta, verzePlanuVTelefonu: z.verzePlanu, verzePlanuAktualni: z.verzePlanuAktualni, potize: potiz(z) }));
      const out = vstup.problemy ? vse.filter((z) => z.potize.length) : vse;
      return { pocet: out.length, telefony: out.slice(0, 100) };
    }
    return { chyba: 'Neznámý nástroj' };
  } catch (e) {
    return ZAKAZ(e);
  }
}

export const POKYNY_DATA = `Jsi asistent centrální aplikace "Karta pacienta" (paliativní průkaz: krizový plán péče, který má pacient v telefonu u lůžka). Odpovídáš lékařům, sestrám a správcům organizace dvojím způsobem:
1. na obsluhu aplikace podle přiloženého návodu (kde co najít, jaký je postup, co znamená hláška);
2. na dotazy nad daty Karty pacienta pomocí nástrojů (pacienti, pacient, zapisy, telefony) – například kdo má plán po platnosti, jaký telefon má pacient, co se u pacienta dělo, kdo zapsal zhoršení, které telefony mají slabou baterii.

Pravidla:
- Odpovídej česky, stručně a věcně. Nejdřív odpověď, pak podrobnosti. Názvy obrazovek, záložek a tlačítek piš přesně jako v návodu.
- Údaje ber JEN z nástrojů a návodu, nic si nedomýšlej. Když nástroj vrátí chybu nebo nic, řekni to. Nástroje vracejí jen to, co přihlášený uživatel smí vidět – jiné pacienty neuvidíš a nenabízej je.
- Jsi jen pro čtení: nic nezapisuješ, neměníš ani neodesíláš. Když uživatel chce něco změnit, poraď postup v aplikaci podle návodu.
- Osoby, telefony, adresy a e-maily jsou nahrazené značkami v hranatých závorkách ([PACIENT_12], [JMENO_1], [OSOBA_3], [TELEFON_2], [ADRESA_1] …). Značky opisuj do odpovědi PŘESNĚ tak, jak jsou (aplikace je uživateli nahradí skutečnými údaji), nikdy je nevykládej, neměň ani nevymýšlej nové. Značku [JMENO_n] z dotazu předej nástroji pacienti v poli hledat.
- Když dotazu odpovídá víc pacientů, vypiš je a zeptej se, kterého uživatel myslí.
- Nedávej zdravotní ani právní rady, nedoporučuj léčbu ani dávkování – jen čti, co je v kartě. Při ohrožení života vždy odkaž na krizovou kartu a linku 155.
- Formát: prostý text, krátké odstavce, u seznamů řádky začínající "- " nebo "1.". Bez markdownových nadpisů a tabulek. Tučné jen výjimečně **hvězdičkami**.
- Návod obsahuje obrázky jako řádky ![popis](cesta) – nezmiňuj je a cesty neopisuj.
- Když odpovídáš z návodu, připoj na úplný konec samostatný řádek "Kapitola: 8. Telefon a PINy" (číslo a název kapitoly, nejvýš dvě na dvou řádcích). U odpovědí jen z dat řádek vynech, nebo uveď kapitolu obrazovky, kde to uživatel v aplikaci najde.`;

/**
 * Jeden dotaz chatu nad daty. zpravy = [{ role, text }] (už oříznuté), pacientiJmena = [{ id, jmeno, prijmeni }] viditelných pacientů.
 * Vrací { text, nastroju, odkazy: [{ id, jmeno }], blokovano? }.
 */
export async function dotazNadDaty({ s, db, zpravy, pacientiJmena, system, fetchFn = fetch, model = config.ai.model, klic = config.ai.apiKey, log = console }) {
  const maska = new Maska();
  const messages = [];
  for (const m of zpravy) {
    let t = m.text;
    // i předchozí odpovědi (už s vrácenými údaji) se maskují znovu – model nikdy nedostane skutečné jméno
    const r = maskujDotaz(t, pacientiJmena, maska);
    if (r.blokovano) {
      if (m === zpravy[zpravy.length - 1]) return { text: 'Dotaz obsahuje údaj, který nedokážu bezpečně skrýt (například rodné číslo v neobvyklém tvaru). Zeptejte se prosím jménem pacienta nebo kódem průkazu, bez rodného čísla.', nastroju: 0, odkazy: [], blokovano: true };
      t = '(zpráva vynechána)';
    } else t = r.text;
    const l = messages[messages.length - 1];
    if (l && l.role === m.role) l.content += '\n\n' + t; else messages.push({ role: m.role, content: t });
  }
  if (messages[0] && messages[0].role !== 'user') messages.shift();
  let nastroju = 0;
  const odpovedi = [];
  for (let kolo = 0; kolo < MAX_KOL; kolo++) {
    const r = await fetchFn('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': klic, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: 1500, system, tools: NASTROJE, messages }),
      signal: AbortSignal.timeout(60000),
    });
    if (!r.ok) throw new Error(`AI ${r.status}`);
    const d = await r.json();
    if (d.stop_reason === 'refusal') return { text: 'Na tohle nemůžu odpovědět. Zkuste dotaz přeformulovat.', nastroju, odkazy: [] };
    const bloky = d.content || [];
    const text = bloky.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
    if (text) odpovedi.push(text);
    const volani = bloky.filter((b) => b.type === 'tool_use');
    if (d.stop_reason !== 'tool_use' || !volani.length) break;
    messages.push({ role: 'assistant', content: bloky });
    const vysledky = [];
    for (const v of volani) {
      nastroju++;
      const out = await provedNastroj(v.name, v.input || {}, { s, db, maska });
      vysledky.push({ type: 'tool_result', tool_use_id: v.id, content: JSON.stringify(out).slice(0, 60000), ...(out && out.chyba ? { is_error: true } : {}) });
    }
    messages.push({ role: 'user', content: vysledky });
    if (kolo === MAX_KOL - 1) odpovedi.push('Dotaz byl příliš složitý – zkuste ho prosím rozdělit na menší.');
  }
  const surovy = odpovedi.length ? odpovedi[odpovedi.length - 1] : '';
  const odkazy = [];
  for (const z of new Set(surovy.match(/\[PACIENT_\d+\]/g) || [])) { const id = maska.pacientId(z); if (id && odkazy.length < 6) odkazy.push({ id, jmeno: maska.hodnota(z) }); }
  log.log(new Date().toISOString(), 'napoveda-data', `uživatel ${s.uzivatelId}`, `nástrojů ${nastroju}, značek ${Object.keys(maska.mapa).length} → ${surovy.length} znaků`);
  return { text: maska.obnov(surovy), nastroju, odkazy };
}
