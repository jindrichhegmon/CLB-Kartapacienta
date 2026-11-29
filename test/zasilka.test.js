// Zpráva do Průkazu (0.11.148): bez přihlášení a bez Karty pacienta – rozbor zprávy bez identity, jednorázová zašifrovaná zásilka, CORS
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
process.env.KP_SECRET = 'x'.repeat(40);
import os from 'node:os';
import path from 'node:path';
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-zprava-'));
process.env.KP_ZPRAVA_DATA = DATA;   // spotřeba do dočasné složky
process.env.KP_ZPRAVA_KODY = '11112222, 33334444';
// napodobená agenda Průkaz – poskytovatelé (jhn-apps prukaz-overeni): platí jen přihlášení „aaa.bbb“, „neaktivni.x“ = deaktivovaný
import http from 'node:http';
const dotazyAgendy = [];
const agenda = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => {
  const d = JSON.parse(b || '{}'); dotazyAgendy.push(d); res.setHeader('content-type', 'application/json');
  if (d.akce === 'over' && d.tokenPrihlaseni === 'aaa.bbb') return res.end(JSON.stringify({ ok: true, result: { poskytovatel: { ico: '12345678', nazev: 'Nemocnice Ukázka', mesto: 'Zlín' } } }));
  res.statusCode = d.tokenPrihlaseni === 'neaktivni.x' ? 403 : 401; res.end(JSON.stringify({ ok: false, error: 'ne' }));
}); });
await new Promise((r) => agenda.listen(0, '127.0.0.1', r));
agenda.unref();
process.env.KP_PRUKAZ_OVERENI_URL = `http://127.0.0.1:${agenda.address().port}/api/apps/prukaz-overeni`;
delete process.env.ANTHROPIC_API_KEY;   // rozbor podle pravidel – zkouška nic neposílá ven
const { zalozZasilku, vyzvedniZasilku, zrusZasilku, cekaZasilka, ZASILKA_PLATNOST_MS, ZASILKA_MAX_ZNAKU } = await import('../src/zasilka.js');
const { corsPovolen } = await import('../src/cors.js');
const express = (await import('express')).default;
const { zprava } = await import('../src/routes/zprava.js');
const { platnyKod, zapisUziti, nactiUziti, souhrnUziti } = await import('../src/uziti.js');
const { cenaAi } = await import('../src/ai.js');

const sifra = Buffer.alloc(300, 7).toString('base64');
const ID = (n) => String(n).repeat(64).slice(0, 64);

test('zásilka: vydá se jen jednou a jen 30 minut; id je jen otisk kódu', () => {
  const t0 = Date.UTC(2026, 10, 28, 10);
  const z = zalozZasilku({ id: ID('a'), sifra }, t0);
  assert.equal(z.platnostDo, new Date(t0 + ZASILKA_PLATNOST_MS).toISOString());
  assert.throws(() => zalozZasilku({ id: ID('a'), sifra }, t0), /už se používá/);
  assert.equal(cekaZasilka(ID('a'), t0), true);
  assert.equal(vyzvedniZasilku(ID('a'), t0 + 1000).sifra, sifra);
  assert.equal(vyzvedniZasilku(ID('a'), t0 + 2000), null, 'podruhé už ne');
  assert.equal(cekaZasilka(ID('a'), t0 + 2000), false);
  zalozZasilku({ id: ID('b'), sifra }, t0);
  assert.equal(vyzvedniZasilku(ID('b'), t0 + ZASILKA_PLATNOST_MS + 1), null, 'po 30 minutách vypršela');
  zalozZasilku({ id: ID('c'), sifra }, t0);
  assert.equal(zrusZasilku(ID('c')), true); assert.equal(vyzvedniZasilku(ID('c'), t0), null);
});

test('zásilka: přijme jen platné id a base64 šifru rozumné velikosti', () => {
  assert.throws(() => zalozZasilku({ id: 'ABCD-1234', sifra }), /Neplatné číslo zásilky/, 'samotný kód (klíč) na server nesmí');
  assert.throws(() => zalozZasilku({ id: ID('d'), sifra: '' }), /Chybí zašifrovaná zpráva/);
  assert.throws(() => zalozZasilku({ id: ID('d'), sifra: '{"dg":"C50 karcinom prsu"}'.repeat(5) }), /Chybí zašifrovaná zpráva/, 'nešifrovaný JSON neprojde');
  assert.throws(() => zalozZasilku({ id: ID('d'), sifra: 'A'.repeat(ZASILKA_MAX_ZNAKU + 4) }), /příliš velká/);
});

