// Il cuore: stato, schermo, movimento, botte, orario, telecamera.
const $ = i => document.getElementById(i), CHIAVE = 'sei-in-condotta-1';
const NUOVO = { m: 0, cond: 6, soldi: 5, giorno: 1, ora: 536, lez: { gin: 0, ita: 0, chi: 0 }, arma: 'fionda', armi: { fionda: false, biglie: 0, fiale: 0 }, skate: false, spalla: false, toppe: 0, casc: [], piuma: false, slot: [false, false], pizze: 0 };
let S = structuredClone(NUOVO), P1, cane, luce, tempo = 0, dtG = 0, inMissione = false, libero = false, fermo = 0, inizio = false;
const salva = () => { try { localStorage.setItem(CHIAVE, JSON.stringify(S)); } catch { } };
const carica = () => { try { return JSON.parse(localStorage.getItem(CHIAVE)); } catch { return null; } };

// --- Attese: le missioni sono racconti che aspettano che succeda qualcosa.
let attese = [], turno = 0;
class Fallita extends Error { }
const finche = f => new Promise((si, no) => attese.push({ f, si, no, t: turno }));
const aspetta = s => { const fine = tempo + s; return finche(() => tempo >= fine); };
const fallisci = m => { const a = attese; attese = []; turno++; a.forEach(x => x.no(new Fallita(m))); };

// --- Schermo
const UI = {
  avviso(t, ms = 3200) { const e = document.createElement('p'); e.textContent = t; $('avvisi').append(e); while ($('avvisi').children.length > 2) $('avvisi').firstChild.remove(); setTimeout(() => e.remove(), ms); },
  obiettivo(t) { $('obiettivo').textContent = t || ''; $('obiettivo').hidden = !t; },
  barra(t, v) { $('barra').hidden = t == null; if (t != null) { $('barraT').textContent = t; $('barraV').style.width = clamp(v, 0, 1) * 100 + '%'; } },
  async nero(f, testo = '') { fermo++; $('nero').textContent = testo; $('nero').classList.add('su'); await pausa(420); try { await f?.(); } finally { await pausa(testo ? 1300 : 160); $('nero').classList.remove('su'); fermo--; } },
  hud() { $('voto').textContent = S.cond; $('soldi').textContent = S.soldi + ' €'; $('vita').style.width = clamp(P1.hp / P1.hpMax, 0, 1) * 100 + '%'; const h = S.ora / 60 | 0, m = S.ora % 60 | 0; $('ora').textContent = h % 24 + ':' + String(m).padStart(2, '0'); $('giorno').textContent = ['lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato', 'domenica'][(S.giorno - 1) % 7]; const a = S.armi; $('armaN').textContent = S.arma === 'fionda' ? 'Fionda' : S.arma === 'biglie' ? 'Biglie ' + a.biglie : 'Fiala ' + a.fiale; $('tArma').hidden = !(a.fionda || a.biglie || a.fiale); $('tCambia').hidden = (a.fionda ? 1 : 0) + (a.biglie > 0) + (a.fiale > 0) < 2; $('tSkate').hidden = !S.skate || zona.interno; $('tSkate').classList.toggle('on', !!P1.skate); }
};
const pausa = ms => new Promise(r => setTimeout(r, ms));
// Condotta, soldi, premi
function condotta(n) { const v = S.cond; S.cond = clamp(S.cond + n, 5, 10); if (v !== S.cond) { UI.avviso(n > 0 ? `Condotta: ${S.cond}` : `Condotta: ${S.cond}. La penna fa clic.`); Suono.penna(); $('voto').classList.remove('pop'); void $('voto').offsetWidth; $('voto').classList.add('pop'); } }
function soldi(n) { S.soldi = Math.max(0, S.soldi + n); if (n > 0) Suono.si(); }

