import test from 'node:test';
import assert from 'node:assert/strict';
import { cislaBezKarty, registracePatri } from '../src/linka.js';

const A = '+420777000111', B = '+420777000222';

test('linka: číslo, ze kterého byla karta odebrána, se odregistruje', () => {
  assert.deepEqual(cislaBezKarty({ telKarty: A, zarizeni: [{ telefon: A, stav: 'ZABLOKOVANO' }] }), [A]);
  assert.deepEqual(cislaBezKarty({ telKarty: A, zarizeni: [{ telefon: A, stav: 'VRACENO' }] }), [A]);
});
test('linka: spárovaný nebo čekající telefon registraci drží', () => {
  assert.deepEqual(cislaBezKarty({ telKarty: A, zarizeni: [{ telefon: A, stav: 'SPAROVANO' }] }), []);
  assert.deepEqual(cislaBezKarty({ telKarty: A, zarizeni: [{ telefon: A, stav: 'VRACENO' }, { telefon: A, stav: 'CEKA' }] }), []);
});
test('linka: nové číslo karty – staré se odregistruje, nové bez zařízení zůstává', () => {
  assert.deepEqual(cislaBezKarty({ telKarty: B, zarizeni: [{ telefon: A, stav: 'ZABLOKOVANO' }] }), [A]);
  assert.deepEqual(cislaBezKarty({ telKarty: A, zarizeni: [] }), []);
});
test('linka: uzavřený průkaz odregistruje všechna čísla', () => {
  assert.deepEqual(cislaBezKarty({ telKarty: A, zarizeni: [{ telefon: B, stav: 'SPAROVANO' }], aktivniPacient: false }).sort(), [A, B]);
});
test('linka: ruší se jen registrace se jménem tohoto pacienta', () => {
  assert.equal(registracePatri('NOVÁKOVÁ Jana · Karta AB12 · telefon s kartou', 'Nováková'), true);
  assert.equal(registracePatri('novakova jana', 'NOVÁKOVÁ'), true);
  assert.equal(registracePatri('SVOBODA Petr · Karta CD34 · telefon s kartou', 'NOVÁKOVÁ'), false);
  assert.equal(registracePatri('cokoli', ''), false);
});