test('CORS: Zpráva do Průkazu smí jen /api/z/* (rozbor, zásilka), Průkaz jen vyzvednout; nic z Karty pacienta', () => {
  const zp = 'https://zprava-do-prukazu.netlify.app', pr = 'https://dialogusprukaz.netlify.app';
  for (const c of ['/api/z/kod', '/api/z/rozbor', '/api/z/zasilka', '/api/z/zasilka/stav', '/api/z/zasilka/zrusit']) assert.equal(corsPovolen(zp, c), true, c);
  for (const c of ['/api/c/login', '/api/c/ai/rozbor-souboru', '/api/c/pacient/5', '/api/d/sync', '/api/z/vyzvednout']) assert.equal(corsPovolen(zp, c), false, c);
  assert.equal(corsPovolen(pr, '/api/z/vyzvednout'), true);
  assert.equal(corsPovolen(pr, '/api/z/rozbor'), false);
  assert.equal(corsPovolen('https://cizi.example', '/api/z/rozbor'), false);
});

test('rozbor zprávy bez přihlášení: vrátí diagnózy a léky, ale ne jméno ani identitu pacienta', async () => {
  const app = express(); app.use(express.json({ limit: '12mb' })); app.use('/api/z', zprava);
  const srv = app.listen(0); const url = `http://127.0.0.1:${srv.address().port}/api/z`;
  try {
    const post = (c, b) => fetch(url + c, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, d: await r.json() }));
    const pdf = fs.readFileSync(new URL('./zprava-medistar-ukazka.pdf', import.meta.url)).toString('base64');
    // 0.11.149: bez platného kódu lékaře se zpráva nečte
    assert.equal((await post('/rozbor', { mime: 'application/pdf', data: pdf })).status, 403);
    const spatny = await post('/rozbor', { kod: '99999999', mime: 'application/pdf', data: pdf });
    assert.equal(spatny.status, 403); assert.match(spatny.d.chyba, /kód lékaře neplatí/);
    assert.equal((await post('/kod', { kod: '11112222' })).status, 200);
    assert.equal((await post('/kod', { kod: '1111 2222' })).status, 200, 'mezera v kódu nevadí');
    assert.equal(nactiUziti().length, 0, 'odmítnutý rozbor se nepočítá');
    const r = await post('/rozbor', { kod: '11112222', mime: 'application/pdf', nazev: 'zprava.pdf', data: pdf });
    assert.equal(r.status, 200, JSON.stringify(r.d));
    const uz = nactiUziti();
    assert.equal(uz.length, 1); assert.equal(uz[0].kod, '11112222'); assert.equal(uz[0].zdroj, 'lokalne'); assert.equal(uz[0].kc, 0, 'rozbor bez AI nic nestojí');
    assert.doesNotMatch(JSON.stringify(uz), /Zkušební|C50|Furosemid/, 've spotřebě není obsah zprávy ani jméno');
    const s = JSON.stringify(r.d);
    assert.match(s, /C50/); assert.match(s, /Furosemid/);
    assert.doesNotMatch(s, /Zkušební|Marie|1946|identita|anonymniText/, 'jméno, datum narození ani anonymizovaný text se nevrací');
    assert.equal((await post('/rozbor', { kod: '33334444', mime: 'text/html', data: 'eA==' })).status, 400);
    // zásilka přes HTTP: založit → stav → vyzvednout jednou
    assert.equal((await post('/zasilka', { id: ID('e'), sifra })).status, 403, 'zásilku vytvoří jen držitel kódu lékaře');
    assert.equal((await post('/zasilka', { kod: '11112222', id: ID('e'), sifra })).status, 200);
    assert.equal((await post('/zasilka/stav', { id: ID('e') })).d.ceka, true);
    const vyd = (await post('/vyzvednout', { id: ID('e') })).d;
    assert.equal(vyd.sifra, sifra); assert.equal(vyd.lekar, true, 'zásilka nese příznak ověřeno lékařem');
    const znovu = await post('/vyzvednout', { id: ID('e') });
    assert.equal(znovu.status, 404); assert.match(znovu.d.chyba, /30 minut a jen jednou/);
    assert.equal((await post('/vyzvednout', { id: 'x' })).status, 400);
  } finally { srv.close(); }
});

