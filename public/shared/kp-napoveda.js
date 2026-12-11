/* Standard aplikací (jako PéčeDoma): 🎨 Vzhled – barevná schémata, 📖 Nápověda – návod s obrázky a 💬 chat nad návodem.
   Emotikony jsou jen značky – kp-ikony.js je ve stránce vykreslí jako SVG ikony (od 0.11.52).
 * Společné pro centrální aplikaci, kartu na mobilu a správu tenantů. Každá aplikace zavolá:
 *   KP.napoveda.nastav({ aplikace: 'centrala' | 'karta' | 'pacient' | 'tenanti', kapitola: 2, auth: () => ({ token, typ }), obrazovka: () => 'Pacienti', fab: true })
 * a do hlavičky vloží KP.tlacitkaHlavicky() – tlačítka obsluhuje jeden delegovaný posluchač, takže přežijí překreslení hlavičky.
 * Návod je Markdown z /api/napoveda (soubor napoveda/napoveda.md), obrázky v /napoveda/img. Chat: POST /api/napoveda/dotaz
 * (jen přihlášený uživatel nebo spárovaný telefon; dotazy jdou přes anonymizační bránu, k datům pacientů chat přístup nemá).
 * Od 0.11.153 (jako v PéčeDoma): hlas v chatu – 🎙 diktování dotazu rozpoznáváním řeči prohlížeče (kde není, tlačítko se neukáže),
 * 🔊 Nahlas / 🔇 Potichu a 🔊 u odpovědi čtou odpovědi, dotaz s `hlasem: true` dostane krátkou odpověď k poslechu.
 * Od 0.11.158 (pokyn vlastníka, vzor Ája v PéčeDoma): v centrální aplikaci (nastav({ data: true })) chat odpovídá i z dat, která uživatel smí
 * vidět – server pracuje se značkami místo údajů pacientů a vrací i odkazy na pacienty (r.odkazy → tlačítka, nastav({ otevriPacienta })).
 * Hlavičky (přepnutá role správce) dává nastav({ hlavicky: () => ({ … }) }). KP.napoveda.zapomen() smaže konverzaci (při odhlášení).
 * Od 0.11.154 čte přednostně hlas ze serveru (ElevenLabs, stejný jako v nápovědě Ordinace – jméno dává server, např. Ivča; tlačítko 🗣):
 * jen text, ke kterému server vydal podpis (odpověď bez jmen a čísel z dotazu a bez jmen pacientů), a pevné věty. Ostatní čte hlas
 * zařízení a nikam neodchází; ten čte i při vypnutém 🗣 nebo když se zvuk ze serveru nepodaří přehrát. Chat jde tlačítkem ⤢ roztáhnout na 70 % obrazovky (pamatuje se na zařízení, na telefonu je chat přes celou obrazovku vždy).
 */
