// 0.11.154: hlas ze serveru v chatu nápovědy (ElevenLabs, jako nápověda Ordinace v PéčeDoma) – do služby smí jen text bez údajů pacientů
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.KP_SECRET = 'x'.repeat(40);
// nastavení hlasu se přebírá ze sdíleného .env jhn-apps na stejném serveru (stejný hlas jako v Ordinaci)
const jhn = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kp-hlas-')), '.env');
fs.writeFileSync(jhn, 'CENTRUM_ELEVENLABS_KEY=tajny-klic-123\nCENTRUM_HLAS_ID=AbCdEf1234567890XyZ\nCENTRUM_HLAS_NAZEV=Ivča\nCENTRUM_HLAS_RYCHLOST=0.9\n');
process.env.JHN_APPS_ENV = jhn;
for (const k of ['KP_HLAS', 'KP_ELEVENLABS_KEY', 'KP_HLAS_ID', 'KP_HLAS_NAZEV', 'KP_HLAS_MODEL', 'KP_HLAS_RYCHLOST', 'KP_HLAS_MAX_ZNAKU_DEN']) delete process.env[k];
const { config } = await import('../src/config.js');
const H = await import('../src/hlas.js');

const NAVOD = '## 8. Telefon a PINy\n\nTelefon spárujete v detailu pacienta v záložce Telefon a PINy. Klikněte na Spárovat telefon. Linka 155. Ukázkové číslo +420 777 000 123.\n\n## 11. Lidé a týmy\n\nPartnera přidáte tlačítkem Přidat partnera.';
const ODPOVED = 'Telefon spárujete v záložce **Telefon a PINy**. Potom klikněte na Spárovat telefon.\n\nKapitola: 8. Telefon a PINy';
const zvuk = (poslano) => async (url, o) => { poslano.push({ url, klic: o.headers['xi-api-key'], telo: JSON.parse(o.body) }); return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }; };

test('nastavení hlasu se převezme z jhn-apps, klíč se nikam nevypisuje', () => {
  assert.equal(config.hlas.nazev, 'Ivča'); assert.equal(config.hlas.id, 'AbCdEf1234567890XyZ'); assert.equal(config.hlas.rychlost, 0.9);
  assert.equal(config.hlas.model, 'eleven_multilingual_v2'); assert.ok(H.hlasDostupny());
  assert.ok(!H.hlasDostupny({ ...H.hlasNastaveni(), klic: '' }) && !H.hlasDostupny({ ...H.hlasNastaveni(), vypnuto: true }) && !H.hlasDostupny({ ...H.hlasNastaveni(), id: 'x y' }));
});

test('odpověď z návodu dostane podpis; čte se bez řádku Kapitola a bez hvězdiček', () => {
  const h = H.hlasNapovedy({ kdo: 'T|uživatel 5', odpoved: ODPOVED, dotazy: ['Jak spáruji telefon?'], znalosti: NAVOD, jmena: ['Josef', 'Příkladný'] });
  assert.equal(h.nazev, 'Ivča');
  assert.equal(h.text, 'Telefon spárujete v záložce Telefon a PINy. Potom klikněte na Spárovat telefon.');
  assert.match(h.podpis, /^[0-9a-f]{40}$/);
  assert.ok(H.overPodpisHlasu('T|uživatel 5', h.text, h.podpis));
  assert.ok(!H.overPodpisHlasu('T|uživatel 6', h.text, h.podpis), 'podpis patří jednomu tazateli');
  assert.ok(!H.overPodpisHlasu('T|uživatel 5', h.text + ' Pan Novák.', h.podpis), 'podpis patří přesnému textu');
  assert.equal(H.hlasNapovedy({ kdo: 'k', odpoved: ODPOVED, znalosti: NAVOD }, { ...H.hlasNastaveni(), klic: '' }), null, 'bez nastaveného hlasu nic');
});