// --- Dialoghi. Ogni battuta e' [chi, testo, umore]. chi puo' essere una persona o un nome.
let visuale = null;
const NOMI = { Bonaventura: 'Agente Bonaventura', Corvino: 'La Corvino' };
async function di(...righe) {
  fermo++; document.body.classList.add('scena');
  try { for (const [chi, testo, umore] of righe) await battuta(chi, testo, umore); } finally { $('dialogo').hidden = true; fermo--; if (!fermo) document.body.classList.remove('scena'); }
}
function battuta(chi, testo, umore) {
  const p = typeof chi === 'object' && chi ? chi : zona.gente.find(g => g.nome === chi) || (chi === 'Tac' ? P1 : null), nome = p?.nome || chi || '';
  if (p) { if (umore && !p.cane) p.umore = umore; const o = p === P1 ? battuta.ult : P1; if (o && !p.fisso) p.guarda(o); if (p !== P1) { battuta.ult = p; if (!P1.fisso) P1.guarda(p); } p.vel = 0; inquadra(p, p === P1 ? battuta.ult : P1); }
  $('dialogo').hidden = false; $('chi').textContent = NOMI[nome] || nome; $('chi').hidden = !nome; $('dialogo').classList.toggle('tac', nome === 'Tac');
  return new Promise(fine => { let n = 0; const e = $('testo'); e.textContent = ''; const id = setInterval(() => { n = Math.min(testo.length, n + 2); e.textContent = testo.slice(0, n); if (p && !p.cane) p.parla = .15; if (n % 6 === 0 && testo[n] !== ' ') Suono.nota(p === P1 ? 300 : nome === 'Bonaventura' || nome === 'Luce' || nome === 'Corvino' ? 390 : 210, .03, 'triangle', .05); if (n >= testo.length) clearInterval(id); }, 28); battuta.avanti = () => { if (n < testo.length) { n = testo.length; e.textContent = testo; clearInterval(id); } else { battuta.avanti = null; clearInterval(id); if (p && umore && !p.cane) p.umore = p.calma || 'calmo'; fine(); } }; });
}
function inquadra(p, o) { if (!o || o === p) { visuale = { x: p.x + Math.sin(p.ry + .5) * 2.4, y: 1.7, z: p.z + Math.cos(p.ry + .5) * 2.4, tx: p.x, ty: p.cane ? .5 : 1.45, tz: p.z }; return; } const a = Math.atan2(o.x - p.x, o.z - p.z), d = clamp(dist(p, o), 1.1, 2.6) + .75, k = .42; visuale = { x: p.x + Math.sin(a + k) * d, y: p.cane ? 1 : 1.72, z: p.z + Math.cos(a + k) * d, tx: p.x + Math.sin(a) * .1, ty: p.cane ? .5 : (p.giu ? .9 : 1.42) * (p.a?.alt || 1), tz: p.z + Math.cos(a) * .1 }; }
// Scelta: opzioni [testo, valore, spento]. secondi facoltativi.
function scelta(domanda, opz, { sec = 0, titolo = '' } = {}) {
  fermo++; document.body.classList.add('scena'); $('scelta').hidden = false; $('domanda').textContent = domanda; $('sceltaT').textContent = titolo; $('sceltaT').hidden = !titolo; $('tempoS').hidden = !sec;
  return new Promise(si => { let id; const fine = v => { clearTimeout(id); $('scelta').hidden = true; fermo--; if (!fermo) document.body.classList.remove('scena'); si(v); }; $('opzioni').replaceChildren(...opz.map(([t, v, spento]) => { const b = document.createElement('button'); b.textContent = t; b.disabled = !!spento; b.onclick = () => { Suono.si(); fine(v); }; return b; })); if (sec) { const e = $('tempoS').firstElementChild; e.style.animation = 'none'; void e.offsetWidth; e.style.animation = `cala ${sec}s linear forwards`; id = setTimeout(() => { Suono.no(); fine(null); }, sec * 1000); } });
}
// Il tasto PARLA: di solito e' acceso.
async function parla(domanda, risposte) {
  if (risposte) return scelta(domanda, risposte, { titolo: 'PARLA' });
  P1.umore = 'scarpe'; inquadra(P1, battuta.ult); fermo++; document.body.classList.add('scena'); $('scelta').hidden = false; $('sceltaT').hidden = true; $('tempoS').hidden = true; $('domanda').textContent = domanda; let n = 0;
  await new Promise(si => { const b = document.createElement('button'); b.className = 'spento'; b.textContent = 'PARLA'; b.onclick = () => { n++; Suono.no(); b.classList.remove('trema'); void b.offsetWidth; b.classList.add('trema'); if (n === 2) $('domanda').textContent = 'Tac si guarda le scarpe.'; if (n >= 3) si(); }; $('opzioni').replaceChildren(b); });
  $('scelta').hidden = true; fermo--; if (!fermo) document.body.classList.remove('scena'); P1.umore = 'calmo';
}
// La telefonata: tu parli, di la' arrivano solo colpi. Riga = testo, numero di colpi, oppure {scegli:[...]}
async function telefonata(titolo, righe) {
  fermo++; Suono.modo = 'zitto'; $('tel').hidden = false; $('telT').textContent = titolo; $('telR').replaceChildren(); document.body.classList.add('scena');
  const riga = (t, c) => { const p = document.createElement('p'); p.className = c; p.textContent = t; $('telR').append(p); $('telR').scrollTop = 1e6; };
  const tocca = (t = 'Avanti') => new Promise(si => { const b = document.createElement('button'); b.textContent = t; b.onclick = () => { $('telB').replaceChildren(); si(); }; $('telB').replaceChildren(b); });
  for (const r of righe) { if (typeof r === 'number') { await pausa(750); $('cornetta').classList.add('batte'); for (let i = 0; i < r; i++) { Suono.tac(); $('cornetta').style.scale = 1.09; await pausa(110); $('cornetta').style.scale = 1; await pausa(270); } $('cornetta').classList.remove('batte'); riga(Array(r).fill('tac').join(' '), 'colpi'); await pausa(700); } else if (r.scegli) { const v = await new Promise(si => $('telB').replaceChildren(...r.scegli.map(([t, ...poi]) => { const b = document.createElement('button'); b.textContent = t; b.onclick = () => { $('telB').replaceChildren(); si([t, poi]); }; return b; }))); riga(v[0], 'mio'); for (const n of v[1]) if (typeof n === 'number') { await pausa(700); for (let i = 0; i < n; i++) { Suono.tac(); await pausa(380); } riga(Array(n).fill('tac').join(' '), 'colpi'); } else { await pausa(500); riga(n, 'nota'); } await tocca(); } else { riga(r.replace(/^\*/, ''), r[0] === '*' ? 'nota' : 'mio'); await tocca(); } }
  await tocca('Riaggancia'); $('tel').hidden = true; fermo--; if (!fermo) document.body.classList.remove('scena'); Suono.modo = 'giro';
}

// --- Luoghi
function entra(z, x, zz, ry = 0) { if (zona) zona.gruppo.visible = false; const v = zona; zona = z; z.gruppo.visible = true; if (P1) { P1.skate = null; P1.vaiZona(z, x, zz, ry); if (tavola) tavola.visible = false; cam.a = ry + PI; briciole.length = 0; for (const c of [cane, luce]) if (c?.segue) c.vaiZona(z, x + (c === cane ? .8 : -.9), zz, ry); } if (autorita && v !== z) togliAutorita(); cam.salta = true; }
const passa = (nome, x, z, ry) => UI.nero(() => { Suono.soffio(.2, 300, .4); entra(ZONE[nome], x, z, ry); });

