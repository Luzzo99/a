// Le lezioni: prove brevi. Ognuna ha tre livelli e ogni livello ti lascia qualcosa che serve fuori.
const LEZ = {
  gin: { nome: 'Ginnastica', prof: 'Schivare, prendere, resistere.', premi: ['Schivata più lunga.', 'Presa: quando uno barcolla, premi Schiva e lo butti giù.', 'Più fiato: la barra della vita è più grande.'] },
  ita: { nome: 'Italiano', prof: 'La lingua lunga, con il professor Merlo.', premi: ['Discount ti fa lo sconto.', 'Quando chiacchieri trovi battute migliori: +1 € da chi ride.', 'La Condotta sale di due, quando sale a lezione.'] },
  chi: { nome: 'Chimica', prof: 'Colori, vapori e finestre aperte.', premi: ['Due fiale puzzolenti.', 'Tre fiale puzzolenti.', 'Quattro fiale puzzolenti.'] }
};
const pannello = (t, s) => { $('pan').hidden = false; $('panT').textContent = t; $('panS').textContent = s; $('panC').replaceChildren(); fermo++; document.body.classList.add('scena'); };
const chiudiPan = () => { $('pan').hidden = true; fermo--; if (!fermo) document.body.classList.remove('scena'); };
const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
const FR = [['su', '↑'], ['sx', '←'], ['dx', '→'], ['giu', '↓']];
// Frecce a tempo. Torna quante ne hai prese.
async function frecce(titolo, sotto, n, sec) {
  pannello(titolo, sotto); const grande = el('div', 'grande', 'Pronto?'), cl = el('div', 'tempo'), i = el('i'); cl.append(i); const griglia = el('div', 'croce'); let tocco = null; const bt = FR.map(([k, s]) => { const b = el('button', k, s); b.setAttribute('aria-label', k); b.onpointerdown = e => { e.preventDefault(); tocco?.(k); }; return b; }); griglia.append(...bt); $('panC').append(grande, cl, griglia); const tasti = e => { const k = { ArrowUp: 'su', ArrowLeft: 'sx', ArrowRight: 'dx', ArrowDown: 'giu', KeyW: 'su', KeyA: 'sx', KeyD: 'dx', KeyS: 'giu' }[e.code]; if (k) tocco?.(k); }; addEventListener('keydown', tasti); await pausa(900); let ok = 0;
  for (let j = 0; j < n; j++) { const [k, s] = scegli(FR); grande.textContent = s; grande.className = 'grande'; i.style.animation = 'none'; void i.offsetWidth; i.style.animation = `cala ${sec}s linear forwards`; const v = await new Promise(si => { const t = setTimeout(() => si(null), sec * 1000); tocco = q => { clearTimeout(t); si(q); }; }); tocco = null; if (v === k) { ok++; Suono.nota(500 + j * 35, .12, 'triangle', .2); grande.classList.add('si'); } else { Suono.no(); grande.classList.add('no'); } await pausa(170); sec *= .985; }
  removeEventListener('keydown', tasti); chiudiPan(); return ok / n;
}
// Tre risposte, una sola fa ridere la classe.
const BATTUTE = [
  ['Merlo: «Zeri, lei è in ritardo.»', 'No, professore: sono in anteprima per domani.', 'È vero, mi scusi molto.', 'Ritardo di cosa?'],
  ['Un Nonno: «Ehi, primino, hai una merenda?»', 'Sì, ma lei è già impegnata con me.', 'Tieni.', 'Non ho fame.'],
  ['Merlo: «Mi dica una cosa che non so.»', 'Che ore sono. Dormiva.', 'Il Po.', 'Non saprei.'],
  ['Una Vespa: «Bella giacca. Era di tuo nonno?»', 'No, è di uno che cresce: io.', 'No.', 'Ti piace?'],
  ['Merlo: «Il soggetto della frase?»', 'Un soggetto pericoloso, a giudicare dal verbo.', 'Boh.', 'Il complemento.'],
  ['Un Barone: «Da dove vieni, di grazia?»', 'Da quattro scuole. Facevo le selezioni.', 'Dalla nave.', 'Perché?'],
  ['Bonaventura: «Dove credi di andare?»', 'A credere non ci vado più, vado in classe.', 'Via.', 'Al bar.'],
  ['Merlo: «Questo tema è bianco.»', 'È sul silenzio, professore. L’ho preso sul serio.', 'L’ho dimenticato.', 'È invisibile?'],
  ['Discount: «Un biscotto, due euro.»', 'A quel prezzo mi deve anche dire buonanotte.', 'Va bene.', 'È caro.'],
  ['Un Tritone: «Sai nuotare?»', 'So stare a galla in quattro scuole, fai tu.', 'Sì.', 'Poco.'],
  ['Merlo: «Chi ha tirato quel gesso?»', 'La forza di gravità, ma ha avuto dei complici.', 'Io no.', 'È caduto.'],
  ['La Ronda: «Motivo della corsa?»', 'La camminata era già occupata.', 'Fretta.', 'Nessuno.']
];
let mazzo = [];
async function linguaLunga(liv) { let ok = 0; const n = 5; for (let i = 0; i < n; i++) { if (!mazzo.length) mazzo = [...BATTUTE].sort(() => Math.random() - .5); const [d, g, ...altre] = mazzo.pop(), v = await scelta(d, [[g, 1], ...altre.map(a => [a, 0])].sort(() => Math.random() - .5), { sec: 9.5 - liv * 1.4, titolo: `La lingua lunga  ${i + 1} di ${n}` }); if (v) { ok++; Suono.nota(700, .1, 'triangle', .2); Suono.soffio(.5, 1500, .15); } await pausa(180); } return ok / n; }
// Ripeti la fila dei colori.
async function chimica(liv) {
  pannello('Chimica', 'Guarda in che ordine si accendono e rifallo.'); const COL = [['Rosso', '#d81e34'], ['Giallo', '#f0b400'], ['Verde', '#3c9a4b'], ['Blu', '#1d3fc4'], ['Viola', '#8a3fb0']], fila = [], nota = el('div', 'grande piccolo', 'Guarda bene'), riga = el('div', 'fiale'); let tocco, aperto = false; const coda = []; const bt = COL.map(([n, c], i) => { const b = el('button', 'fiala'); b.style.setProperty('--c', c); b.setAttribute('aria-label', n); b.onpointerdown = e => { e.preventDefault(); if (tocco) tocco(i); else if (aperto) coda.push(i); }; return b; }); riga.append(...bt); $('panC').append(nota, riga);
  const lampo = async i => { bt[i].classList.add('acceso'); Suono.nota([262, 330, 392, 494, 587][i], .28, 'triangle', .25); await pausa(330 - liv * 45); bt[i].classList.remove('acceso'); await pausa(110); }; const giri = 5; let ok = 0; await pausa(700); for (let i = 0; i < 1 + liv; i++) fila.push(Math.random() * 5 | 0);
  for (let g = 0; g < giri; g++) { fila.push(Math.random() * 5 | 0); nota.textContent = 'Guarda bene'; await pausa(400); for (const i of fila) await lampo(i); nota.textContent = 'Tocca a te'; aperto = true; let bene = true; for (const i of fila) { const v = coda.length ? coda.shift() : await new Promise(si => tocco = si); tocco = null; await lampo(v); if (v !== i) { bene = false; break; } } aperto = false; coda.length = 0; if (bene) { ok++; nota.textContent = 'Giusto'; Suono.si(); } else { nota.textContent = 'Fa solo fumo'; Suono.no(); fila.length = Math.max(2, fila.length - 1); } await pausa(550); } chiudiPan(); return ok / giri;
}
async function lezione(forzata) {
  const quale = S.ora < 675 ? 0 : 1; inMissione = true; let mat;
  if (forzata) await UI.nero(() => { entra(ZONE.aula, 1.4, 1.4, PI); }, 'In classe. Per il cappuccio.'); else await UI.nero(() => entra(ZONE.aula, 1.4, 1.4, PI));
  visuale = { x: 3.6, y: 2.6, z: 4.6, tx: -1, ty: 1.1, tz: -3 }; const merlo = new Persona('Merlo', zona, -3.2, -4.9, { fisso: true }), cl = [0, 2, 3, 5, 6, 8, 11].map((b, i) => { const p = new Persona('Compagno', zona, zona.banchi[b][0], zona.banchi[b][1] + .1, { ry: PI, fisso: true }); p.seduto = true; return p; });
  mat = await scelta('Che lezione segui?', Object.entries(LEZ).map(([k, l]) => [`${l.nome}  ${S.lez[k] >= 3 ? 'finita, ripasso' : 'livello ' + (S.lez[k] + 1)}`, k]), { titolo: quale ? 'Seconda ora, 11:30' : 'Prima ora, 8:30' }); const L = LEZ[mat], liv = Math.min(2, S.lez[mat]);
  await di([merlo, { gin: 'Ginnastica in aula, la palestra è allagata. Io fischio, lei schiva.', ita: 'Zeri. Anzi, Franti. Mi risponda. Possibilmente senza svegliarmi.', chi: 'Io insegno latino. Il collega è scappato. Mescolate piano.' }[mat]]); fermo++; visuale = { x: 3.6, y: 2.6, z: 4.6, tx: -1, ty: 1.1, tz: -3 };
  const v = mat === 'gin' ? await frecce('Ginnastica', 'Premi la freccia che vedi, prima che finisca il tempo.', 12 + liv * 3, 1.25 - liv * .2) : mat === 'ita' ? await linguaLunga(liv) : await chimica(liv); fermo--;
  const passa_ = v >= .6; if (passa_) { Suono.premio(); condotta(S.lez.ita >= 3 ? 2 : 1); if (S.lez[mat] < 3) { const pr = L.premi[S.lez[mat]]; S.lez[mat]++; await di([merlo, v > .95 ? 'Otto. Non lo dica in giro.' : 'Sei più. Il più è per la giacca.'], ['', `${L.nome}, livello ${S.lez[mat]}. ${pr}`]); } else { soldi(3); await di([merlo, 'Bene. Il resto lo ripassi da solo.'], ['', 'Un compagno ti compra gli appunti: +3 €.']); } if (mat === 'chi') S.armi.fiale += 1 + Math.max(1, S.lez.chi); P1.hpMax = S.lez.gin >= 3 ? 140 : 100; } else await di([merlo, 'Cinque. Ci rivediamo. Purtroppo per tutti e due.'], ['', 'Serve più della metà delle risposte giuste. Domani si riprova.']);
  await UI.nero(() => { merlo.via(); cl.forEach(c => c.via()); S.slot[quale] = true; if (!quale) S.ora = Math.max(S.ora, 660); else { S.ora = Math.max(S.ora, 810); } entra(ZONE.fuori, ZONE.fuori.porte.aule.x, ZONE.fuori.porte.aule.z, LATO(3) - PI / 2 * 0); P1.ry = Math.atan2(SCUOLA.x - P1.x, SCUOLA.z - P1.z); cam.a = P1.ry + PI; }); Suono.campanella(); inMissione = false; assenza = 0; UI.avviso(quale ? '13:30. Libero fino a sera.' : '11:00. Mezz’ora di intervallo, poi la seconda lezione.', 4500); salva();
}
