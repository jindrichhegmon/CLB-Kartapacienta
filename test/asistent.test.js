// 0.11.158: chat nad nápovědou i daty v centrále – do AI jen značky, uživatel dostane skutečné údaje, nástroje jen nad viditelnými pacienty
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.KP_SECRET = process.env.KP_SECRET || 'x'.repeat(40);
const A = await import('../src/asistent.js');

const PACIENTI = [{ id: 12, jmeno: 'Jana', prijmeni: 'Zkušební' }, { id: 13, jmeno: 'Petr', prijmeni: 'Zkušební' }, { id: 20, jmeno: 'Karel', prijmeni: 'Malý' }];
const S = { uzivatelId: 5, jmeno: 'MUDr. Test', role: ['lekar'], poskytovatelId: 3, ip: '1.2.3.4' };
const ROWS = [
  { id: 12, kod: 'KP-AAA', jmeno: 'Jana', prijmeni: 'Zkušební', rok: 1944, stav: 'AKTIVNI', telefonKarty: '777123456', telefonu: 1, prukazu: 0, baterie: 12, platnostDo: '2026-12-20', garant: 'Hospic Test' },
  { id: 13, kod: 'KP-BBB', jmeno: 'Petr', prijmeni: 'Zkušební', rok: 1950, stav: 'AKTIVNI', telefonKarty: '', telefonu: 0, prukazu: 0, garant: 'Hospic Test' },
];

test('celé jméno jednoho pacienta = [PACIENT_id], samotné příjmení = [JMENO_n], obyčejné slovo se nemění', () => {
  const m = new A.Maska();
  const r = A.maskujDotaz('Jaký telefon má Jana Zkušební? A co Zkušebních? Je to malý pokoj, volejte 777 123 456 do 11. 12. 2026.', PACIENTI, m);
  assert.equal(r.blokovano, false);
  assert.match(r.text, /\[PACIENT_12\]/);
  assert.match(r.text, /\[JMENO_1\]/);
  assert.match(r.text, /malý pokoj/);
  assert.match(r.text, /\[TELEFON_\d+\]/);
  assert.match(r.text, /11\. 12\. 2026/, 'datum zůstává');
  assert.doesNotMatch(r.text, /Zkušeb|777/);
  assert.equal(m.obnov(r.text).includes('Zkušební Jana'), true);
});

test('rodné číslo se do AI nedostane', () => {
  const r = A.maskujDotaz('Pacient 445566/7788 – jaký má plán?', PACIENTI, new A.Maska());
  assert.ok(r.blokovano || !/445566/.test(r.text));
});

test('dotaz s nástrojem: model vidí jen značky, uživatel dostane skutečné údaje a odkaz na pacienta', async () => {
  const poslano = [];
  let kolo = 0;
  const fetchFn = async (url, o) => {
    poslano.push(o.body); kolo++;
    const odpoved = kolo === 1
      ? { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'pacienti', input: { hledat: JSON.parse(o.body).messages[0].content.match(/\[JMENO_\d+\]/)[0], upozorneni: true } }] }
      : { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Pacienti se jménem: [PACIENT_12] (telefon [TELEFON_1]) a [PACIENT_13].\n\nKapitola: 3. Přehled pacientů' }] };
    return { ok: true, json: async () => odpoved };
  };
  const sql = [];
  const db = async (fn) => fn({ all: async (t, p) => { sql.push({ t, p }); return ROWS; }, one: async () => null, exec: async () => 1 });
  const r = await A.dotazNadDaty({ s: S, db, zpravy: [{ role: 'user', text: 'Jaký telefon mají Zkušební?' }], pacientiJmena: PACIENTI, system: 'x', fetchFn, model: 'm', klic: 'k', log: { log() {} } });
  for (const b of poslano) { assert.doesNotMatch(b, /Zkušeb|777123456|1944/, 'do AI nesmí jméno, telefon ani rok narození'); }
  assert.match(poslano[1], /PACIENT_12/);
  assert.match(poslano[1], /80–84 let|80\\u2013/);
  assert.match(r.text, /Zkušební Jana \(telefon 777123456\) a Zkušební Petr/);
  assert.deepEqual(r.odkazy.map((x) => x.id), [12, 13]);
  assert.equal(r.nastroju, 1);
  assert.equal(sql[0].p.ps, 3, 'seznam jen podle pracoviště uživatele');
  assert.equal(sql[0].p.admin, false);
});

test('nástroj nepřijme značku pacienta, kterou server nevydal; zápisy jen viditelných pacientů', async () => {
  const m = new A.Maska();
  const sql = [];
  const db = async (fn) => fn({ all: async (t, p) => { sql.push({ t, p }); return [{ id: 12, jmeno: 'Jana', prijmeni: 'Zkušební', typ: 'Zhoršení stavu', text: 'Volala dcera Eva Zkušební, paní Zkušební je dušná.', autor: 'Sestra Nová', role: 'sestra', overeno: 1, cas: '2026-12-10 10:00' }]; }, one: async () => null, exec: async () => 1 });
  const ctx = { s: S, db, maska: m };
  const x = await A.provedNastroj('pacient', { pacient: '[PACIENT_99]' }, ctx);
  assert.match(x.chyba, /Neznámá značka/);
  const z = await A.provedNastroj('zapisy', { dni: 3 }, ctx);
  assert.match(sql[0].t, /A_KP_Tym t WHERE t\.PacientID = p\.PacientID AND t\.PoskytovatelID = @ps/);
  assert.equal(z.zapisy[0].pacient, '[PACIENT_12]');
  assert.doesNotMatch(JSON.stringify(z), /Zkušeb|Eva|Nová/);
  assert.match(m.obnov(JSON.stringify(z)), /Zkušební/);
});