// --- Telecamera
const cam = { a: PI, p: .32, d: 5.2, x: 0, y: 3, z: 0, salta: true, tx: 0, ty: 1.4, tz: 0 };
function telecamera(dt) {
  let x, y, z, tx, ty, tz, k = Math.min(1, dt * 9);
  if (cam.film) { [x, y, z, tx, ty, tz] = cam.film(tempo); k = 1; }
  else if (visuale && fermo) { ({ x, y, z, tx, ty, tz } = visuale); k = Math.min(1, dt * 7); }
  else {
    if (!fermo) visuale = null; const sens = .0052; cam.a -= Com.camX * sens; cam.p = clamp(cam.p + Com.camY * sens * .7, .06, 1.15); if (Com.camX || Com.camY) cam.lib = tempo; Com.camX = Com.camY = 0;
    const mv = P1.vel > 1 && tempo - (cam.lib || -9) > 1.1; if (mv && !P1.lotta) { const d = Math.atan2(Math.sin(P1.ry + PI - cam.a), Math.cos(P1.ry + PI - cam.a)); if (Math.abs(d) < 2.5) cam.a += d * dt * (P1.skate ? 2.4 : 1.15); }
    const pitch = zona.interno ? Math.max(cam.p, .52) : cam.p; let d = zona.interno ? 5.6 : P1.skate ? 6.4 : 5.2; tx = P1.x; ty = 1.45; tz = P1.z; const H = Math.cos(pitch);
    if (!zona.interno) for (let i = 2; i <= 12; i++) { const q = d * i / 12, X = tx + Math.sin(cam.a) * q * H, ZZ = tz + Math.cos(cam.a) * q * H, Y = ty + Math.sin(pitch) * q; if (zona.solidi.some(s => s.h > Y && s.h > 2 && nelSolido(s, X, ZZ, .25))) { d = Math.max(1.3, d * (i - 1) / 12); break; } }
    cam.dd = cam.salta ? d : mix(cam.dd ?? d, d, d < (cam.dd ?? d) ? .5 : dt * 3); x = tx + Math.sin(cam.a) * cam.dd * H; z = tz + Math.cos(cam.a) * cam.dd * H; y = ty + Math.sin(pitch) * cam.dd;
  }
  if (cam.salta) { k = 1; cam.salta = false; } for (const [n, v] of [['x', x], ['y', y], ['z', z], ['tx', tx], ['ty', ty], ['tz', tz]]) cam[n] = mix(cam[n], v, n[0] === 't' ? Math.min(1, k * 1.5) : k);
  cam.scossa = Math.max(0, (cam.scossa || 0) - dt * 1.4); const s = cam.scossa * .16; camera.position.set(cam.x + (Math.random() - .5) * s, cam.y + (Math.random() - .5) * s, cam.z); camera.lookAt(cam.tx, cam.ty, cam.tz);
}

