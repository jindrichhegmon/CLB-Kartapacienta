// Zpráva do Průkazu (0.11.150): kód lékaře = PIN poskytovatele z agendy „Průkaz – poskytovatelé“ (Fakturace JHN, jhn-apps prukaz-overeni)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.KP_SECRET = 'x'.repeat(40);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-zprava-agenda-'));
process.env.KP_ZPRAVA_DATA = DATA;
process.env.KP_ZPRAVA_KODY = '11112222';
process.env.KP_PRUKAZ_OVERENI_URL = 'https://agenda.test/api/apps/prukaz-overeni';
process.env.KP_PRUKAZ_OVERENI_TOKEN = 't'.repeat(48);
delete process.env.ANTHROPIC_API_KEY;
const express = (await import('express')).default;
const { zprava } = await import('../src/routes/zprava.js');
const { overKodLekare, nactiUziti, souhrnUziti } = await import('../src/uziti.js');

/* napodobená agenda: PIN 48213907 = aktivní Nemocnice Test, 55556666 = neaktivní */
const dotazy = [];
let agendaDole = false;
const puvodniFetch = globalThis.fetch;
globalThis.fetch = async (url, o) => {
  if (!String(url).startsWith('https://agenda.test/')) return puvodniFetch(url, o);
  const b = JSON.parse(o.body); dotazy.push(b);
  if (agendaDole) throw new Error('connect ECONNREFUSED');
  if (b.tokenServeru !== 't'.repeat(48)) return new Response(JSON.stringify({ ok: false, error: 'Neplatný token serveru' }), { status: 401 });
  const p = b.heslo === '48213907' ? { id: 7, ico: '27661989', nazev: 'Nemocnice Test a.s.' } : null;
  return new Response(JSON.stringify({ ok: true, result: { platny: !!p, poskytovatel: p } }), { status: 200, headers: { 'content-type': 'application/json' } });
};

test('overKodLekare: kódy z .env bez dotazu, PIN poskytovatele u agendy, odpověď v paměti', async () => {
  assert.deepEqual(await overKodLekare('11112222'), { platny: true, zdroj: 'kody' });
  assert.equal(dotazy.length, 0, 'kód z .env se agendy neptá');
  const v = await overKodLekare('48213907');
  assert.deepEqual([v.platny, v.zdroj, v.ico, v.nazev], [true, 'agenda', '27661989', 'Nemocnice Test a.s.']);
  assert.equal(dotazy[0].akce, 'kod'); assert.equal(dotazy[0].heslo, '48213907', 'PIN jde v poli heslo (log jhn-apps ho skryje)');
  await overKodLekare('48213907'); assert.equal(dotazy.length, 1, 'druhý dotaz z paměti');
  assert.equal((await overKodLekare('55556666')).platny, false);
  assert.equal((await overKodLekare('1234')).platny, false);
  agendaDole = true;
  await assert.rejects(overKodLekare('99990000'), (e) => e.status === 503 && /nedostupné/.test(e.message));
  agendaDole = false;
});

test('/api/z s PINem poskytovatele: rozbor projde, ve spotřebě je IČO a ne PIN', async () => {
  const app = express(); app.use(express.json({ limit: '12mb' })); app.use('/api/z', zprava);
  const srv = app.listen(0); const url = `http://127.0.0.1:${srv.address().port}/api/z`;
  const log = []; const puvodniLog = console.log; console.log = (...a) => { log.push(a.join(' ')); };
  try {
    const post = (c, b) => fetch(url + c, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, d: await r.json() }));
    assert.equal((await post('/kod', { kod: '4821 3907' })).status, 200);
    assert.equal((await post('/kod', { kod: '55556666' })).status, 403, 'neaktivní / neznámý PIN neplatí');
    const pdf = fs.readFileSync(new URL('./zprava-medistar-ukazka.pdf', import.meta.url)).toString('base64');
    const r = await post('/rozbor', { kod: '48213907', mime: 'application/pdf', data: pdf });
    assert.equal(r.status, 200, JSON.stringify(r.d));
    const uz = nactiUziti();
    assert.equal(uz.length, 1); assert.equal(uz[0].ico, '27661989'); assert.equal(uz[0].kod, '');
    assert.doesNotMatch(fs.readFileSync(path.join(DATA, 'uziti.jsonl'), 'utf8'), /48213907/, 'PIN se do spotřeby nezapisuje');
    assert.doesNotMatch(log.join('\n'), /48213907/, 'ani do logu serveru');
    assert.match(log.join('\n'), /IČO 27661989/);
    assert.equal(souhrnUziti().radky[0].kod, 'IČO 27661989', 'souhrn po poskytovatelích');
    assert.equal((await post('/zasilka', { kod: '48213907', id: 'a'.repeat(64), sifra: Buffer.alloc(300, 7).toString('base64') })).status, 200);
  } finally { console.log = puvodniLog; srv.close(); }
});
