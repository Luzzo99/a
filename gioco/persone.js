// I personaggi: corpo, faccia, movimenti. Guardano verso +z.
const FACCE = {};
function faccia(tipo, pelle, trucco = '') {
  const k = tipo + pelle + trucco; if (FACCE[k]) return FACCE[k];
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'); x.lineCap = 'round';
  const chiuso = tipo === 'chiusi' || tipo === 'giu';
  for (const s of [-1, 1]) {
    const ex = 64 + s * 23, ey = 54;
    if (chiuso) { x.strokeStyle = '#1b1420'; x.lineWidth = 4; x.beginPath(); x.arc(ex, ey - 3, 9, .3, PI - .3); x.stroke(); }
    else { x.fillStyle = '#fff'; x.beginPath(); x.ellipse(ex, ey, 11, 13, 0, 0, 7); x.fill(); x.fillStyle = '#1b1420'; x.beginPath(); x.ellipse(ex - s * 1.5, ey + (tipo === 'scarpe' ? 7 : 2), 6, 7.5, 0, 0, 7); x.fill(); x.fillStyle = '#fff'; x.beginPath(); x.arc(ex + 1, ey - 1, 2.2, 0, 7); x.fill(); }
    const inc = { rabbia: 7, scarpe: -5, triste: -6, sorpresa: -1 }[tipo] ?? 1, su = tipo === 'sorpresa' ? -7 : 0;
    x.strokeStyle = trucco.includes('grigio') ? '#8d8a92' : '#2a1b18'; x.lineWidth = 5.5; x.beginPath(); x.moveTo(ex - s * 11, 36 + inc + su); x.lineTo(ex + s * 12, 36 - inc + su); x.stroke();
  }
  x.strokeStyle = x.fillStyle = '#6d2230'; x.lineWidth = 4.5; x.beginPath();
  if (tipo === 'parla') { x.ellipse(64, 93, 11, 9, 0, 0, 7); x.fill(); } else if (tipo === 'sorpresa') { x.ellipse(64, 95, 6, 8, 0, 0, 7); x.fill(); }
  else if (tipo === 'rabbia') { x.fillStyle = '#fff'; x.fillRect(51, 88, 26, 9); x.strokeRect(51, 88, 26, 9); }
  else if (tipo === 'sorriso') { x.arc(64, 84, 14, .3, PI - .3); x.stroke(); } else if (tipo === 'triste' || tipo === 'giu') { x.arc(64, 103, 12, PI + .4, -.4); x.stroke(); }
  else { x.moveTo(54, 93); x.quadraticCurveTo(66, 96, 76, 90); x.stroke(); }
  x.fillStyle = 'rgba(225,90,80,.22)'; for (const s of [-1, 1]) { x.beginPath(); x.arc(64 + s * 38, 76, 10, 0, 7); x.fill(); }
  if (trucco.includes('occhiali')) { x.strokeStyle = '#22202a'; x.lineWidth = 4; for (const s of [-1, 1]) { x.beginPath(); x.arc(64 + s * 23, 55, 18, 0, 7); x.stroke(); } x.beginPath(); x.moveTo(59, 54); x.lineTo(69, 54); x.stroke(); }
  if (trucco.includes('baffi')) { x.fillStyle = '#5b4a42'; x.beginPath(); x.ellipse(52, 82, 14, 5, -.2, 0, 7); x.ellipse(76, 82, 14, 5, .2, 0, 7); x.fill(); }
  if (trucco.includes('NONNO')) { x.fillStyle = '#b3203a'; x.font = '900 22px sans-serif'; x.textAlign = 'center'; x.fillText('NONNO', 64, 22); }
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace;
  return FACCE[k] = new T.MeshLambertMaterial({ map: t, transparent: true });
}
const GEO_FACCIA = new T.SphereGeometry(.202, 14, 10, PI / 2 - .95, 1.9, PI / 2 - .82, 1.64);
function capelli(tipo, c) {
  const P = [], q = (r, x, y, z, a, b, d) => P.push(sfe(r, x, y, z, c, a, b, d, 9));
  if (tipo === 'calvo') { q(.1, -.17, .0, -.05, .6, 1, 1.2); q(.1, .17, .0, -.05, .6, 1, 1.2); return P; }
  if (tipo === 'nudo') return P;
  q(.212, 0, .05, -.035, 1.03, .93, 1);
  if (tipo === 'ricci') for (let i = 0; i < 15; i++) { const a = i * 2.4, r = .06 + .13 * Math.sqrt(i / 15); q(.085, Math.cos(a) * r, .2 - r * .35, Math.sin(a) * r - .02, 1, 1, 1); }
  if (tipo === 'ciuffo') { q(.1, .04, .2, .12, 1.7, .7, 1); q(.08, -.1, .19, .1, 1.2, .7, 1); q(.09, .12, .15, .02, 1, 1, 1.4); }
  if (tipo === 'lunghi') { P.push(cap(.13, .28, 0, -.13, -.13, c, 1.45, .7)); q(.1, .09, .17, .11, 1.5, .55, .9); q(.08, -.17, 0, .02, .6, 2.1, 1); q(.08, .17, 0, .02, .6, 2.1, 1); }
  if (tipo === 'caschetto') { q(.215, 0, -.03, -.045, 1.08, 1, .93); q(.11, 0, .15, .13, 1.6, .5, .7); }
  if (tipo === 'coda') { q(.1, 0, .16, .12, 1.7, .5, .8); P.push(cap(.07, .26, 0, -.05, -.28, c)); }
  if (tipo === 'chignon') { q(.12, 0, .2, -.15, 1, 1, 1); q(.1, 0, .16, .11, 1.7, .5, .8); }
  if (tipo === 'cresta') for (let i = 0; i < 6; i++) q(.075, 0, .23 - Math.abs(i - 2.5) * .02, .13 - i * .07, .6, 1.5, 1);
  return P;
}
// Tutto quello che si vede di una persona sta in questa scheda.
const ASPETTO = {
  Tac: { pelle: '#eab592', cap: '#3b2218', taglio: 'ricci', maglia: '#f3efe6', giacca: '#d42b32', larga: 1.25, pant: '#2b3a67', scarpe: '#f4f4f4' },
  Luce: { pelle: '#c98a62', cap: '#17131c', taglio: 'caschetto', maglia: '#ffd23f', giacca: '#2a7f86', pant: '#33343f', scarpe: '#ff6b4a', alt: .96 },
  Discount: { pelle: '#f0c3a0', cap: '#a85a26', taglio: 'ciuffo', maglia: '#6fbf5c', giacca: '#3c5230', pant: '#8a6a45', scarpe: '#333', alt: .92, extra: 'cassetta' },
  Bonaventura: { pelle: '#e3a884', cap: '#4a2517', taglio: 'chignon', maglia: '#f4f7ff', giacca: '#20356b', pant: '#1a2444', scarpe: '#111', extra: 'berretto fascia' },
  Corvino: { pelle: '#f0cdb6', cap: '#b9b7c4', taglio: 'chignon', maglia: '#e8e4ee', giacca: '#2b2233', pant: '#2b2233', scarpe: '#111', viso: 'occhiali grigio', extra: 'penna gonna' },
  Volta: { pelle: '#ecbb98', cap: '#7b6248', taglio: 'ciuffo', maglia: '#c98b3c', giacca: '#c98b3c', pant: '#5a5148', scarpe: '#4a3020', viso: 'baffi', alt: 1.03, extra: 'thermos' },
  Vanni: { pelle: '#efc4a4', cap: '#d8b25c', taglio: 'ciuffo', maglia: '#fff', giacca: '#e9ecf2', pant: '#30384d', scarpe: '#fff', alt: 1.09, extra: 'telecamera' },
  Ronda: { pelle: '#e4ae8a', cap: '#33251f', taglio: 'corti', maglia: '#fff', giacca: '#e9ecf2', pant: '#30384d', scarpe: '#fff', extra: 'telecamera' },
  Bruno: { pelle: '#e2a67f', cap: '#29201e', taglio: 'corti', maglia: '#fff', pant: '#7f8fb0', scarpe: '#a23b45', alt: 1.08, stazza: 1.32, extra: 'canotta ciabatte', viso: 'baffi' },
  Reuma: { pelle: '#edb795', cap: '#6b4a34', taglio: 'cresta', maglia: '#fff', pant: '#6d8a6a', scarpe: '#3c69a8', alt: 1.03, stazza: 1.2, extra: 'canotta ciabatte' },
  Sciatica: { pelle: '#c98d66', cap: '#1d1a1a', taglio: 'calvo', maglia: '#fff', pant: '#9a7a5a', scarpe: '#3c69a8', stazza: 1.38, extra: 'canotta ciabatte' },
  Nonno: { pelle: '#e8b28d', cap: '#4b362b', taglio: 'corti', maglia: '#fff', pant: '#7f8fb0', scarpe: '#a23b45', stazza: 1.15, extra: 'canotta ciabatte' },
  Merlo: { pelle: '#eec4aa', cap: '#d9d6d0', taglio: 'calvo', maglia: '#efe6d0', giacca: '#7a5a3a', pant: '#4c4038', scarpe: '#3a2618', viso: 'occhiali grigio' },
  Ines: { pelle: '#dfa27c', cap: '#7c2f22', taglio: 'chignon', maglia: '#ff9dba', giacca: '#e35d8c', pant: '#e35d8c', scarpe: '#fff', stazza: 1.15, extra: 'gonna' },
  Nunzia: { pelle: '#e7b796', cap: '#8f8a86', taglio: 'coda', maglia: '#8fc7e8', giacca: '#5fa6cf', pant: '#3d5a73', scarpe: '#eee', alt: .94 },
  Ginevra: { pelle: '#f2caae', cap: '#e8c56a', taglio: 'lunghi', maglia: '#1a1a1a', giacca: '#f5c51d', pant: '#1a1a1a', scarpe: '#f5c51d' },
  Ludovico: { pelle: '#f1c7a9', cap: '#51321f', taglio: 'ciuffo', maglia: '#fff', giacca: '#26366e', pant: '#26366e', scarpe: '#5b2f1b' },
  Ettore: { pelle: '#c48a60', cap: '#2a1b14', taglio: 'corti', maglia: '#c48a60', pant: '#1c8fc4', scarpe: '#c48a60', stazza: 1.2, alt: 1.05, extra: 'asciugamano' },
  Samira: { pelle: '#b87b52', cap: '#17100f', taglio: 'coda', maglia: '#e35b2c', giacca: '#28404f', pant: '#28404f', scarpe: '#e8c33d' },
  Gino: { pelle: '#e9b594', cap: '#2d211c', taglio: 'corti', maglia: '#fff', giacca: '#fff', pant: '#7d8794', scarpe: '#222', stazza: 1.3, viso: 'baffi', extra: 'cuoco' }
};
function aspettoCaso(i, adulto) {
  const p = ['#eab592', '#c98a62', '#f2cdb2', '#9a6440', '#dca37d'], h = ['#2b1c16', '#6b4226', '#a4652f', '#17131c', '#d1aa5a'], v = ['#e2574c', '#3f7fbf', '#f0b23a', '#6a9c58', '#8a5fa8', '#e98aa0', '#e8e4da', '#2f4858'];
  return { pelle: p[i * 3 % 5], cap: adulto && i % 3 === 0 ? '#c9c6c2' : h[i * 7 % 5], taglio: ['corti', 'lunghi', 'ciuffo', 'coda', 'ricci', 'caschetto'][i % 6], maglia: v[i * 5 % 8], giacca: i % 3 ? v[(i * 5 + 3) % 8] : null, pant: ['#2b3a67', '#40414d', '#8a6a45'][i % 3], scarpe: ['#f4f4f4', '#333', '#d65a4a'][i % 3], alt: adulto ? 1.02 : .9 + (i % 4) * .035, stazza: adulto ? 1.12 : 1, viso: i % 5 === 0 ? 'occhiali' : '' };
}
let numero = 0;
class Persona {
  constructor(nome, zona, x, z, o = {}) {
    const a = this.a = { ...(o.aspetto || ASPETTO[nome] || ASPETTO[o.tipo] || aspettoCaso(numero, o.adulto)) }; numero++;
    Object.assign(this, { nome, x, z, ry: o.ry || 0, vx: 0, vz: 0, r: .34, hp: 100, hpMax: 100, vel: 0, fase: Math.random() * 6, stun: 0, giu: 0, az: null, azT: 0, umore: 'calmo', parla: 0, blink: Math.random() * 4, visibile: true, casa: { x, z }, tw: 0 }, o);
    const g = this.g = new T.Group(), s = a.stazza || 1, gi = a.giacca || a.maglia, L = a.larga || 1, ex = a.extra || '', nude = ex.includes('canotta') || ex.includes('asciugamano');
    const P = (pz, padre, x = 0, y = 0, z = 0) => { const m = oggetto(pz); m.position.set(x, y, z); padre.add(m); return m; };
    this.corpo = new T.Group(); g.add(this.corpo);
    // busto
    const b = [cap(.17 * s, .26, 0, 1.12, 0, a.maglia, 1.12, .8), cap(.155 * s, .06, 0, .9, 0, a.pant, 1.1, .82), cil(.06, .07, .12, 0, 1.42, 0, a.pelle, 8)];
    if (a.giacca) b.push(cap(.185 * s * (1 + (L - 1) * .4), .24, -.075 * L, 1.1, -.015, gi, .85, .93), cap(.185 * s * (1 + (L - 1) * .4), .24, .075 * L, 1.1, -.015, gi, .85, .93), box(.09, .4, .04, 0, 1.13, .155 * s, a.maglia), cil(.115 * L, .14 * L, .09, 0, 1.36, -.025, gi, 10), box(.38 * s * L, .06, .3 * s, 0, .87, -.01, gi));
    if (ex.includes('canotta')) b.push(cap(.172 * s, .02, 0, 1.31, 0, a.pelle, 1.15, .8), box(.05, .16, .29 * s, -.11, 1.35, 0, '#fff'), box(.05, .16, .29 * s, .11, 1.35, 0, '#fff'));
    if (ex.includes('asciugamano')) b.push(box(.12, .5, .05, -.13, 1.2, .16, '#fff'), box(.12, .5, .05, .13, 1.2, .16, '#fff'), box(.12, .05, .3, -.13, 1.43, .02, '#fff'), box(.12, .05, .3, .13, 1.43, .02, '#fff'));
    if (ex.includes('gonna')) b.push(cil(.17 * s, .27 * s, .5, 0, .68, 0, a.pant, 12));
    if (ex.includes('telecamera')) b.push(box(.1, .08, .05, -.1, 1.23, .18, '#1d2230'), cil(.022, .022, .03, -.1, 1.23, .21, '#ff3b3b', 8, PI / 2), box(.1, .3, .012, .08, 1.12, .185, '#d9303f', 0, 0, .5));
    if (ex.includes('fascia')) b.push(box(.4, .05, .33, 0, 1.0, 0, '#f4f7ff'), box(.08, .1, .03, .11, 1.22, .175, '#ffd23f'));
    if (ex.includes('cassetta')) b.push(box(.5, .12, .3, 0, 1.0, .34, '#a87440'), box(.44, .06, .24, 0, 1.08, .34, '#ffd23f'), box(.03, .42, .03, -.2, 1.22, .22, '#5a3a20', 0, -.35), box(.03, .42, .03, .2, 1.22, .22, '#5a3a20', 0, -.35));
    this.busto = P(b, this.corpo);
    // testa
    this.testa = new T.Group(); this.testa.position.y = 1.62; this.corpo.add(this.testa);
    const t = [sfe(.2, 0, 0, 0, a.pelle, .97, 1.08, .97, 14), sfe(.034, 0, -.02, .205, a.pelle, .9, 1, 1, 7), sfe(.045, -.195, -.01, 0, a.pelle, .5, 1, .8, 7), sfe(.045, .195, -.01, 0, a.pelle, .5, 1, .8, 7), ...capelli(a.taglio, a.cap)];
    if (ex.includes('berretto')) t.push(cil(.24, .215, .11, 0, .17, -.01, '#20356b', 14), cil(.215, .215, .05, 0, .11, -.01, '#f4f7ff', 14), box(.24, .025, .14, 0, .1, .22, '#0f1a38', 0, .2));
    if (ex.includes('cuoco')) t.push(cil(.17, .16, .2, 0, .25, -.02, '#fff', 12), sfe(.2, 0, .38, -.02, '#fff', 1, .55, 1));
    P(t, this.testa);
    this.viso = new T.Mesh(GEO_FACCIA, faccia('calmo', a.pelle, a.viso)); this.viso.scale.set(.97, 1.08, .985); this.testa.add(this.viso);
    // braccia e gambe
    const man = nude ? a.pelle : gi;
    const arto = (x, y, su, giuu, l) => { const A = new T.Group(); A.position.set(x, y, 0); this.corpo.add(A); P(su, A); const B = new T.Group(); B.position.y = -l; A.add(B); P(giuu, B); return [A, B]; };
    this.br = [-1, 1].map(q => arto(q * (.235 * s + (L - 1) * .06), 1.31, [cap(.063 * s * L, .18, 0, -.13, 0, man)], [cap(.058 * s * L, .15, 0, -.11, 0, man), sfe(.062, 0, -.25, 0, a.pelle, 1, 1.1, 1, 8), ...(ex.includes('penna') && q > 0 ? [box(.02, .2, .02, 0, -.28, .07, '#e0202e', 0, .5)] : []), ...(ex.includes('thermos') && q > 0 ? [cil(.05, .05, .2, 0, -.3, .06, '#3f7f6a', 10)] : [])], .27));
    this.gm = [-1, 1].map(q => arto(q * .095 * s, .86, [cap(.083 * s, .26, 0, -.2, 0, a.pant)], [cap(.07 * s, .24, 0, -.17, 0, ex.includes('gonna') || nude && ex.includes('asciug') ? a.pelle : a.pant), ...(ex.includes('ciabatte') ? [box(.14, .035, .32, 0, -.42, .06, a.scarpe), sfe(.06, 0, -.38, .07, a.pelle, 1, .6, 1.9, 7), cil(.08, .08, .1, 0, -.375, .1, a.scarpe, 8, 0, PI / 2)] : [box(.13, .05, .3, 0, -.42, .05, '#eceae4'), sfe(.075, 0, -.375, .06, a.scarpe, .9, .75, 1.95, 8)])], .4));
    g.scale.setScalar(a.alt || 1);
    this.zona = zona; zona.gruppo.add(g); zona.gente.push(this); this.aggiorna(0);
  }
  via() { this.zona.gruppo.remove(this.g); const i = this.zona.gente.indexOf(this); if (i >= 0) this.zona.gente.splice(i, 1); this.g.traverse(m => m.geometry && m.geometry !== GEO_FACCIA && m.geometry.dispose()); this.morto = true; }
  vaiZona(z, x, zz, ry) { this.zona.gruppo.remove(this.g); this.zona.gente.splice(this.zona.gente.indexOf(this), 1); this.zona = z; z.gruppo.add(this.g); z.gente.push(this); this.x = x; this.z = zz; if (ry != null) this.ry = ry; this.vel = 0; this.aggiorna(0); }
  guarda(o, t = 1) { this.ry = gira(this.ry, Math.atan2(o.x - this.x, o.z - this.z), t); }
  fai(az, t) { this.az = az; this.azT = this.azD = t; }
  // Si muove verso un punto; torna vero quando e' arrivato.
  verso(px, pz, v, dt, stop = .4) {
    const dx = px - this.x, dz = pz - this.z, d = Math.hypot(dx, dz); if (d < stop) { this.vel = 0; return true; }
    let a = Math.atan2(dx, dz); if (this.lato > 0) { this.lato -= dt; a += this.latoD * 1.3; }
    this.ry = gira(this.ry, a, Math.min(1, dt * 10)); const ox = this.x, oz = this.z; muovi(this, Math.sin(a) * v * dt, Math.cos(a) * v * dt); this.vel = v;
    if (Math.hypot(this.x - ox, this.z - oz) < v * dt * .3) { this.fermo = (this.fermo || 0) + dt; if (this.fermo > .25) { this.lato = .7; this.latoD = Math.random() < .5 ? 1 : -1; this.fermo = 0; } } else this.fermo = 0;
    return false;
  }
  aggiorna(dt) {
    const g = this.g, c = this.corpo, [bs, bd] = this.br, [gs, gd] = this.gm; g.position.set(this.x, this.y || 0, this.z); g.rotation.y = this.ry; if (!dt) return;
    if (this.azT > 0) { this.azT -= dt; if (this.azT <= 0) this.az = null; } if (this.parla > 0) this.parla -= dt; this.stun = Math.max(0, this.stun - dt);
    const v = this.vel, corsa = clamp((v - 3) / 2.5, 0, 1), amp = clamp(v / 3, 0, 1) * (.55 + corsa * .45); this.fase += dt * (v > .1 ? 5 + v * 1.35 : 1.6); const f = this.fase, s = Math.sin(f), k = Math.min(1, dt * 14);
    // bersagli delle articolazioni: braccio, gomito, gamba, ginocchio (sx, dx), inclinazione, altezza
    let A = [s * amp * .9, -s * amp * .9, -.2 - corsa * 1.1, -.2 - corsa * 1.1, -s * amp, s * amp, Math.max(0, Math.cos(f)) * amp * 1.3, Math.max(0, -Math.cos(f)) * amp * 1.3, corsa * .2, Math.abs(Math.cos(f)) * amp * .05, .1], ro = 0;
    if (v < .1) { A[0] = A[1] = Math.sin(f) * .04; A[9] = Math.sin(f) * .006; if (this.parla > 0) { A[1] = -.7 + Math.sin(f * 5) * .25; A[3] = -.9; } }
    if (this.lotta && v < 3 && !this.giu) { A[0] = -.9; A[1] = -.8; A[2] = A[3] = -1.7; A[4] = -.25; A[5] = .2; A[6] = A[7] = .25; A[9] = -.03 + Math.sin(f * 4) * .015; }
    if (this.seduto) { A[4] = A[5] = -1.5; A[6] = A[7] = 1.45; A[9] = -.38; A[0] = A[1] = -.5; A[2] = A[3] = -.6; }
    if (this.skate) { ro = PI / 2; A = [-.4, .5, -.4, -.4, -.35, .35, .55, .5, .1, .05, 1.1]; }
    const p = this.az ? 1 - this.azT / this.azD : 0, on = Math.sin(clamp(p * 1.25, 0, 1) * PI);
    if (this.az === 'pugno1') { A[1] = -1.55 * on - .5; A[3] = -1.6 * (1 - on); ro = -.55 * on; A[8] = .15; } if (this.az === 'pugno2') { A[0] = -1.55 * on - .5; A[2] = -1.6 * (1 - on); ro = .55 * on; A[8] = .15; }
    if (this.az === 'calcio') { A[5] = -1.6 * on; A[7] = .5 * (1 - on); A[8] = -.25 * on; A[0] = .6; A[1] = -.8; } if (this.az === 'spalla') { A[8] = .7 * on; ro = .7; A[1] = -.4; A[3] = -2; }
    if (this.az === 'carica') { A[1] = .9; A[3] = -2; ro = .6; A[8] = -.12; } if (this.az === 'lancio') { A[1] = -2.6 + p * 2.4; A[3] = -.5; }
    if (this.az === 'mira') { A[0] = -1.5; A[2] = 0; A[1] = -1.45; A[3] = -1.6 * (1 - p); ro = -.4; } if (this.az === 'botta') { A[8] = -.5 * on; A[0] = A[1] = -.6; }
    if (this.az === 'balla') { const b = Math.sin(f * 5); A[0] = -2.5 + b * .4; A[1] = -1.2 - b * .5; A[4] = b * .4; A[5] = -b * .4; A[6] = A[7] = .4; ro = b * .4; A[9] = Math.abs(b) * .1; }
    if (this.az === 'raccogli') { A[8] = .9 * on; A[1] = -1.2 * on; }
    let ter = 0; if (this.giu > 0) { ter = 1; A = [-.3, .3, -1, -1, -1.35, -1.2, .5, .9, -.35, -.62, .1]; } if (this.az === 'schiva') { A[8] = .5; A[6] = A[7] = 1.1; A[4] = A[5] = -.7; A[9] = -.28; ro = p * 2 * PI * 0; }
    const w = (o, ax, val) => o.rotation[ax] = mix(o.rotation[ax], val, k);
    w(bs[0], 'x', A[0]); w(bd[0], 'x', A[1]); w(bs[1], 'x', A[2]); w(bd[1], 'x', A[3]); w(gs[0], 'x', A[4]); w(gd[0], 'x', A[5]); w(gs[1], 'x', A[6]); w(gd[1], 'x', A[7]); w(c, 'x', A[8]); w(c, 'y', ro); bs[0].rotation.z = -A[10]; bd[0].rotation.z = A[10]; c.position.y = mix(c.position.y, A[9], k);
    this.testa.rotation.x = this.umore === 'scarpe' ? .55 : ter ? Math.sin(f * 2) * .2 : 0; this.testa.rotation.y = -ro * .8;
    // faccia
    this.blink -= dt; if (this.blink < -.12) this.blink = 1.5 + Math.random() * 4;
    let e = this.umore; if (this.lotta) e = 'rabbia'; if (this.parla > 0 && Math.sin(f * 11) > 0) e = 'parla'; if (this.blink < 0) e = 'chiusi'; if (this.az === 'botta') e = 'sorpresa'; if (this.giu > 0) e = 'giu';
    const m = faccia(e, this.a.pelle, (this.a.viso || '') + (this.fronte || '')); if (this.viso.material !== m) this.viso.material = m;
  }
}
// Il cane che di nome fa Preside.
class Cane {
  constructor(zona, x, z) {
    Object.assign(this, { nome: 'Preside', x, z, ry: 0, r: .25, vel: 0, fase: 0, zona, cane: true, giu: 0, stun: 0, casa: { x, z } }); const g = this.g = new T.Group(), c = '#b98a55', s = '#7d5733';
    g.add(oggetto([{ g: posa(new T.CapsuleGeometry(.135, .38, 3, 9), 0, .4, 0, 0, PI / 2), c }, sfe(.13, 0, .42, .2, '#d9b685', 1, 1.05, 1), sfe(.06, .07, .5, -.1, s), sfe(.05, -.09, .45, .02, s)]));
    this.testa = new T.Group(); this.testa.position.set(0, .58, .33); g.add(this.testa); this.testa.add(oggetto([sfe(.125, 0, 0, 0, c), sfe(.07, 0, -.03, .12, '#d9b685', .9, .8, 1.3), sfe(.03, 0, 0, .21, '#1b1420'), sfe(.022, -.05, .04, .1, '#1b1420'), sfe(.022, .05, .04, .1, '#1b1420'), sfe(.06, -.11, .06, -.01, s, .5, 1.5, .9), sfe(.06, .11, .1, -.01, s, .5, 1.3, .9)]));
    this.zampe = [[-.08, .18], [.08, .18], [-.08, -.2], [.08, -.2]].map(([a, b]) => { const q = new T.Group(); q.position.set(a, .36, b); q.add(oggetto([cap(.038, .24, 0, -.17, 0, c)])); g.add(q); return q; });
    this.coda = new T.Group(); this.coda.position.set(0, .48, -.3); this.coda.add(oggetto([cap(.03, .22, 0, .12, -.05, s)])); g.add(this.coda); zona.gruppo.add(g); zona.gente.push(this);
  }
  aggiorna(dt) { this.g.position.set(this.x, 0, this.z); this.g.rotation.y = this.ry; this.fase += dt * (this.vel > .1 ? 6 + this.vel * 1.6 : 3); const s = Math.sin(this.fase), a = clamp(this.vel / 4, 0, 1) * .8; this.zampe.forEach((z, i) => z.rotation.x = (i % 3 ? s : -s) * a); this.coda.rotation.z = Math.sin(this.fase * 2.4) * .6; this.testa.rotation.x = Math.sin(this.fase * .5) * .08; }
}
for (const k of ['vaiZona', 'verso', 'guarda', 'via', 'fai']) Cane.prototype[k] = Persona.prototype[k];