// --- Giocatore
let tavola, anello, freccia, mirino; const briciole = [], colpi = [], terra = [], polveri = [];
function giocatore(dt) {
  const p = P1; if (p.giu > 0) { p.vel = 0; return; } p.inv = Math.max(0, (p.inv || 0) - dt); p.ric = Math.max(0, (p.ric || 0) - dt);
  const n = Math.hypot(Com.x, Com.y), az = Math.atan2(-Math.sin(cam.a) * Com.y + Math.cos(cam.a) * Com.x, -Math.cos(cam.a) * Com.y - Math.sin(cam.a) * Com.x);
  const nem = zona.gente.filter(g => g.nemico && !g.ko && dist(g, p) < 9); p.lotta = nem.length > 0; if (p.lotta) p.skate = null; else p.hp = Math.min(p.hpMax, p.hp + dt * 4);
  if (Com.usa('skate') && S.skate && !zona.interno && !p.lotta) { p.skate = p.skate ? null : { v: p.vel }; Suono.tonfo(); }
  if (p.salto > 0) { p.salto -= dt; muovi(p, Math.sin(p.saltoA) * 7.5 * dt, Math.cos(p.saltoA) * 7.5 * dt); p.vel = 0; }
  else if (p.stun > 0) p.vel = 0;
  else if (p.skate) { const k = p.skate; if (n > .15) { p.ry = gira(p.ry, az, dt * 3.6); k.v = mix(k.v, 5 + n * 5.5, dt * 1.5); } else k.v *= 1 - dt * .9; const ox = p.x, oz = p.z; muovi(p, Math.sin(p.ry) * k.v * dt, Math.cos(p.ry) * k.v * dt); if (k.v > 1 && Math.hypot(p.x - ox, p.z - oz) < k.v * dt * .35) k.v *= .5; p.vel = k.v; if (k.v > 2 && Math.random() < dt * 9) Suono.soffio(.12, 180 + k.v * 20, .08); }
  else if (n > .12 && !(p.az && p.az !== 'raccogli' && p.az !== 'lancio')) { const v = Com.corri && n > .6 ? (p.lotta ? 4.6 : 5.9) : 2.5; p.ry = gira(p.ry, az, Math.min(1, dt * 12)); muovi(p, Math.sin(p.ry) * v * dt * Math.min(1, n * 1.2), Math.cos(p.ry) * v * dt * Math.min(1, n * 1.2)); p.vel = v; p.psm = (p.psm || 0) + v * dt; if (p.psm > 1.5) { p.psm = 0; Suono.passo(); } }
  else p.vel = 0;
  const vicino = nem.sort((a, b) => dist(a, p) - dist(b, p))[0];
  if (Com.usa('colpo') && p.ric <= 0 && p.stun <= 0) { p.skate = null; p.combo = tempo - (p.comboT || 0) < .85 ? (p.combo % 3) + 1 : 1; p.comboT = tempo; const forte = p.combo === 3; if (vicino && dist(vicino, p) < 3) { p.guarda(vicino); if (dist(vicino, p) > 1) muovi(p, Math.sin(p.ry) * .55, Math.cos(p.ry) * .55); } p.fai(forte ? (S.spalla ? 'spalla' : 'calcio') : 'pugno' + p.combo, forte ? .42 : .27); p.ric = forte ? .46 : .25; Suono.vuoto(); setTimeout(() => picchia(p, forte), forte ? 150 : 90); }
  if (Com.usa('schiva') && p.ric <= 0) { const s = nem.find(g => g.stun > .1 && dist(g, p) < 1.7); if (s && S.lez.gin >= 2) { p.guarda(s); p.fai('spalla', .4); p.ric = .5; ferisci(s, 22, p, true); UI.avviso('Presa!', 900); } else { p.skate = null; p.salto = .3; p.inv = .42 + S.lez.gin * .04; p.saltoA = n > .2 ? az : vicino ? Math.atan2(p.x - vicino.x, p.z - vicino.z) : p.ry; p.fai('schiva', .3); p.ric = .5; Suono.vuoto(); } }
  if (Com.usa('cambia')) { const L = ['fionda', 'biglie', 'fiale'].filter(a => a === 'fionda' ? S.armi.fionda : S.armi[a] > 0); S.arma = L[(L.indexOf(S.arma) + 1) % L.length] || 'fionda'; }
  if (Com.usa('arma') && p.ric <= 0) usaArma(nem);
  if (tavola) { tavola.visible = !!p.skate; tavola.position.set(p.x, .11, p.z); tavola.rotation.y = p.ry; p.y = p.skate ? .17 : 0; }
  p.brT = (p.brT || 0) - dt; if (p.brT < 0) { p.brT = .3; briciole.push({ x: p.x, z: p.z }); if (briciole.length > 40) briciole.shift(); }
}
function bersaglio(max = 24) { let b = null, m = 1e9; for (const g of zona.gente) if ((g.nemico || g.bersaglio) && !g.ko && !(g.giu > 0)) { const d = dist(g, P1), a = Math.abs(Math.atan2(Math.sin(Math.atan2(g.x - P1.x, g.z - P1.z) - cam.a - PI), Math.cos(Math.atan2(g.x - P1.x, g.z - P1.z) - cam.a - PI))); if (d < max && a < .75) { const q = d * .3 + a * 14; if (q < m) { m = q; b = g; } } } return b; }
function usaArma() {
  const p = P1; if (S.arma === 'fionda' && S.armi.fionda) { const b = bersaglio(); if (b) p.guarda(b); else p.ry = cam.a + PI; p.fai('mira', .35); p.ric = .5; Suono.fionda(); setTimeout(() => lancia(p, b, 26, 'fionda'), 170); }
  else if (S.arma === 'biglie' && S.armi.biglie > 0) { S.armi.biglie--; p.fai('raccogli', .4); p.ric = .5; Suono.biglie(); const g = new T.Group(), q = []; for (let i = 0; i < 16; i++) { const a = Math.random() * 7, r = Math.sqrt(Math.random()) * 1.4; q.push(sfe(.06, Math.cos(a) * r, .06, Math.sin(a) * r, scegli(['#3f7fbf', '#e2574c', '#ffd23f', '#6fbf5c']), 1, 1, 1, 6)); } g.add(oggetto(q)); g.position.set(p.x + Math.sin(p.ry) * 1.3, 0, p.z + Math.cos(p.ry) * 1.3); zona.gruppo.add(g); terra.push({ g, x: g.position.x, z: g.position.z, t: 30, tipo: 'biglie', zona }); }
  else if (S.arma === 'fiale' && S.armi.fiale > 0) { S.armi.fiale--; p.ry = cam.a + PI; const b = bersaglio(14); if (b) p.guarda(b); p.fai('lancio', .35); p.ric = .6; setTimeout(() => lancia(p, b, 15, 'fiala'), 180); }
  if (S.arma !== 'fionda' && !S.armi[S.arma]) S.arma = 'fionda';
}
function lancia(da, a, v, tipo) { const c = { fionda: '#6d6a72', fiala: '#8fd14f', ciabatta: '#e35d8c', secchio: '#58b6cf' }[tipo], m = oggetto(tipo === 'ciabatta' ? [box(.13, .06, .32, 0, 0, 0, c), box(.14, .09, .12, 0, .04, .05, '#fff')] : [sfe(tipo === 'fionda' ? .08 : tipo === 'secchio' ? .3 : .13, 0, 0, 0, c)]); zona.gruppo.add(m); const dx = a ? a.x - da.x : Math.sin(da.ry) * 14, dz = a ? a.z - da.z : Math.cos(da.ry) * 14, d = Math.hypot(dx, dz) || 1; colpi.push({ m, x: da.x + dx / d * .5, y: 1.4, z: da.z + dz / d * .5, vx: dx / d * v, vz: dz / d * v, vy: tipo === 'fionda' ? .4 : d / v * 3.4 - .6, g: tipo === 'fionda' ? 2 : tipo === 'ciabatta' ? 0 : 7, da, a, tipo, t: 2.4, v, zona }); }
function polvere(x, y, z, c = '#fff', n = 7, r = .12, zz = zona) { for (let i = 0; i < n; i++) { const m = new T.Mesh(polvere.g ||= new T.SphereGeometry(1, 6, 5), new T.MeshBasicMaterial({ color: c, transparent: true, opacity: .85 })); m.position.set(x, y, z); m.scale.setScalar(r); zz.gruppo.add(m); polveri.push({ m, vx: (Math.random() - .5) * 4, vy: Math.random() * 2.6, vz: (Math.random() - .5) * 4, t: .5, r, zz }); } }
function picchia(p, forte) {
  if (p.stun > .1 || p.giu > 0) return; let preso = false;
  for (const g of [...zona.gente]) { if (g === p || g.cane) continue; const d = dist(g, p); if (d > 1.65) continue; const a = Math.atan2(g.x - p.x, g.z - p.z) - p.ry; if (Math.cos(a) < .25) continue;
    if (g.giu > 0 || g.ko) { if (!picchia.det) { picchia.det = 1; UI.avviso('Chi è per terra non si tocca.'); } continue; }
    if (!g.nemico) { if (g.banda && libero && !inMissione) provoca(g); else continue; }
    ferisci(g, forte ? (S.spalla ? 30 : 22) : 13, p, forte); preso = true; if (!forte) break; }
  if (preso) cam.scossa = forte ? .8 : .35;
}
function provoca(g) { for (const o of zona.gente) if (o.banda === g.banda && dist(o, g) < 9) { o.nemico = true; o.lotta = true; } UI.avviso(g.banda === 'nonni' ? 'I Nonni se la prendono.' : 'La banda se la prende.'); if (!zona.interno && S.ora < 810) condotta(-1); }
function ferisci(g, danno, da, terraGiu) {
  if (g === P1) { if (g.inv > 0) { if (da?.nemico) { da.stun = 1.1; da.fai('botta', .5); if (da.a.extra?.includes('ciabatte') && Math.random() < .6) { scivola(da, 'La ciabatta! Scivola.'); } } return; } g.hp -= danno; g.stun = .28; g.fai('botta', .3); Suono.pugno(); cam.scossa = .7; polvere(g.x, 1.4, g.z, '#ffd23f', 5); $('botta').classList.remove('su'); void $('botta').offsetWidth; $('botta').classList.add('su'); if (g.hp <= 0) perso(); return; }
  g.hp -= danno; g.stun = Math.max(g.stun, terraGiu ? .8 : .42); g.fai('botta', .35); g.stato = null; Suono.pugno(); polvere(g.x, 1.5 * (g.a.alt || 1), g.z, terraGiu ? '#ffd23f' : '#fff', terraGiu ? 9 : 5); const a = Math.atan2(g.x - da.x, g.z - da.z); muovi(g, Math.sin(a) * (terraGiu ? .8 : .22), Math.cos(a) * (terraGiu ? .8 : .22)); if (S.toppe && terraGiu && !g.fronte) g.fronte = ' NONNO';
  if (g.hp <= 0) { g.ko = true; g.giu = 1e9; g.lotta = false; Suono.tonfo(); if (g.alKO) g.alKO(); } else if (terraGiu && S.spalla) scivola(g);
}
function scivola(g, t) { if (g.ko || g.giu > 0) return; g.giu = 2.2; g.stato = null; Suono.tonfo(); polvere(g.x, .3, g.z, '#e8dcc6', 6); if (t) UI.avviso(t, 1500); g.hp -= 12; if (g.hp <= 0) { g.ko = true; g.giu = 1e9; g.alKO?.(); } }
async function perso() { if (P1.giu > 0) return; P1.giu = 1e9; P1.hp = 0; Suono.no(); if (inMissione) return fallisci('Ti hanno steso.'); await pausa(1300); await UI.nero(() => { P1.giu = 0; P1.hp = P1.hpMax; zona.gente.forEach(g => { if (g.nemico && !g.ko) { g.nemico = g.lotta = false; } }); entra(ZONE.dormM, -6.4, 4.5, 0); }, 'Qualcuno ti ha portato in stanza. Non dice chi.'); }

