// Zpráva do Průkazu (0.11.151): každý rozbor přihlášeného poskytovatele se ohlásí agendě ve Fakturaci JHN – tokeny a cena, nic víc
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
process.env.KP_SECRET = 'x'.repeat(40);
process.env.KP_ZPRAVA_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-hlaseni-'));
process.env.KP_ZPRAVA_KODY = '11112222';
process.env.KP_PRUKAZ_OVERENI_TOKEN = 's'.repeat(40);
delete process.env.ANTHROPIC_API_KEY;
const dotazy = [];
const agenda = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => {
  const d = JSON.parse(b || '{}'); dotazy.push(d); res.setHeader('content-type', 'application/json');
  if (d.akce === 'over' && d.tokenPrihlaseni === 'aaa.bbb') return res.end(JSON.stringify({ ok: true, result: { poskytovatel: { ico: '12345678', nazev: 'Nemocnice Ukázka', mesto: 'Zlín' } } }));
  if (d.akce === 'rozbor' && d.tokenServeru === 's'.repeat(40)) return res.end(JSON.stringify({ ok: true, result: { ulozeno: true } }));
  if (d.akce === 'zasilka' && d.tokenServeru === 's'.repeat(40)) return res.end(JSON.stringify({ ok: true, result: { ulozeno: true } }));
  res.statusCode = 401; res.end(JSON.stringify({ ok: false, error: 'ne' }));
}); });
await new Promise((r) => agenda.listen(0, '127.0.0.1', r));
agenda.unref();
process.env.KP_PRUKAZ_OVERENI_URL = `http://127.0.0.1:${agenda.address().port}/api/apps/prukaz-overeni`;
const express = (await import('express')).default;
const { zprava } = await import('../src/routes/zprava.js');
const { nahlasRozbor, nahlasZasilku } = await import('../src/hlaseni.js');
const { nactiZasilky, souhrnUziti } = await import('../src/uziti.js');
const { config } = await import('../src/config.js');

test('nahlasRozbor: jen čísla ze spotřeby, token serveru a přihlášení; bez přihlášení nebo tokenu nic', async () => {
  const poslano = [];
  const volej = async (url, o) => { poslano.push(JSON.parse(o.body)); return { ok: true, status: 200 }; };
  const uz = { cas: '2026-11-28T15:00:00.000Z', kod: '', ico: '12345678', poskytovatel: 'Nemocnice Ukázka', kB: 210, ocr: true, zdroj: 'ai', model: 'm', vstup: 4000, vystup: 3000, volani: 1, usd: 0.038, kc: 0.836, sekund: 14 };
  assert.equal(await nahlasRozbor('aaa.bbb', uz, '198.51.100.7', { volej }), true);
  const b = poslano[0];
  assert.deepEqual([b.akce, b.tokenServeru, b.tokenPrihlaseni, b.vstup, b.vystup, b.kc, b.usd, b.ip], ['rozbor', 's'.repeat(40), 'aaa.bbb', 4000, 3000, 0.836, 0.038, '198.51.100.7']);
  assert.match(b.rozborId, /^[0-9a-f]{32}$/);
  assert.deepEqual(Object.keys(b).sort(), (['akce', 'cas', 'ip', 'kB', 'kc', 'model', 'ocr', 'rozborId', 'sekund', 'tokenPrihlaseni', 'tokenServeru', 'usd', 'volani', 'vstup', 'vystup', 'zdroj']).sort(), 'nic dalšího – ani název, ani obsah');
  assert.equal(await nahlasRozbor('', uz, 'x', { volej }), false, 'bez přihlášení (kód lékaře) se nehlásí');
  const t = config.prukazOvereniToken; config.prukazOvereniToken = '';
  assert.equal(await nahlasRozbor('aaa.bbb', uz, 'x', { volej }), false, 'bez tokenu serveru se nehlásí'); config.prukazOvereniToken = t;
  let n = 0;
  assert.equal(await nahlasRozbor('aaa.bbb', uz, 'x', { volej: async () => { n++; throw new Error('síť'); } }), false); assert.equal(n, 2, 'jeden opakovaný pokus');
});

test('/api/z/rozbor přihlášeného poskytovatele se ohlásí agendě (tokeny, cena), s kódem lékaře ne', async () => {
  const app = express(); app.use(express.json({ limit: '12mb' })); app.use('/api/z', zprava);
  const srv = app.listen(0); const url = `http://127.0.0.1:${srv.address().port}/api/z`;
  try {
    const post = (c, b, token) => fetch(url + c, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { 'x-prukaz-prihlaseni': token } : {}) }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, d: await r.json() }));
    const pdf = fs.readFileSync(new URL('./zprava-medistar-ukazka.pdf', import.meta.url)).toString('base64');
    dotazy.length = 0;
    assert.equal((await post('/rozbor', { mime: 'application/pdf', data: pdf }, 'aaa.bbb')).status, 200);
    for (let i = 0; i < 20 && !dotazy.some((d) => d.akce === 'rozbor'); i++) await new Promise((r) => setTimeout(r, 50));
    const h = dotazy.find((d) => d.akce === 'rozbor');
    assert.ok(h, 'rozbor ohlášen agendě');
    assert.equal(h.tokenPrihlaseni, 'aaa.bbb'); assert.equal(h.zdroj, 'lokalne'); assert.equal(h.kc, 0);
    assert.doesNotMatch(JSON.stringify(h), /Zkušební|Marie|C50|Furosemid/, 'žádný obsah zprávy ani pacient');
    dotazy.length = 0;
    assert.equal((await post('/rozbor', { kod: '11112222', mime: 'application/pdf', data: pdf })).status, 200);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(dotazy.filter((d) => d.akce === 'rozbor').length, 0, 'rozbor s dočasným kódem lékaře se agendě nehlásí');
  } finally { srv.close(); }
});