test('podpis nedostane odpověď se jménem pacienta, se slovem z dotazu mimo návod, s cizím číslem ani se značkou anonymizace', () => {
  const zaklad = { kdo: 'T|uživatel 5', znalosti: NAVOD, dotazy: ['Jak spáruji telefon?'], jmena: ['Josef', 'Příkladný', 'Marie', 'Zkušební'] };
  const smi = (odpoved, dalsi = {}) => !!H.hlasNapovedy({ ...zaklad, odpoved, ...dalsi });
  assert.ok(smi('Telefon spárujete v záložce Telefon a PINy.'));
  assert.ok(!smi('Telefon pana Příkladného spárujete v záložce Telefon a PINy.'), 'příjmení pacienta i ve skloněném tvaru');
  assert.ok(!smi('Paní Marii spárujete telefon v záložce Telefon a PINy.'), 'křestní jméno pacienta');
  assert.ok(!smi('U paní Vomáčkové klikněte na Spárovat telefon.', { dotazy: ['jak spáruji telefon paní vomáčkové'] }), 'jméno z dotazu, i když bylo napsané malým písmenem');
  assert.ok(smi('Klikněte na Spárovat telefon.', { dotazy: ['jak spáruji telefon paní vomáčkové'] }), 'když jméno z dotazu v odpovědi není, číst se smí');
  assert.ok(!smi('Zavolejte na 603 123 456 a klikněte na Spárovat telefon.'), 'číslo, které není z návodu');
  assert.ok(smi('Ukázkové číslo je +420 777 000 123, při ohrožení života linka 155.'), 'číslo z návodu');
  assert.ok(!smi('Pacient [OSOBA_1] dostane odkaz.'), 'značka anonymizace');
  assert.ok(smi('Partnera přidáte tlačítkem Přidat partnera.', { jmena: ['Partner', 'Telefon'] }), 'běžná slova návodu nejsou jméno, ani když se tak pacient jmenuje');
});

test('do ElevenLabs jde jen podepsaný text nebo pevná věta; ostatní 403 a nic se neodešle', async () => {
  H.zapomenHlas();
  const poslano = [], volej = zvuk(poslano);
  const h = H.hlasNapovedy({ kdo: 'T|uživatel 5', odpoved: ODPOVED, dotazy: [], znalosti: NAVOD });
  await assert.rejects(H.prectiHlasem({ kdo: 'T|uživatel 5', text: 'Pan Příkladný má telefon 603 123 456.' }, { volej }), (e) => e.status === 403);
  await assert.rejects(H.prectiHlasem({ kdo: 'T|uživatel 5', text: 'Pan Příkladný má telefon 603 123 456.', podpis: h.podpis }, { volej }), (e) => e.status === 403);
  await assert.rejects(H.prectiHlasem({ kdo: 'T|uživatel 9', text: h.text, podpis: h.podpis }, { volej }), (e) => e.status === 403);
  assert.equal(poslano.length, 0, 'bez platného podpisu se služba vůbec nevolá');
  const r = await H.prectiHlasem({ kdo: 'T|uživatel 5', text: h.text, podpis: h.podpis }, { volej });
  assert.deepEqual([r.mime, r.audio, r.znaku], ['audio/mpeg', Buffer.from([1, 2, 3]).toString('base64'), h.text.length]);
  assert.equal(poslano.length, 1);
  assert.match(poslano[0].url, /^https:\/\/api\.elevenlabs\.io\/v1\/text-to-speech\/AbCdEf1234567890XyZ\?/);
  assert.equal(poslano[0].klic, 'tajny-klic-123');
  assert.deepEqual(poslano[0].telo, { text: h.text, model_id: 'eleven_multilingual_v2', voice_settings: { speed: 0.9 } });
  assert.ok(!JSON.stringify(r).includes('tajny-klic'), 'klíč se stránce nevrací');
  const znovu = await H.prectiHlasem({ kdo: 'T|uživatel 5', text: h.text, podpis: h.podpis }, { volej });
  assert.ok(znovu.zPameti && poslano.length === 1, 'stejný text se podruhé čte z paměti');
  await H.prectiHlasem({ kdo: 'T|telefon 3', text: H.FRAZE[0] }, { volej });
  assert.equal(poslano.at(-1).telo.text, 'Nebylo rozumět. Zkuste to prosím znovu.');
});