// --- Chi ti mena
let turniAtt = 0;
function menare(g, dt) {
  const p = P1, d = dist(g, p); g.lotta = true; if (g.stun > 0 || g.giu > 0) { g.vel = 0; if (g.stato && g.stato !== 'fuori') g.stato = null; return; } if (p.giu > 0) { g.vel = 0; return; }
  g.att = (g.att ?? 1 + Math.random() * 1.5) - dt;
  if (g.stato === 'carica') { g.vel = 0; g.guarda(p, dt * 6); g.st -= dt; if (g.st <= 0) { g.stato = 'colpo'; g.st = .3; g.fai(Math.random() < .5 ? 'pugno1' : 'calcio', .32); Suono.vuoto(); g.dato = false; } return; }
  if (g.stato === 'colpo') { g.st -= dt; if (g.st < .17 && !g.dato) { g.dato = true; muovi(g, Math.sin(g.ry) * .35, Math.cos(g.ry) * .35); const a = Math.atan2(p.x - g.x, p.z - g.z) - g.ry; if (dist(g, p) < 1.55 && Math.cos(a) > .3) ferisci(p, g.forza || 9, g); } if (g.st <= 0) { g.stato = null; g.att = 1.1 + Math.random() * 1.6; } return; }
  const tocca = zona.gente.filter(o => o.nemico && !o.ko && !(o.giu > 0)).sort((a, b) => dist(a, p) - dist(b, p)).indexOf(g) < 2, R = tocca && g.att < .3 ? 1.15 : 2.7;
  if (g.att <= 0 && d < 1.6) { g.stato = 'carica'; g.st = .46; g.fai('carica', .5); return; }
  if (d > R + .25) vaDa(g, p, g.passo || 3.3, dt, R); else if (d < R - .5) { g.guarda(p, 1); muovi(g, -Math.sin(g.ry) * 1.5 * dt, -Math.cos(g.ry) * 1.5 * dt); g.vel = 1.5; } else { g.guarda(p, dt * 8); g.gi ??= Math.random() < .5 ? 1 : -1; muovi(g, Math.cos(g.ry) * g.gi * dt * .9, -Math.sin(g.ry) * g.gi * dt * .9); g.vel = 1; }
}
// Segue il giocatore: dritto se lo vede, altrimenti sulle sue tracce.
function vaDa(g, p, v, dt, stop = .8) { g.via_ = (g.via_ || 0) - dt; if (g.via_ < 0) { g.via_ = .35; g.meta = null; if (dist(g, p) > 2.5 && !libera(g.zona, g, p)) for (let i = briciole.length - 1; i >= 0; i--) if (libera(g.zona, g, briciole[i], .32)) { g.meta = briciole[i]; break; } } const m = g.meta || p; if (g.meta && dist(g, m) < .7) g.via_ = 0; return g.verso(m.x, m.z, v, dt, g.meta ? .2 : stop); }

// --- La gente: gira, sta seduta, chiacchiera
function vita(g, dt) {
  if (g.giu > 0) { g.vel = 0; if (g.giu < 1e8) { g.giu -= dt; if (g.giu <= 0) g.giu = 0; } return; } if (g.ai) { g.ai(g, dt); return; } if (g.nemico) { menare(g, dt); return; } if (g.stun > 0) { g.vel = 0; return; }
  if (g.segue) { const d = dist(g, P1); if (d > 30) { g.x = P1.x - Math.sin(P1.ry) * 2; g.z = P1.z - Math.cos(P1.ry) * 2; } if (d > (g.cane ? 1.7 : 2.2)) vaDa(g, P1, clamp(d * 1.7, 2, 9.5), dt, 1.5); else g.vel = 0; return; }
  if (g.giro) { g.at = (g.at ?? Math.random() * 5) - dt; if (g.at > 0) { g.vel = 0; return; } if (!g.meta2) { const a = Math.random() * 7, r = Math.random() * g.giro; g.meta2 = { x: g.casa.x + Math.cos(a) * r, z: g.casa.z + Math.sin(a) * r }; g.mt = 9; } g.mt -= dt; if (g.verso(g.meta2.x, g.meta2.z, 1.35, dt) || g.mt < 0) { g.meta2 = null; g.vel = 0; g.at = 2 + Math.random() * 6; } return; }
  g.vel = 0; if (dist(g, P1) < 3 && !g.fisso) g.guarda(P1, dt * 4);
}