(function () {
  const KP = window.KP;
  const { esc } = KP;

  /* ---------------- Vzhled ---------------- */
  const VZHLEDY = [ // id, název, emoji, popis, [pozadí, hlavní, tmavá]
    ['modra', 'Karta modrá', '', 'Výchozí – v noci tmavá podle nastavení systému', ['#f3f5f8', '#1d6fd6', '#124a95']],
    ['zelena', 'PéčeDoma Plus zelená', '', 'Zdravotnická zelená', ['#f1f8f4', '#1f8a5b', '#166b46']],
    ['datec', 'Datec modrá', '', 'Firemní modrá', ['#f2f7fb', '#0060a8', '#004a82']],
    ['vesela', 'Veselá', '', 'Oranžová radost', ['#fdf6f1', '#c9500f', '#9a3c0a']],
    ['konzervativni', 'Konzervativní', '', 'Klidná tmavá zelená', ['#f2f2ee', '#1f4e3d', '#163a2d']],
    ['letni', 'Letní', '', 'Moře a obloha', ['#f0f8fb', '#007aa6', '#005a7a']],
    ['zimni', 'Zimní', '', 'Mrazivě modrá', ['#f3f5f9', '#2b4c7e', '#1e3760']],
    ['podzimni', 'Podzimní', '', 'Listí a dýně', ['#fbf5ec', '#b5541b', '#8a3f12']],
    ['jarni', 'Jarní', '', 'Rozkvetlé třešně', ['#fbf4f7', '#b8436b', '#8f3051']],
    ['tmava', 'Tmavá', '', 'Tmavé pozadí, světlé písmo', ['#12161d', '#5a9cf0', '#1a1f28']],
  ];
  const vzhledAkt = () => { try { const v = localStorage.getItem('kp_vzhled'); return VZHLEDY.some((x) => x[0] === v) ? v : 'modra'; } catch { return 'modra'; } };
  function vzhledPouzij(id) {
    const r = document.documentElement;
    r.removeAttribute('data-skin'); r.removeAttribute('data-theme');
    if (id === 'tmava') r.setAttribute('data-theme', 'dark');
    else if (id !== 'modra') { r.setAttribute('data-theme', 'light'); r.setAttribute('data-skin', id); }
    const v = VZHLEDY.find((x) => x[0] === id) || VZHLEDY[0];
    const m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute('content', id === 'modra' ? '#1d6fd6' : v[4][1]);
  }
  function vzhledOkno() {
    const akt = vzhledAkt();
    KP.modal(`<h2>🎨 Vzhled</h2><p class="muted" style="margin:0;font-size:13.5px">Barevné schéma platí jen na tomto zařízení a v tomto prohlížeči – ostatním uživatelům se nic nemění. Barvy stavů (červená, oranžová, zelená) zůstávají stejné ve všech schématech.</p>
      <div class="vzhledy">${VZHLEDY.map(([id, nazev, e, popis, [bg, hl, tm]]) => `<button class="vzhled${akt === id ? ' on' : ''}" data-vz="${id}" title="${esc(popis)}">
        <div class="nahled" style="background:${bg}"><div class="h" style="background:${hl}"><i style="width:22px;background:rgba(255,255,255,.85)"></i><i style="width:12px;background:rgba(255,255,255,.5)"></i></div>
          <div class="b"><i style="width:70%;background:${tm}"></i><i style="width:90%;background:${id === 'tmava' ? '#2a313d' : '#fff'}"></i><i style="width:40%;height:9px;background:${hl}"></i></div></div>
        <span class="jm"><span class="vzdot" style="background:${hl}"></span><span>${esc(nazev)}</span></span><span class="ps">${esc(popis)}${akt === id ? ' · ✔ vybráno' : ''}</span></button>`).join('')}</div>
      <div class="quick"><button class="btn" data-close>Hotovo</button></div>`, (m) => {
      m.querySelectorAll('[data-vz]').forEach((b) => (b.onclick = () => { try { localStorage.setItem('kp_vzhled', b.dataset.vz); } catch { /* */ } vzhledPouzij(b.dataset.vz); vzhledOkno(); }));
    });
  }
  KP.vzhled = { seznam: VZHLEDY, aktualni: vzhledAkt, pouzij: vzhledPouzij, okno: vzhledOkno };
  vzhledPouzij(vzhledAkt());

  /* ---------------- Markdown → HTML (nadpisy, odstavce, seznamy, tabulky, citace, obrázky, odkazy, tučné, kód) ---------------- */
  const inline = (t) => esc(t)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\[([^\]]+)\]\(((?:https?:\/\/|\/|#)[^)\s]+)\)/g, (_, a, u) => `<a href="${u}"${u.startsWith('http') ? ' target="_blank" rel="noopener"' : ''}>${a}</a>`);
  function md(text) {
    const out = [], kapitoly = []; let seznam = null, odst = [], tabulka = null;
    const zavri = () => {
      if (odst.length) { out.push(`<p>${inline(odst.join(' '))}</p>`); odst = []; }
      if (seznam) { out.push(`<${seznam.typ}>${seznam.polozky.map((p) => `<li>${inline(p)}</li>`).join('')}</${seznam.typ}>`); seznam = null; }
      if (tabulka) { const [h, ...r] = tabulka; out.push(`<table><thead><tr>${h.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${r.map((rr) => `<tr>${rr.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`); tabulka = null; }
    };
    for (const radek of String(text || '').split('\n')) {
      const l = radek.trimEnd();
      let m;
      if (!l.trim()) { zavri(); continue; }
      if ((m = l.match(/^(#{1,3})\s+(.*)$/))) {
        zavri(); const u = m[1].length;
        if (u === 2) { const k = m[2].match(/^(\d+)\.\s*(.*)$/); const id = k ? 'kap-' + k[1] : 'kap-' + kapitoly.length; kapitoly.push({ id, cislo: k ? k[1] : '', nazev: m[2] }); out.push(`<h2 id="${id}">${inline(m[2])}</h2>`); }
        else out.push(`<h${u}>${inline(m[2])}</h${u}>`);
        continue;
      }
      if ((m = l.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/))) { zavri(); out.push(`<figure><img src="${esc(m[2])}" alt="${esc(m[1])}" loading="lazy">${m[1] ? `<figcaption>${esc(m[1])}</figcaption>` : ''}</figure>`); continue; }
      if (/^\|.*\|$/.test(l)) { if (odst.length || seznam) zavri(); if (/^\|[\s:|-]+\|$/.test(l)) continue; (tabulka = tabulka || []).push(l.slice(1, -1).split('|').map((c) => c.trim())); continue; }
      if ((m = l.match(/^>\s?(.*)$/))) { zavri(); out.push(`<blockquote><p>${inline(m[1])}</p></blockquote>`); continue; }
      if ((m = l.match(/^\s*(?:[-*]|(\d+)\.)\s+(.*)$/))) {
        const typ = m[1] ? 'ol' : 'ul';
        if (odst.length) { out.push(`<p>${inline(odst.join(' '))}</p>`); odst = []; }
        if (!seznam || seznam.typ !== typ) { if (seznam) zavri(); seznam = { typ, polozky: [] }; }
        seznam.polozky.push(m[2]); continue;
      }
      if (seznam && /^\s{2,}\S/.test(radek)) { seznam.polozky[seznam.polozky.length - 1] += ' ' + l.trim(); continue; }
      if (tabulka) zavri();
      odst.push(l.trim());
    }
    zavri();
    return { html: out.join('\n'), kapitoly };
  }

  /* ---------------- Nápověda ---------------- */
  const N = { aplikace: '', kapitola: 1, auth: null, obrazovka: () => '', text: null, chat: [], data: false, hlavicky: null, otevriPacienta: null };
  const KLIC_CHAT = 'kp_napoveda_chat';
  try { N.chat = JSON.parse(sessionStorage.getItem(KLIC_CHAT) || '[]'); if (!Array.isArray(N.chat)) N.chat = []; } catch { N.chat = []; }
  const ulozChat = () => { try { sessionStorage.setItem(KLIC_CHAT, JSON.stringify(N.chat.slice(-30))); } catch { /* */ } };

  async function nactiText() {
    if (N.text) return N.text;
    const r = await fetch('/api/napoveda', { cache: 'no-cache' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) throw new Error(d.chyba || 'Nápovědu se nepodařilo načíst – zkontrolujte připojení');
    N.text = d.text; return N.text;
  }

  async function otevri(kapitola) {
    let el = document.querySelector('.hlp');
    if (!el) {
      el = document.createElement('div'); el.className = 'hlp';
      el.innerHTML = `<div class="hlp-top"><button class="topikona" data-h="obsah" title="Obsah" aria-label="Obsah">☰</button><h2>📖 Nápověda<span class="hlp-podtitul"> – Karta pacienta</span></h2>
        <button class="btn sm" data-h="chat">💬 Zeptat se</button><button class="topikona" data-kp="vzhled" title="Vzhled – barevné schéma" aria-label="Vzhled">🎨</button><button class="btn sm hlp-tisk" data-h="tisk" title="Vytisknout nebo uložit jako PDF">🖨 Tisk</button><button class="topikona" data-h="zavrit" title="Zavřít" aria-label="Zavřít">✕</button></div>
        <div class="hlp-telo"><nav class="hlp-obsah"></nav><div class="hlp-text"><div class="doc"><p class="muted">Načítám nápovědu…</p></div></div></div>`;
      document.body.appendChild(el);
      el.querySelector('[data-h=zavrit]').onclick = zavri;
      el.querySelector('[data-h=chat]').onclick = () => chat();
      el.querySelector('[data-h=tisk]').onclick = tisk;
      el.querySelector('[data-h=obsah]').onclick = () => el.querySelector('.hlp-obsah').classList.toggle('otevreny');
      el.querySelector('.hlp-text').addEventListener('click', (e) => {
        const img = e.target.closest('figure img'); if (!img) return;
        const z = document.createElement('div'); z.className = 'hlp-zoom'; z.innerHTML = `<img src="${esc(img.src)}" alt="${esc(img.alt)}">`; z.onclick = () => z.remove(); document.body.appendChild(z);
      });
      el.querySelector('.hlp-text').addEventListener('load', () => { if (cil && Date.now() < cil.do && Math.abs(el.querySelector('.hlp-text').scrollTop - cil.pozice) < 4) zarovnej(); }, true);
      document.addEventListener('keydown', esc_);
    }
    try {
      const { html, kapitoly } = md(await nactiText());
      el.querySelector('.doc').innerHTML = html;
      el.querySelector('.hlp-obsah').innerHTML = kapitoly.map((k) => `<a href="#${k.id}" data-k="${k.id}">${esc(k.nazev)}</a>`).join('');
      el.querySelectorAll('.hlp-obsah a').forEach((a) => (a.onclick = (e) => { e.preventDefault(); skoc(a.dataset.k); el.querySelector('.hlp-obsah').classList.remove('otevreny'); }));
      skoc('kap-' + (kapitola || (typeof N.kapitola === 'function' ? N.kapitola() : N.kapitola) || 1));
    } catch (e) { el.querySelector('.doc').innerHTML = `<div class="banner crit">${esc(e.message)}</div>`; }
  }
  // obrázky nad kapitolou se načítají postupně a posouvají text – po každém načteném obrázku se na kapitolu zarovná znovu (do 5 s, dokud uživatel neroluje sám)
  let cil = null;
  function zarovnej() {
    const el = document.querySelector('.hlp'); if (!el || !cil) return;
    const box = el.querySelector('.hlp-text'); const h = el.querySelector('#' + CSS.escape(cil.id));
    if (!h) { box.scrollTop = 0; return; }
    box.scrollTop += h.getBoundingClientRect().top - box.getBoundingClientRect().top - 8;
    cil.pozice = box.scrollTop;
  }
  function skoc(id) {
    const el = document.querySelector('.hlp'); if (!el) return;
    cil = { id, do: Date.now() + 5000 }; zarovnej();
    el.querySelectorAll('.hlp-obsah a').forEach((a) => a.classList.toggle('on', a.dataset.k === id));
  }
  function esc_(e) { if (e.key === 'Escape') { if (document.querySelector('.hlp-zoom')) document.querySelector('.hlp-zoom').remove(); else if (document.querySelector('.hlp-chat')) zavriChat(); else zavri(); } }
  function zavri() { const el = document.querySelector('.hlp'); if (el) el.remove(); document.removeEventListener('keydown', esc_); }
  function tisk() {
    document.body.classList.add('tisk-napovedy');
    const pryc = () => { document.body.classList.remove('tisk-napovedy'); removeEventListener('afterprint', pryc); };
    addEventListener('afterprint', pryc); setTimeout(() => print(), 50);
  }

  /* ---------------- Chat nad návodem ---------------- */
  const NAVRHY = {
    centrala: ['Jak založím nového pacienta?', 'Jak spáruji telefon s kartou?', 'Jak předám garanci?'],
    centralaData: ['Kterým pacientům končí platnost plánu?', 'Které telefony u pacientů mají slabou baterii?', 'Co se u pacientů dělo za poslední 3 dny?', 'Kdo má teď zhoršení stavu?', 'Jak spáruji telefon s kartou?'],
    karta: ['Jak zapíšu do deníku?', 'Co dělat při zhoršení stavu?', 'Kde najdu SOS léky?', 'Proč je karta zamčená?'],
    tenanti: ['Jak založím nového tenanta?', 'Jak resetuji heslo správce?'],
    pacient: ['Jak pošlu svá přání lékaři?', 'Jak vytisknu souhrn?', 'Co když zapomenu PIN?', 'Jak nastavím Zdravotní ID?'],
  };
  /* ---- hlas v chatu (od 0.11.153): diktování = rozpoznávání řeči prohlížeče; čtení = hlas ze serveru (od 0.11.154, jako
     v Ordinaci PéčeDoma), jinak hlas zařízení ---- */
  const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const ZARIZENI = 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
  const TICHO = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';
  const NEROZUMENO = 'Nebylo rozumět. Zkuste to prosím znovu.'; // pevná věta – hlas ze serveru ji smí číst bez podpisu
  const H = { rec: null, diktovano: false, zarMluvi: false, cislo: 0, hlidac: null, iva: '', nazev: 'Iva', chyby: 0, el: null, nacita: false };
  const VOLBY = {}; // volby i bez úložiště prohlížeče (anonymní okno) – jinak by tlačítka nešla přepnout
  const volba = (k, vychozi) => { try { const v = localStorage.getItem(k); if (v === '1' || v === '0') return v === '1'; } catch { /* */ } return k in VOLBY ? VOLBY[k] : vychozi; };
  const ulozVolbu = (k, ano) => { VOLBY[k] = !!ano; try { localStorage.setItem(k, ano ? '1' : '0'); } catch { /* */ } };
  const ivaZap = () => volba('kp_chat_iva', true);
  const ivaSmi = () => H.iva === 'ok' && ivaZap() && H.chyby < 3;
  const cteni = () => ZARIZENI || H.iva === 'ok'; // je čím číst? (aplikace v zapůjčeném telefonu hlas zařízení nemá, hlas ze serveru přehraje)
  const nahlas = () => cteni() && volba('kp_chat_nahlas', false);
  const volejApi = (cesta, body) => { const a = N.auth ? N.auth() : null; return KP.api(cesta, { ...(body ? { method: 'POST', body } : {}), token: a && a.token, typ: (a && a.typ) || 'Bearer', hlavicky: N.hlavicky ? N.hlavicky() : null }); };
  /* co čte hlas zařízení: bez řádku „Kapitola: …“ (z něj je odkaz), bez Markdownu, odkazů a značek anonymizace */
  const mluvene = (t) => String(t || '').replace(/^[ \t]*Kapitol[ay]:.*$/gim, '').replace(/https?:\/\/\S+/g, 'odkaz').replace(/\[[A-ZÁ-Ž_]+_\d+\]/g, '').replace(/[*_#`>|]+/g, '').replace(/\s+/g, ' ').trim();
  const ivaMluvi = () => { const a = H.el; return !!(a && !a.paused && !a.ended && a.src !== TICHO); };
  const hlasMluvi = () => ivaMluvi() || H.nacita || H.zarMluvi;
  const nastavText = (el, t) => { if (el.dataset.stav !== t) { el.dataset.stav = t; el.textContent = t; } }; // jen při změně – ikony se nepřekreslují zbytečně
  function hlasStav() {
    const p = document.querySelector('.hlp-chat'); if (!p) return;
    const m = p.querySelector('.hc-mic');
    if (m) { m.hidden = !SR; m.classList.toggle('on', !!H.rec); m.setAttribute('aria-pressed', String(!!H.rec));
      m.title = H.rec ? 'Poslouchám – klepnutím diktování ukončíte a dotaz se odešle' : 'Diktovat dotaz (odpověď se přečte nahlas)'; }
    const n = p.querySelector('[data-c=nahlas]');
    if (n) { const zap = nahlas(); n.hidden = !cteni(); nastavText(n, zap ? '🔊 Nahlas' : '🔇 Potichu');
      n.setAttribute('aria-pressed', String(zap)); n.title = zap ? 'Odpovědi se čtou nahlas – klepnutím vypnete' : 'Číst odpovědi nahlas (odpověď na diktovaný dotaz se přečte vždy)'; }
    const i = p.querySelector('[data-c=iva]');
    if (i) { const zap = ivaZap(); i.hidden = H.iva !== 'ok'; nastavText(i, '🗣 ' + H.nazev + (zap ? '' : ' vyp.')); i.setAttribute('aria-pressed', String(zap));
      i.title = (zap ? 'Čte hlas ' + H.nazev : 'Hlas ' + H.nazev + ' je vypnutý, čte hlas zařízení') + '. ' + H.nazev + ' čte jen odpovědi bez jmen a čísel z dotazu; ostatní čte hlas zařízení.'; }
    const v = p.querySelector('.hc-hlasvolby'); if (v) v.hidden = !cteni();
    const r = p.querySelector('.hc-hlas');
    if (r) { const t = H.rec ? '🎙 Poslouchám… mluvte, klepnutím na mikrofon dotaz odešlete' : H.nacita ? '⏳ Připravuji hlas ' + H.nazev + '…' : ivaMluvi() ? '🔊 Čte ' + H.nazev + '…' : H.zarMluvi ? '🔊 Čte hlas zařízení…' : '';
      r.hidden = !t; r.classList.toggle('mic', !!H.rec); nastavText(r.firstChild, t);
      r.lastChild.hidden = !!H.rec || !t; }
  }
  /* nabízí server hlas? (jednou; po chybě spojení znovu při dalším otevření chatu) */
  async function hlasNactiStav() {
    if (H.iva === 'ok' || H.iva === 'neni' || H.iva === 'nacita') return;
    H.iva = 'nacita';
    try { const r = await volejApi('/api/napoveda/hlas-stav'); if (r && r.hlas) { H.iva = 'ok'; H.nazev = String(r.hlas.nazev || 'Iva').slice(0, 20); } else H.iva = 'neni'; } catch { H.iva = ''; }
    hlasStav(); if (H.iva === 'ok' && !ZARIZENI) kresliChat(document.querySelector('.hlp-chat[data-ceka]') ? true : undefined); // 🔊 u odpovědí i bez hlasu zařízení
  }
  /* prohlížeč pustí zvuk jen po klepnutí: při klepnutí se přehrávač odemkne tichou nahrávkou, na iPhonu i hlas zařízení */
  function hlasOdemkni() {
    if (H.iva === 'ok' && ivaZap()) {
      try { if (!H.el) H.el = new Audio(); const a = H.el; if (!ivaMluvi()) { a.onended = a.onerror = null; a.src = TICHO; const p = a.play(); if (p && p.catch) p.catch(() => {}); } } catch { /* */ }
    }
    if (IOS && ZARIZENI && !H.zarMluvi) { try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch { /* */ } }
  }
  function ivaTicho() { H.cislo++; H.nacita = false; try { if (H.el) { H.el.onended = H.el.onerror = H.el.onplaying = null; if (ivaMluvi()) H.el.pause(); } } catch { /* */ } }
  function hlasTicho() {
    ivaTicho();
    if (H.hlidac) { clearInterval(H.hlidac); H.hlidac = null; }
    if (ZARIZENI && H.zarMluvi) { try { speechSynthesis.cancel(); } catch { /* */ } }
    H.zarMluvi = false;
    if (H.rec) { const r = H.rec; H.rec = null; try { r.abort(); } catch { /* */ } }
    hlasStav();
  }
  function zarizenim(text, opakovani) {
    const t = mluvene(text);
    if (!t) { hlasStav(); return; }
    if (!ZARIZENI) { hlasStav(); KP.toast('Tuto odpověď se nepodařilo přečíst nahlas.'); return; }
    try { speechSynthesis.cancel(); if (speechSynthesis.paused) speechSynthesis.resume(); } catch { /* */ }
    // po větách – dlouhý text Chrome uprostřed utne
    const casti = (t.match(/[^.!?]+[.!?]*/g) || [t]).reduce((a, v) => { v = v.trim(); if (!v) return a; if (a.length && (a[a.length - 1] + ' ' + v).length < 220) a[a.length - 1] += ' ' + v; else a.push(v); return a; }, []);
    const hlasy = speechSynthesis.getVoices().filter((v) => /^cs/i.test(v.lang)), hlas = hlasy.find((v) => v.localService) || hlasy[0] || null;
    const cislo = ++H.cislo;
    const konec = () => { if (cislo !== H.cislo) return; H.zarMluvi = false; if (H.hlidac) { clearInterval(H.hlidac); H.hlidac = null; } hlasStav(); };
    H.zarMluvi = true;
    casti.forEach((c, i) => {
      const u = new SpeechSynthesisUtterance(c); u.lang = 'cs-CZ'; if (hlas) u.voice = hlas;
      if (i === casti.length - 1) u.onend = u.onerror = konec;
      speechSynthesis.speak(u);
    });
    // pojistka: čtení se nerozběhlo (Chrome ho po cancel() občas zahodí, iPhone bez klepnutí nepustí) → jednou znovu, pak úklid stavu
    if (H.hlidac) clearInterval(H.hlidac);
    let tiku = 0, bezelo = false;
    H.hlidac = setInterval(() => {
      if (cislo !== H.cislo) return;
      tiku++;
      if (speechSynthesis.speaking) bezelo = true;
      if (speechSynthesis.speaking || speechSynthesis.pending) return;
      if (!bezelo && tiku < 3) return; // chvíle na rozjezd
      clearInterval(H.hlidac); H.hlidac = null;
      if (!bezelo && !opakovani) { zarizenim(text, true); return; }
      const nerozbehlo = !bezelo; konec();
      if (nerozbehlo) KP.toast('Zvuk se nepodařilo spustit. Zkontrolujte hlasitost a klepněte na 🔊 u odpovědi.');
    }, 500);
    hlasStav();
  }
  /* Přečte text: hlas ze serveru, když smí (pevná věta, nebo podepsaný text odpovědi), jinak hlas zařízení. Při nezdaru čte hlas
     zařízení, po třech nezdarech za sebou se hlas ze serveru do přepnutí tlačítka 🗣 nepoužije. */
  function hlasPrecti(text, hlas) {
    hlasTicho();
    const pevna = text === NEROZUMENO, podepsano = hlas && hlas.podpis && hlas.text;
    if (!ivaSmi() || !(pevna || podepsano)) { zarizenim(text); return; }
    const cislo = ++H.cislo;
    const selhalo = (duvod) => { if (cislo !== H.cislo) return; H.nacita = false; H.chyby++; try { console.warn('Nápověda: hlas ' + H.nazev + ' se nepodařilo přehrát (' + duvod + '), čte hlas zařízení.'); } catch { /* */ } zarizenim(text); };
    H.nacita = true; hlasStav();
    volejApi('/api/napoveda/hlas', pevna ? { text } : { text: hlas.text, podpis: hlas.podpis }).then((r) => {
      if (cislo !== H.cislo) return;
      H.nacita = false;
      if (!r || !r.audio) return selhalo('prázdná odpověď');
      try {
        if (!H.el) H.el = new Audio();
        const a = H.el;
        a.onplaying = () => hlasStav();
        a.onended = () => { a.onended = a.onerror = a.onplaying = null; H.chyby = 0; hlasStav(); };
        a.onerror = () => { a.onended = a.onerror = a.onplaying = null; selhalo('zvuk'); };
        a.src = 'data:' + (r.mime || 'audio/mpeg') + ';base64,' + r.audio;
        const p = a.play(); if (p && p.catch) p.catch((e) => { if (cislo === H.cislo) { a.onended = a.onerror = null; selhalo((e && e.name) || 'přehrání'); } });
        hlasStav();
      } catch { selhalo('přehrávač'); }
    }, (e) => selhalo((e && e.message) || 'server'));
  }
  function hlasDiktuj() {
    const p = document.querySelector('.hlp-chat'); if (!p) return;
    if (H.rec) { try { H.rec.stop(); } catch { /* */ } return; } // konec diktování → onend odešle, co zaznělo
    if (!SR || p.dataset.ceka) return;
    hlasTicho(); hlasOdemkni();
    const ta = p.querySelector('textarea'), puvodni = ta.value.trim();
    let finalni = '', cast = '', chyba = '', r;
    try { r = new SR(); } catch { KP.toast('Diktování se nepodařilo spustit.'); return; }
    r.lang = 'cs-CZ'; r.interimResults = true; r.continuous = false; r.maxAlternatives = 1;
    r.onresult = (e) => {
      cast = '';
      for (let i = e.resultIndex; i < e.results.length; i++) { const t = e.results[i][0].transcript; if (e.results[i].isFinal) finalni += t; else cast += t; }
      ta.value = ((puvodni ? puvodni + ' ' : '') + (finalni + cast)).trim();
    };
    r.onerror = (e) => { chyba = (e && e.error) || 'chyba'; };
    r.onend = () => {
      if (H.rec !== r) return;
      H.rec = null; hlasStav();
      const text = ((puvodni ? puvodni + ' ' : '') + (finalni || cast)).trim();
      if (chyba === 'not-allowed' || chyba === 'service-not-allowed') { KP.toast('Mikrofon není povolený. Povolte ho prohlížeči v nastavení stránky.'); return; }
      if (chyba === 'aborted') return;
      if (!text || text === puvodni) { KP.toast(NEROZUMENO); hlasPrecti(NEROZUMENO); return; }
      H.diktovano = true; posli(text);
    };
    H.rec = r;
    try { r.start(); } catch { H.rec = null; KP.toast('Diktování se nepodařilo spustit.'); }
    hlasStav();
  }

  const velky = () => volba('kp_chat_velky', false);
  function chatVelikost() {
    const p = document.querySelector('.hlp-chat'); if (!p) return;
    const v = velky(), b = p.querySelector('[data-c=velky]');
    p.classList.toggle('velky', v);
    if (b) { nastavText(b, v ? '⤡' : '⤢');
      b.setAttribute('aria-pressed', String(v)); b.title = v ? 'Zmenšit okno chatu' : 'Roztáhnout chat na 70 % obrazovky'; b.setAttribute('aria-label', b.title); }
  }
  function chat() {
    let p = document.querySelector('.hlp-chat');
    if (!p) {
      p = document.createElement('div'); p.className = 'hlp-chat';
      p.innerHTML = `<div class="hc-h"><b>💬 Zeptat se nápovědy<small>${N.data ? 'odpovídá z návodu i z dat, která smíte vidět' : 'odpovídá jen podle návodu, data pacientů nevidí'}</small></b><button data-c="velky" class="hc-roztahnout"></button><button data-c="novy" title="Začít znovu">Nový</button><button data-c="zavrit" aria-label="Zavřít">✕</button><div class="hc-hlasvolby" hidden><button data-c="nahlas" class="hc-volba" hidden></button><button data-c="iva" class="hc-volba" hidden></button></div></div>
        <div class="hc-zpravy"></div><div class="hc-hlas" hidden aria-live="polite"><span></span><button type="button">⏹ Zastavit</button></div>
        <form><textarea placeholder="${N.data ? 'Zeptejte se na postup nebo na pacienty…' : 'Napište dotaz k obsluze aplikace…'}" aria-label="Dotaz"></textarea><button class="btn hc-mic" type="button" hidden aria-label="Diktovat dotaz">🎙</button><button class="btn primary" type="submit">Poslat</button></form>`;
      document.body.appendChild(p);
      p.querySelector('[data-c=zavrit]').onclick = zavriChat;
      p.querySelector('[data-c=novy]').onclick = () => { hlasTicho(); N.chat = []; ulozChat(); kresliChat(); };
      p.querySelector('[data-c=velky]').onclick = () => { ulozVolbu('kp_chat_velky', !velky()); chatVelikost(); const box = p.querySelector('.hc-zpravy'); box.scrollTop = box.scrollHeight; };
      p.querySelector('[data-c=nahlas]').onclick = () => {
        const zap = !nahlas(); ulozVolbu('kp_chat_nahlas', zap);
        if (zap) hlasOdemkni(); else hlasTicho();
        hlasStav(); KP.toast(zap ? 'Odpovědi nápovědy se budou číst nahlas.' : 'Odpovědi se nečtou nahlas. Odpověď na diktovaný dotaz se přečte vždy.');
      };
      p.querySelector('[data-c=iva]').onclick = () => {
        const zap = !ivaZap(); ulozVolbu('kp_chat_iva', zap); H.chyby = 0;
        if (zap) hlasOdemkni(); else ivaTicho();
        hlasStav(); KP.toast(zap ? 'Hlas ' + H.nazev + ' čte odpovědi bez jmen a čísel z dotazu. Ostatní čte hlas zařízení.' : 'Hlas ' + H.nazev + ' je vypnutý, čte hlas zařízení.');
      };
      p.querySelector('.hc-hlas button').onclick = hlasTicho;
      p.querySelector('.hc-mic').onclick = hlasDiktuj;
      const ta = p.querySelector('textarea');
      p.querySelector('form').onsubmit = (e) => { e.preventDefault(); posli(ta.value); };
      ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); posli(ta.value); } };
    }
    chatVelikost(); hlasStav(); hlasNactiStav();
    kresliChat();
    setTimeout(() => p.querySelector('textarea').focus(), 50);
  }
  function zavriChat() { hlasTicho(); const p = document.querySelector('.hlp-chat'); if (p) p.remove(); }
  function kresliChat(ceka) {
    const p = document.querySelector('.hlp-chat'); if (!p) return;
    const box = p.querySelector('.hc-zpravy');
    const zprava = (m, i) => {
      if (m.role === 'user') return `<div class="hc-m u">${esc(m.text)}</div>`;
      const kap = [];
      const telo = m.text.replace(/^\s*Kapitola:\s*(\d+)\.\s*(.+)$/gm, (_, c, n) => { kap.push([c, n.trim()]); return ''; }).trim();
      const pac = N.otevriPacienta && Array.isArray(m.odkazy) && m.odkazy.length ? `<div class="hc-pac">${m.odkazy.map((o) => `<button type="button" class="btn sm" data-pac="${Number(o.id)}">👤 ${esc(o.jmeno)}</button>`).join('')}</div>` : '';
      return `<div class="hc-m a">${esc(telo).replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')}${pac}${kap.map(([c, n]) => `<br><a class="kap" data-kap="${esc(c)}">📖 Kapitola ${esc(c)}. ${esc(n)}</a>`).join('')}${cteni() ? `<button type="button" class="hc-cti" data-i="${i}" title="Přečíst odpověď nahlas" aria-label="Přečíst odpověď nahlas">🔊</button>` : ''}</div>`;
    };
    box.innerHTML = (N.chat.length ? '' : `<div class="hc-m a">${N.data
      ? 'Dobrý den, poradím s obsluhou Karty pacienta a odpovím i na dotazy nad daty – pacienti, telefony, zápisy, plány péče. Vidím jen pacienty, které smíte vidět vy, a nic neměním. Jména se k AI neposílají, nahrazuje je server. Rodné číslo nepište; jméno pacienta raději napište, než říkejte (diktování zpracovává prohlížeč).'
      : 'Dobrý den, poradím s obsluhou Karty pacienta. Odpovídám jen podle návodu – k údajům pacientů přístup nemám, proto do dotazu nepište ani neříkejte jména ani rodná čísla.'}</div>
        <div class="hc-navrhy">${(NAVRHY[N.data ? N.aplikace + 'Data' : N.aplikace] || NAVRHY[N.aplikace] || NAVRHY.centrala).map((t) => `<button type="button">${esc(t)}</button>`).join('')}</div>`)
      + N.chat.map(zprava).join('') + (ceka ? `<div class="hc-m a">${N.data ? 'Hledám v návodu a v datech…' : 'Hledám v návodu…'}</div>` : '');
    box.querySelectorAll('.hc-navrhy button').forEach((b) => (b.onclick = () => posli(b.textContent)));
    box.querySelectorAll('[data-pac]').forEach((b) => (b.onclick = () => { if (N.otevriPacienta) N.otevriPacienta(Number(b.dataset.pac)); if (matchMedia('(max-width:760px)').matches) zavriChat(); }));
    box.querySelectorAll('a.kap').forEach((a) => (a.onclick = () => { otevri(a.dataset.kap); if (matchMedia('(max-width:760px)').matches) zavriChat(); }));
    box.querySelectorAll('.hc-cti').forEach((b) => (b.onclick = () => { const m = N.chat[+b.dataset.i]; if (!m) return; if (hlasMluvi()) { hlasTicho(); return; } hlasOdemkni(); hlasPrecti(m.text, m.hlas); }));
    box.scrollTop = box.scrollHeight;
  }
  async function posli(text) {
    const p = document.querySelector('.hlp-chat'); text = String(text || '').trim();
    if (!text || !p || p.dataset.ceka) return;
    // odpověď se přečte, když se dotaz diktoval nebo je zapnuté Nahlas; server pak odpoví krátce a bez formátování
    const hlasem = cteni() && (H.diktovano || nahlas()); H.diktovano = false;
    hlasTicho(); if (hlasem) hlasOdemkni();
    p.querySelector('textarea').value = '';
    N.chat.push({ role: 'user', text }); ulozChat();
    p.dataset.ceka = '1'; kresliChat(true);
    try {
      const r = await volejApi('/api/napoveda/dotaz', { zpravy: N.chat.slice(-12).map((m) => ({ role: m.role, text: m.text })), aplikace: N.aplikace, obrazovka: String(N.obrazovka() || '').slice(0, 120), ...(hlasem ? { hlasem: true } : {}) });
      // r.hlas = { nazev, podpis, text }: tuhle odpověď smí přečíst hlas ze serveru (podpis vydal server)
      N.chat.push({ role: 'assistant', text: r.text || 'Odpověď se nepodařilo sestavit.', ...(Array.isArray(r.odkazy) && r.odkazy.length ? { odkazy: r.odkazy.slice(0, 6) } : {}), ...(r.hlas && r.hlas.podpis ? { hlas: { podpis: r.hlas.podpis, text: r.hlas.text } } : {}) });
    } catch (e) {
      N.chat.push({ role: 'assistant', text: e.status === 401 ? 'Chat nápovědy je jen pro přihlášené uživatele a spárované telefony. Návod (📖) je dostupný vždy.' : 'Dotaz se nepodařilo odeslat: ' + e.message });
    }
    delete p.dataset.ceka; ulozChat(); kresliChat();
    if (hlasem && document.querySelector('.hlp-chat')) { const m = N.chat[N.chat.length - 1]; hlasPrecti(m.text, m.hlas); }
  }

  function nastav(o) {
    Object.assign(N, o || {});
    if (o && o.fab && !document.querySelector('.hlp-fab')) {
      const b = document.createElement('button'); b.className = 'hlp-fab noprint'; b.innerHTML = '<span class="q">?</span><span class="l">Zeptat se nápovědy</span>';
      b.title = 'Nápověda – zeptejte se na funkce aplikace'; b.onclick = () => chat(); document.body.appendChild(b);
    }
  }
  function zapomen() { N.chat = []; ulozChat(); zavriChat(); }
  KP.napoveda = { nastav, otevri, chat, md, zavri, zapomen };
  // na úzkém telefonu (karta) jen 📖 – Vzhled je pak v okně nápovědy
  KP.tlacitkaHlavicky = ({ vzhled = true } = {}) => '<button class="topikona noprint" data-kp="napoveda" title="Nápověda – návod s obrázky a chat" aria-label="Nápověda">📖</button>'
    + (vzhled ? '<button class="topikona noprint" data-kp="vzhled" title="Vzhled – barevné schéma (pamatuje se na tomto zařízení)" aria-label="Vzhled">🎨</button>' : '');
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-kp]'); if (!b) return;
    if (b.dataset.kp === 'napoveda') otevri();
    else if (b.dataset.kp === 'vzhled') vzhledOkno();
  });
})();