test('vypnutý hlas 503, chyba služby 502, denní strop 429; telefon se čte po číslicích', async () => {
  H.zapomenHlas();
  const n = H.hlasNastaveni(), poslano = [];
  await assert.rejects(H.prectiHlasem({ kdo: 'k', text: H.FRAZE[0] }, { volej: zvuk(poslano), n: { ...n, vypnuto: true } }), (e) => e.status === 503);
  await assert.rejects(H.prectiHlasem({ kdo: 'k', text: H.FRAZE[0] }, { volej: async () => ({ ok: false, status: 401, text: async () => 'unauthorized' }) }), (e) => e.status === 502);
  await assert.rejects(H.prectiHlasem({ kdo: 'k', text: H.FRAZE[0] }, { volej: async () => { throw new Error('síť'); } }), (e) => e.status === 502);
  H.zapomenHlas();
  await assert.rejects(H.prectiHlasem({ kdo: 'k', text: H.FRAZE[0] }, { volej: zvuk(poslano), n: { ...n, maxDen: 10 } }), (e) => e.status === 429);
  assert.equal(poslano.length, 0);
  assert.equal(H.textProHlas('Volejte **+420 777 000 123** nebo https://example.cz/x.'), 'Volejte plus čtyři dva nula, sedm sedm sedm, nula nula nula, jedna dva tři, nebo odkaz');
  const dlouhy = H.textProHlas('Věta o spárování telefonu. '.repeat(80));
  assert.ok(dlouhy.length < H.HLAS_MAX_ZNAKU + 60 && dlouhy.endsWith('Zbytek odpovědi si prosím přečtěte v chatu.'));
});

test('cesta přes server: dotaz vrátí podpis, /hlas přečte jen podepsaný text, bez přihlášení 401', async () => {
  H.zapomenHlas();
  delete process.env.ANTHROPIC_API_KEY; config.ai.apiKey = '';   // odpověď z návodu bez AI (lokální hledání)
  const { default: express } = await import('express');
  const { napoveda } = await import('../src/routes/napoveda.js');
  const { podepis } = await import('../src/crypto.js');
  const app = express(); app.use(express.json()); app.use('/api/napoveda', napoveda);
  app.use((e, req, res, next) => { res.status(e.status || 500).json({ ok: false, chyba: e.message }); });   // eslint-disable-line no-unused-vars
  const srv = app.listen(0); const zaklad = `http://127.0.0.1:${srv.address().port}/api/napoveda`;
  const session = podepis({ typ: 'superadmin' }, 600);
  const puvodniFetch = globalThis.fetch, poslano = [];
  globalThis.fetch = async (url, o) => (String(url).startsWith('https://api.elevenlabs.io/') ? zvuk(poslano)(url, o) : puvodniFetch(url, o));
  const volej = async (cesta, body, s = session) => { const r = await puvodniFetch(zaklad + cesta, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(s ? { authorization: 'Bearer ' + s } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, d: await r.json() }; };
  try {
    assert.equal((await volej('/hlas-stav', null, '')).status, 401);
    assert.equal((await volej('/hlas', { text: H.FRAZE[0] }, '')).status, 401);
    assert.deepEqual((await volej('/hlas-stav')).d.hlas, { nazev: 'Ivča' });
    const o = (await volej('/dotaz', { zpravy: [{ role: 'user', text: 'Jak spáruji telefon s kartou?' }], aplikace: 'centrala', hlasem: true })).d;
    assert.match(o.text, /Kapitola: \d+\./);
    assert.ok(o.hlas && o.hlas.nazev === 'Ivča' && /^[0-9a-f]{40}$/.test(o.hlas.podpis) && !/Kapitola:/.test(o.hlas.text), 'odpověď z návodu smí přečíst hlas ze serveru');
    assert.equal((await volej('/hlas', { text: o.hlas.text + ' Pan Novák.', podpis: o.hlas.podpis })).status, 403);
    assert.equal(poslano.length, 0);
    const z = await volej('/hlas', { text: o.hlas.text, podpis: o.hlas.podpis });
    assert.equal(z.status, 200); assert.equal(z.d.mime, 'audio/mpeg'); assert.ok(z.d.audio);
    assert.equal(poslano.length, 1); assert.ok(o.hlas.text.startsWith(poslano[0].telo.text.slice(0, 200)));
  } finally { globalThis.fetch = puvodniFetch; srv.close(); }
});