// --- Bonaventura e la Ronda: finche' c'e' lezione, ti cercano.
let autorita = null, assenza = 0; const inLezione = () => (S.ora >= 510 && S.ora < 660 && !S.slot[0]) || (S.ora >= 690 && S.ora < 810 && !S.slot[1]);
function togliAutorita() { if (autorita) { autorita.via(); autorita = null; } if (Suono.modo === 'fuga') Suono.modo = 'giro'; assenza = 0; }
function sorveglia(dt) {
  if (zona.nome !== 'fuori' || inMissione) return; const isola = P1.x > 66, bigia = inLezione();
  if (!bigia) { if (autorita && !autorita.ciao) { const a = autorita; a.ciao = true; a.ai = g => { g.vel = 0; g.guarda(P1, .1); }; Suono.modo = 'giro'; UI.avviso(a.nome === 'Bonaventura' ? 'Bonaventura si ferma. «Ciao, Tacito.»' : 'La Ronda ripone il blocchetto.'); setTimeout(() => autorita === a && togliAutorita(), 5000); } return; }
  assenza += dt; const pol = zona.auto[0], vista = Math.hypot(pol.x - P1.x, pol.z - P1.z) < 24;
  if (!autorita && (assenza > (isola ? 22 : 30) || (assenza > 6 && !isola && vista))) {
    let q; if (isola) q = [...Array(12)].map((_, i) => ({ x: SCUOLA.x + Math.cos(i / 12 * 6.28) * (Math.hypot(P1.x - SCUOLA.x, P1.z - SCUOLA.z) < 17 ? 11 : 32), z: SCUOLA.z + Math.sin(i / 12 * 6.28) * (Math.hypot(P1.x - SCUOLA.x, P1.z - SCUOLA.z) < 17 ? 11 : 32) })).filter(a => !zona.solidi.some(s => nelSolido(s, a.x, a.z, .5))).sort((a, b) => Math.abs(dist(a, P1) - 14) - Math.abs(dist(b, P1) - 14))[0]; else if (vista) q = { x: pol.x + 1.8, z: pol.z }; else { q = briciole.find(b => dist(b, P1) > 14) || { x: 25, z: clamp(P1.z + 20, -40, 50) }; }
    autorita = new Persona(isola ? 'Verbale' : 'Bonaventura', zona, q.x, q.z, { tipo: 'Ronda' }); autorita.t0 = tempo; autorita.ai = insegue; Suono.fischio(); Suono.modo = 'fuga'; UI.avviso(isola ? 'La Ronda: «Non dovresti essere in classe?»' : 'Bonaventura: «Zeri! C’è lezione!»'); if (!isola) setTimeout(() => Suono.sirena(), 900);
  }
}
function insegue(g, dt) { const d = dist(g, P1), v = Math.min(6.35, 5 + (tempo - g.t0) * .035); g.r = .3; vaDa(g, P1, v, dt, .9); if (d < 1.25 && !(P1.inv > 0) && !fermo) { beccato(g); return; } g.perso = d > 30 ? (g.perso || 0) + dt : 0; if (g.perso > 4) { UI.avviso('Seminata. Per ora.'); togliAutorita(); assenza = -12; } if (Math.random() < dt * .12) Suono.fischio(); }
async function beccato(g) { const bon = g.nome === 'Bonaventura'; g.ai = null; P1.skate = null; Suono.modo = 'giro'; await di([g, bon ? scegli(['Preso. Hai corso bene, però.', 'Allora: la scuola è di là. È sempre stata di là.', 'Zeri. Il mare c’è anche dopo le 13:30.']) : 'Nota. Orario, luogo, motivo. Motivo?'], ['Tac', scegli(['Stavo controllando se il mare c’era ancora.', 'Mi ero perso. In un paese con tre strade.', 'Facevo ginnastica. Da solo.'])]); condotta(-1); togliAutorita(); await lezione(true); }

