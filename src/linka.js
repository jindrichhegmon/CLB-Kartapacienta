/* Linka paliativní podpory – čisté funkce pro úklid registrace po odebrání karty z telefonu (od 0.11.156).
   Registraci vede PéčeDoma (CLB1 A_MSPPP_LPP); Karta ji jen na dálku nastavuje (src/routes/central.js, srovnejLinku). */
const bezDia = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Čísla, na kterých pacient kartu už nemá: žádné jeho zařízení na nich není spárované ani nečeká na spárování.
 *  Číslo „telefon s kartou“ bez jediného zařízení (karta se teprve bude nahrávat) se za odebrané nepočítá.
 *  @param telKarty normalizované číslo z A_KP_Pacient, @param zarizeni [{ telefon, stav }] (normalizovaná čísla), @param aktivniPacient false = uzavřený průkaz */
export function cislaBezKarty({ telKarty, zarizeni = [], aktivniPacient = true }) {
  const drzi = new Set(), byla = new Set();
  for (const z of zarizeni) {
    if (!z.telefon) continue;
    if (aktivniPacient && (z.stav === 'SPAROVANO' || z.stav === 'CEKA')) drzi.add(z.telefon); else byla.add(z.telefon);
  }
  if (telKarty) { if (aktivniPacient && !byla.has(telKarty)) drzi.add(telKarty); else byla.add(telKarty); }
  return [...byla].filter((t) => !drzi.has(t) && /^\+420\d{9}$/.test(t));
}

/** Patří registrace k lince tomuto pacientovi? Podle příjmení v názvu registrace (bez diakritiky a velikosti písmen) –
 *  registraci jiného pacienta na stejném čísle (nová karta v témže telefonu) úklid nesmí zrušit. */
export function registracePatri(nazev, prijmeni) {
  const p = bezDia(prijmeni).trim();
  return p.length >= 2 && bezDia(nazev).includes(p);
}