test('0.11.152: zpráva odeslaná do Průkazu a její převzetí se počítají poskytovateli – o pacientovi ani telefonu nic', async () => {
  const poslano = [];
  const volej = async (url, o) => { poslano.push(JSON.parse(o.body)); return { ok: true, status: 200 }; };
  const puvod = { zid: 'c'.repeat(32), odeslano: '2026-11-28T15:00:00.000Z', kod: '', ico: '12345678', poskytovatel: 'Nemocnice Ukázka', kB: 180, prihlaseni: 'aaa.bbb' };
  assert.equal(await nahlasZasilku(puvod, '', { volej }), true);
  assert.deepEqual(poslano[0], { akce: 'zasilka', tokenServeru: 's'.repeat(40), tokenPrihlaseni: 'aaa.bbb', zasilkaId: 'c'.repeat(32), cas: '2026-11-28T15:00:00.000Z', kB: 180 });
  assert.equal(await nahlasZasilku(puvod, '2026-11-28T15:04:00.000Z', { volej }), true);
  assert.deepEqual(Object.keys(poslano[1]).sort(), ['akce', 'cas', 'kB', 'prevzato', 'tokenPrihlaseni', 'tokenServeru', 'zasilkaId'], 'k převzetí jde jen čas – žádná IP, žádný údaj o telefonu');
  assert.equal(await nahlasZasilku({ ...puvod, prihlaseni: '' }, '', { volej }), false, 'zpráva odeslaná s kódem lékaře se agendě nehlásí');

  const app = express(); app.set('trust proxy', true); app.use(express.json({ limit: '12mb' })); app.use('/api/z', zprava);
  const srv = app.listen(0); const url = `http://127.0.0.1:${srv.address().port}/api/z`;
  try {
    const post = (c, b, h = {}) => fetch(url + c, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, d: await r.json() }));
    const sifra = Buffer.alloc(3000, 7).toString('base64'), ID = (n) => String(n).repeat(64);
    const pockej = async (podm) => { for (let i = 0; i < 40 && !podm(); i++) await new Promise((r) => setTimeout(r, 50)); };
    dotazy.length = 0;
    const o = await post('/zasilka', { id: ID('a'), sifra }, { 'x-prukaz-prihlaseni': 'aaa.bbb' });
    assert.equal(o.status, 200, JSON.stringify(o.d));
    assert.deepEqual(Object.keys(o.d).sort(), ['ok', 'platnostDo', 'velikost'], 'číslo zásilky pro počítání se aplikaci nevrací');
    await pockej(() => dotazy.some((d) => d.akce === 'zasilka'));
    const h1 = dotazy.find((d) => d.akce === 'zasilka');
    assert.ok(h1 && !h1.prevzato, 'odeslání ohlášeno agendě'); assert.match(h1.zasilkaId, /^[0-9a-f]{32}$/); assert.equal(h1.kB, 3);
    assert.equal(nactiZasilky().filter((z) => z.typ === 'odeslano').length, 1);
    dotazy.length = 0;
    const v = await post('/vyzvednout', { id: ID('a') }, { 'x-forwarded-for': '203.0.113.77' });   // telefon pacienta
    assert.equal(v.status, 200); assert.deepEqual(Object.keys(v.d).sort(), ['lekar', 'ok', 'sifra']);
    await pockej(() => dotazy.some((d) => d.akce === 'zasilka'));
    const h2 = dotazy.find((d) => d.akce === 'zasilka');
    assert.ok(h2 && h2.prevzato, 'převzetí ohlášeno agendě'); assert.equal(h2.zasilkaId, h1.zasilkaId); assert.equal(h2.cas, h1.cas);
    /* druhá zpráva: odeslaná, ale zrušená (nepřevzatá); třetí s kódem lékaře – jen do místního záznamu */
    await post('/zasilka', { id: ID('b'), sifra }, { 'x-prukaz-prihlaseni': 'aaa.bbb' }); await post('/zasilka/zrusit', { id: ID('b') });
    assert.equal((await post('/vyzvednout', { id: ID('b') })).status, 404);
    dotazy.length = 0;
    await post('/zasilka', { kod: '11112222', id: ID('c'), sifra }); await post('/vyzvednout', { id: ID('c') });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(dotazy.filter((d) => d.akce === 'zasilka').length, 0, 's kódem lékaře se agendě nehlásí');
    const zaznam = nactiZasilky(), text = JSON.stringify(zaznam) + JSON.stringify([h1, h2]);
    assert.deepEqual(zaznam.map((z) => z.typ), ['odeslano', 'prevzato', 'odeslano', 'odeslano', 'prevzato']);
    assert.doesNotMatch(text, /203\.0\.113\.77/, 'IP telefonu pacienta se nikam nezapisuje');
    assert.ok(!text.includes(ID('a')) && !text.includes(sifra.slice(0, 40)), 'ani číslo zásilky z kódu zprávy, ani obsah');
    assert.ok(!JSON.stringify(zaznam).includes('aaa.bbb'), 'přihlášení poskytovatele se do souboru nezapisuje');
    const s = souhrnUziti([], zaznam);
    const posk = s.radky.find((r) => r.kod === 'IČO 12345678'), kod = s.radky.find((r) => r.kod === '11112222');
    assert.deepEqual([posk.odeslano, posk.prevzato, posk.poskytovatel], [2, 1, 'Nemocnice Ukázka']);
    assert.deepEqual([kod.odeslano, kod.prevzato], [1, 1]); assert.deepEqual([s.celkem.odeslano, s.celkem.prevzato, s.celkem.rozboru], [3, 2, 0]);
  } finally { srv.close(); }
});