// --- Cicli
function proiettili(dt) {
  for (let i = colpi.length - 1; i >= 0; i--) { const c = colpi[i]; c.t -= dt; if (c.tipo === 'ciabatta' && c.a) { const a = Math.atan2(c.a.x - c.x, c.a.z - c.z); c.vx = mix(c.vx, Math.sin(a) * c.v, dt * 2.4); c.vz = mix(c.vz, Math.cos(a) * c.v, dt * 2.4); } c.vy -= c.g * dt; c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt; c.m.position.set(c.x, c.y, c.z); c.m.rotation.y += dt * 14; let via = c.t <= 0 || c.y < .05; const nemici = c.da === P1 ? zona.gente.filter(g => g !== P1 && !g.cane && (g.nemico || g.bersaglio)) : [P1];
    for (const g of nemici) if (!via && !(g.giu > 0) && Math.hypot(g.x - c.x, g.z - c.z) < .55 && c.y < 2.1) { via = true; if (c.tipo === 'ciabatta') { if (g.inv > 0) { via = false; continue; } g.stun = .7; g.fai('botta', .5); Suono.pugno(); c.quando?.(); } else if (c.tipo === 'secchio') { if (!(g.inv > 0)) { g.stun = .5; g.fai('botta', .4); c.quando?.(); } } else if (c.tipo === 'fionda') ferisci(g, g.fragile || 19, P1, false); }
    if (!via && c.tipo !== 'ciabatta' && zona.solidi.some(s => !s.via && (s.h || 1) > c.y && nelSolido(s, c.x, c.z, 0))) via = true;
    if (via) { if (c.tipo === 'fiala') { Suono.soffio(.6, 700, .4); terra.push({ x: c.x, z: c.z, t: 7, tipo: 'puzza', zona, n: 0 }); } else if (c.tipo === 'secchio') { Suono.soffio(.4, 1200, .5); polvere(c.x, .5, c.z, '#8fd8ea', 10, .16); } else polvere(c.x, Math.max(.2, c.y), c.z, '#ddd', 3, .06); zona.gruppo.remove(c.m); c.m.geometry.dispose(); colpi.splice(i, 1); } }
  for (let i = terra.length - 1; i >= 0; i--) { const t = terra[i]; t.t -= dt; if (t.zona === zona) for (const g of zona.gente) if (g !== P1 && !g.cane && g.nemico && !(g.giu > 0)) { const d = Math.hypot(g.x - t.x, g.z - t.z); if (t.tipo === 'biglie' && d < 1.5 && g.vel > 1) { scivola(g); Suono.biglie(); t.t -= 7; } if (t.tipo === 'puzza' && d < 3) { g.stun = .3; g.hp -= dt * 9; if (g.hp <= 0) { g.ko = true; g.giu = 1e9; g.alKO?.(); } } } if (t.tipo === 'puzza' && (t.n -= dt) < 0) { t.n = .12; polvere(t.x + (Math.random() - .5) * 3, .5, t.z + (Math.random() - .5) * 3, '#a6cf5a', 1, .34, t.zona); } if (t.t <= 0) { if (t.g) { t.zona.gruppo.remove(t.g); } terra.splice(i, 1); } }
  for (let i = polveri.length - 1; i >= 0; i--) { const q = polveri[i]; q.t -= dt; q.m.position.x += q.vx * dt; q.m.position.y += q.vy * dt; q.m.position.z += q.vz * dt; q.m.scale.setScalar(q.r * (1.6 - q.t)); q.m.material.opacity = q.t * 1.6; if (q.t <= 0) { q.zz.gruppo.remove(q.m); q.m.material.dispose(); polveri.splice(i, 1); } }
}
function traffico(dt) { for (const a of zona.auto || []) { const davanti = Math.abs(P1.x - a.x) < 2.2 && (P1.z - a.z) * a.v > 0 && (P1.z - a.z) * a.v < 7, ferma = davanti || (a.polizia && (autorita || a.ferma)); a.k = mix(a.k ?? 1, ferma ? 0 : 1, dt * 3); a.z += a.v * a.k * dt * (a.polizia ? 5 : 7); if (a.z > 54) { a.v = -1; a.x = 16; a.z = 54; } if (a.z < -42) { a.v = 1; a.x = 20.2; a.z = -42; } a.g.position.set(a.x, 0, a.z); a.g.rotation.y = a.v > 0 ? 0 : PI; a.s.x = a.x; a.s.z = a.z; if (davanti && a.k > .4 && !a.bip) { a.bip = 1; Suono.nota(420, .25, 'square', .06); setTimeout(() => a.bip = 0, 2500); } } }

// --- Obiettivi sul terreno
let meta = null; const vai = (x, z, r = 1.6) => { meta = { x, z, r }; return finche(() => Math.hypot(P1.x - x, P1.z - z) < r).finally(() => { meta = null; }); };
let azioneOra = null;
function azioni() {
  azioneOra = null; let m = 1e9; if (!fermo && !P1.lotta && P1.giu <= 0) { for (const a of zona.azioni) { if (a.se && !a.se()) continue; const d = Math.hypot(P1.x - (a.p ? a.p.x : a.x), P1.z - (a.p ? a.p.z : a.z)); if (d < (a.r || 1.7) && d < m) { m = d; azioneOra = a; } } if (libero && !inMissione) for (const g of zona.gente) { if (g === P1 || g.nemico || g.ko || g.giu > 0 || g === autorita) continue; const d = dist(g, P1); if (d < 1.6 && d < m - .5) { m = d; azioneOra = { nome: g.cane ? 'Accarezza' : 'Parla', fai: () => chiacchiera(g) }; } } }
  $('tAzione').hidden = !azioneOra; if (azioneOra) $('tAzione').textContent = typeof azioneOra.nome === 'function' ? azioneOra.nome() : azioneOra.nome; if (Com.usa('azione') && azioneOra) { P1.vel = 0; azioneOra.fai(); }
}
function segnali() {
  const m = meta || (libero && !inMissione ? prossima() : null); anello.visible = freccia.visible = !!m && !cam.film; if (!m || cam.film) return $('dist').hidden = true; if (anello.parent !== zona.gruppo) zona.gruppo.add(anello, freccia); anello.position.set(m.x, .06, m.z); anello.scale.setScalar(1 + Math.sin(tempo * 4) * .08); freccia.position.set(m.x, 2.7 + Math.sin(tempo * 3) * .18, m.z); freccia.rotation.y = tempo * 1.6; const d = Math.hypot(m.x - P1.x, m.z - P1.z); $('dist').hidden = d < 4 || !!fermo; $('dist').textContent = Math.round(d) + ' m';
  const v = new T.Vector3(m.x, 1.5, m.z).project(camera), dietro = v.z > 1; let sx = v.x, sy = v.y; if (dietro) { sx = -sx; sy = -Math.abs(sy) - .5; } const L = Math.max(Math.abs(sx) / .86, Math.abs(sy) / .6, 1); sx /= L; sy /= L; $('dist').style.left = (sx * .5 + .5) * innerWidth + 'px'; $('dist').style.top = (-sy * .5 + .5) * innerHeight - 40 + 'px';
}
// --- Mappa piccola
let fondoMappa; const SM = 2, OX = 66, OZ = 48;
function creaMappa() { const c = fondoMappa = document.createElement('canvas'); c.width = 224 * SM; c.height = 110 * SM; const x = c.getContext('2d'); x.scale(SM, SM); x.translate(OX, OZ); x.fillStyle = '#edf2ff'; x.fillRect(-62, -44, 92, 100); x.fillRect(28, -14, 42, 8); x.fillRect(28, 44, 40, 8); x.beginPath(); x.arc(SCUOLA.x, SCUOLA.z, 40, 0, 7); x.fill(); x.fillStyle = '#c3d3f9'; x.fillRect(14, -44, 9, 100); x.fillStyle = '#1d3fc4'; for (const s of ZONE.fuori.solidi) { if (s.hx * s.hz < 3 || zona.auto?.some(a => a.s === s)) continue; x.save(); x.translate(s.x, s.z); x.rotate(-s.a); x.fillRect(-s.hx, -s.hz, s.hx * 2, s.hz * 2); x.restore(); } }
function mappa() { const c = $('mappa'), x = c.getContext('2d'), W = c.width, k = 1.7; c.hidden = zona.interno; if (zona.interno) return; x.save(); x.fillStyle = '#7f9fee'; x.fillRect(0, 0, W, W); x.translate(W / 2, W / 2); x.scale(k, k); x.rotate(cam.a); x.translate(-P1.x, -P1.z); x.drawImage(fondoMappa, -OX, -OZ, 224, 110); const punto = (o, col, r = 3) => { x.fillStyle = col; x.beginPath(); x.arc(o.x, o.z, r, 0, 7); x.fill(); }; for (const a of zona.auto) if (a.polizia) punto(a, '#26366e', 2.6); if (autorita) punto(autorita, '#d81e34', 3.2); const m = meta || (libero && !inMissione ? prossima() : null); if (m) { const d = Math.hypot(m.x - P1.x, m.z - P1.z), l = W / 2 / k - 4, q = d > l ? l / d : 1; punto({ x: P1.x + (m.x - P1.x) * q, z: P1.z + (m.z - P1.z) * q }, '#d81e34', 4); } x.restore(); x.save(); x.translate(W / 2, W / 2); x.rotate(PI - P1.ry + cam.a); x.fillStyle = '#d81e34'; x.strokeStyle = '#fff'; x.lineWidth = 3; x.beginPath(); x.moveTo(0, -11); x.lineTo(8, 9); x.lineTo(0, 5); x.lineTo(-8, 9); x.closePath(); x.stroke(); x.fill(); x.restore(); }