test('kód lékaře a spotřeba: cena z tokenů, souhrn po kódech a měsících, hádání kódu se zastaví', async () => {
  assert.equal(platnyKod('11112222'), true); assert.equal(platnyKod('1111222'), false); assert.equal(platnyKod('55556666'), false, 'platí jen kódy z konfigurace');
  // Claude Sonnet 5.5: 2 USD / milion vstupních a 10 USD / milion výstupních tokenů
  assert.equal(cenaAi(1_000_000, 0), 2); assert.equal(cenaAi(0, 1_000_000), 10);
  assert.ok(Math.abs(cenaAi(4000, 3000) - 0.038) < 1e-9);
  fs.rmSync(path.join(DATA, 'uziti.jsonl'), { force: true });
  zapisUziti({ kod: '11112222', bajtu: 200_000, ocr: true, zdroj: 'ai', model: 'm', vstup: 4000, vystup: 3000, volani: 1, usd: cenaAi(4000, 3000), sekund: 14 });
  zapisUziti({ kod: '11112222', bajtu: 50_000, zdroj: 'ai', vstup: 2000, vystup: 1000, volani: 1, usd: cenaAi(2000, 1000), sekund: 9 });
  zapisUziti({ kod: '33334444', bajtu: 10_000, zdroj: 'lokalne', sekund: 1 });
  const s = souhrnUziti();
  assert.equal(s.celkem.rozboru, 3); assert.equal(s.celkem.sAi, 2);
  assert.equal(s.celkem.kc, Math.round((0.038 + 0.014) * 22 * 100) / 100, 'přepočet kurzem 22 Kč/USD');
  const a = s.radky.find((x) => x.kod === '11112222'); assert.equal(a.rozboru, 2); assert.equal(a.vstup, 6000); assert.equal(a.prumerKc, Math.round((a.kc / 2) * 100) / 100);
  assert.equal(s.radky.find((x) => x.kod === '33334444').kc, 0);

  // deset špatných kódů z jedné adresy → další pokus se odmítne i se správným kódem
  const app = express(); app.use(express.json()); app.use('/api/z', zprava);
  const srv = app.listen(0); const url = `http://127.0.0.1:${srv.address().port}/api/z/kod`;
  try {
    const zkus = (kod) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' }, body: JSON.stringify({ kod }) }).then((r) => r.status);
    const stavy = []; for (let i = 0; i < 12; i++) stavy.push(await zkus(String(10000000 + i)));
    assert.ok(stavy.slice(0, 10).every((x) => x === 403)); assert.equal(stavy[10], 429);
    assert.equal(await zkus('11112222'), 429, 'po zablokování neprojde ani správný kód');
  } finally { srv.close(); }
});

test('poskytovatel z databáze fakturace (0.11.150): přihlášení ověří agenda, rozbor se počítá jeho IČO, zásilka je od lékaře', async () => {
  const { overPoskytovatele, zapomenOvereni } = await import('../src/poskytovatel.js');
  zapomenOvereni(); dotazyAgendy.length = 0;
  assert.deepEqual(await overPoskytovatele('aaa.bbb'), { ico: '12345678', nazev: 'Nemocnice Ukázka', mesto: 'Zlín' });
  await overPoskytovatele('aaa.bbb');
  assert.equal(dotazyAgendy.length, 1, 'kladné ověření se 2 minuty pamatuje – agendy se neptáme při každém kroku');
  await assert.rejects(overPoskytovatele('neplatny.token'), (e) => e.status === 401);
  await assert.rejects(overPoskytovatele('neaktivni.x'), (e) => e.status === 403 && /není aktivní/.test(e.message));
  await assert.rejects(overPoskytovatele('<script>'), (e) => e.status === 401, 'nesmysl se agendě ani neposílá');
  await assert.rejects(overPoskytovatele('ccc.ddd', { volej: async () => { throw new Error('síť'); } }), (e) => e.status === 503, 'nedostupná agenda = nepustit');

  const app = express(); app.use(express.json({ limit: '12mb' })); app.use('/api/z', zprava);
  const srv = app.listen(0); const url = `http://127.0.0.1:${srv.address().port}/api/z`;
  try {
    const post = (c, b, token) => fetch(url + c, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.7', ...(token ? { 'x-prukaz-prihlaseni': token } : {}) }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, d: await r.json() }));
    const pdf = fs.readFileSync(new URL('./zprava-medistar-ukazka.pdf', import.meta.url)).toString('base64');
    assert.deepEqual((await post('/pristup', {}, 'aaa.bbb')).d.poskytovatel, { ico: '12345678', nazev: 'Nemocnice Ukázka' });
    assert.equal((await post('/rozbor', { mime: 'application/pdf', data: pdf }, 'neplatny.token')).status, 401);
    fs.rmSync(path.join(DATA, 'uziti.jsonl'), { force: true }); fs.rmSync(path.join(DATA, 'zasilky.jsonl'), { force: true });   // zásilky z předchozích zkoušek
    const r = await post('/rozbor', { mime: 'application/pdf', data: pdf }, 'aaa.bbb');
    assert.equal(r.status, 200, JSON.stringify(r.d));
    const uz = nactiUziti();
    assert.equal(uz.length, 1); assert.equal(uz[0].ico, '12345678'); assert.equal(uz[0].poskytovatel, 'Nemocnice Ukázka'); assert.equal(uz[0].kod, '');
    assert.equal(souhrnUziti().radky[0].kod, 'IČO 12345678'); assert.equal(souhrnUziti().radky[0].poskytovatel, 'Nemocnice Ukázka');
    assert.equal((await post('/zasilka', { id: ID('f'), sifra }, 'aaa.bbb')).status, 200);
    assert.equal((await post('/vyzvednout', { id: ID('f') })).d.lekar, true);
    const sz = souhrnUziti().radky[0];
    assert.deepEqual([sz.kod, sz.rozboru, sz.odeslano, sz.prevzato], ['IČO 12345678', 1, 1, 1], '0.11.152: odeslaná a převzatá zpráva se počítá poskytovateli vedle rozborů');
    assert.equal((await post('/zasilka', { id: ID('9'), sifra }, 'neaktivni.x')).status, 403, 'deaktivovaný poskytovatel nic neodešle');
  } finally { srv.close(); }
});