// --- L'orologio della giornata
function orologio(dt) {
  if (inMissione || !libero || fermo) return; const v = S.ora; S.ora += dt * .85; const suona = t => v < t && S.ora >= t;
  if (suona(510)) { Suono.campanella(); UI.avviso('8:30. Suona la campanella: c’è lezione.'); } if (suona(690)) { Suono.campanella(); if (!S.slot[1]) UI.avviso('11:30. Seconda lezione.'); } if (suona(810)) { Suono.campanella(); UI.avviso('13:30. Ultima campanella: il pomeriggio è tuo.'); }
  if (suona(845)) UI.avviso(scegli(['14:05. Il Corvo: «Qualcuno in 2ª A dorme con il peluche. È un’orata.»', '14:05. Il Corvo: «Il vitello del mercoledì non è vitello. Gino piange.»', '14:05. Il Corvo: «Zeri parla nel sonno. Dice sempre un nome.»']), 6000); if (suona(1380)) UI.avviso('23:00. «Buonanotte a chi c’è.»'); if (S.ora >= 1440) dormi('Mezzanotte. Ti addormenti in piedi.');
}
async function dormi(t = 'Buonanotte a chi c’è.') { P1.skate = null; await UI.nero(() => { S.giorno++; S.ora = 465; S.slot = [false, false]; P1.hp = P1.hpMax; togliAutorita(); entra(ZONE.dormM, -6.4, 4.5, 0); salva(); }, t); UI.avviso('7:45. La prima lezione è alle 8:30, nelle aule in fondo al cortile.', 5000); }

let ultimo = 0, lento = 0, qual = 1, contaM = 0;
function fotogramma(ora) {
  requestAnimationFrame(fotogramma); const dt = Math.min(.05, (ora - ultimo) / 1000 || .016); ultimo = ora; passo(dt); render.render(scena, camera);
  if (dt > .03) lento += dt; else lento = Math.max(0, lento - dt * .5); if (lento > 3 && qual > .55) { qual -= .15; lento = 0; misura(); }
}
function passo(dt) {
  tempo += dt; Suono.musica(); if (!P1) return;
  if (inizio) {
    if (!fermo) { giocatore(dt); orologio(dt); sorveglia(dt); } else { P1.vel = 0; P1.lotta = false; for (const k in Com.premuto) { if (k === 'azione' && Com.premuto[k] && battuta.avanti) battuta.avanti(); Com.premuto[k] = false; } }
    for (const g of [...zona.gente]) { if (g !== P1) { if (!fermo) vita(g, dt); else if (g.copione) g.copione(g, dt); else g.vel = 0; } const lontano = !zona.interno && Math.hypot(g.x - cam.x, g.z - cam.z) > 75; g.g.visible = !lontano && g.visibile !== false; if (!lontano) g.aggiorna(dt); }
    proiettili(dt); azioni();
    if (Suono.modo !== 'fuga' && Suono.modo !== 'zitto') Suono.modo = P1.lotta ? 'botte' : !zona.interno && (S.ora > 1230 || S.ora < 400) || zona.nome === 'soffitta' ? 'notte' : 'giro';
    for (let i = attese.length - 1; i >= 0; i--) { const a = attese[i]; if (a && a.f(dt)) { attese.splice(i, 1); a.si(); } } UI.hud(); segnali(); if (contaM++ % 3 === 0) mappa();
  } else for (const g of zona.gente) { g.vel = 0; if (Math.hypot(g.x - cam.x, g.z - cam.z) < 70) g.aggiorna(dt); }
  if (!zona.interno) traffico(dt); mare.material.uniforms.t.value = tempo; for (const c of cassette) if (c.g.visible) c.g.rotation.y = tempo * 1.5;
  telecamera(dt); cupola.position.set(cam.x, 0, cam.z); stelle.position.copy(cupola.position); nuvole.rotation.y = tempo * .002; luceOra(S.ora / 60, inizio ? P1.x : cam.tx, inizio ? P1.z : cam.tz);
}
function misura() { const w = innerWidth, h = innerHeight; render.setPixelRatio(Math.min(devicePixelRatio || 1, 2) * qual); render.setSize(w, h, false); camera.aspect = w / h; camera.fov = w < h ? 66 : 52; camera.updateProjectionMatrix(); }
