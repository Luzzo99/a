// Attrezzi comuni: forme, colori, suoni, comandi.
const T = THREE, PI = Math.PI;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mix = (a, b, t) => a + (b - a) * t;
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const scegli = a => a[Math.random() * a.length | 0];
const gira = (a, b, t) => { let d = (b - a) % (2 * PI); if (d > PI) d -= 2 * PI; if (d < -PI) d += 2 * PI; return a + d * t; };
let seme = 7; const caso = () => (seme = (seme * 16807) % 2147483647) / 2147483647;

// --- Forme: ogni pezzo e' {g, c}. fondi() li unisce in un oggetto solo, cosi' il telefono respira.
const posa = (g, x, y, z, ry = 0, rx = 0, rz = 0) => g.applyMatrix4(new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(rx, ry, rz, 'YXZ')), new T.Vector3(1, 1, 1)));
const box = (w, h, d, x, y, z, c, ry, rx, rz) => ({ g: posa(new T.BoxGeometry(w, h, d), x, y, z, ry, rx, rz), c });
const cil = (a, b, h, x, y, z, c, n = 10, rx, rz, ry) => ({ g: posa(new T.CylinderGeometry(a, b, h, n), x, y, z, ry, rx, rz), c });
const sfe = (r, x, y, z, c, sx = 1, sy = 1, sz = 1, n = 10) => ({ g: posa(new T.SphereGeometry(r, n, Math.max(6, n * .7 | 0)).scale(sx, sy, sz), x, y, z), c });
const cap = (r, l, x, y, z, c, sx = 1, sz = 1) => ({ g: posa(new T.CapsuleGeometry(r, l, 3, 9).scale(sx, 1, sz), x, y, z), c });
function tetto(w, h, d, x, y, z, c, ry) {
  const s = new T.Shape(); s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(0, h); s.closePath();
  return { g: posa(new T.ExtrudeGeometry(s, { depth: d, bevelEnabled: false }).translate(0, 0, -d / 2), x, y, z, ry), c };
}
// Sposta un gruppo di pezzi tutto insieme.
const sposta = (pezzi, x, y, z, ry = 0) => { pezzi.forEach(p => posa(p.g, x, y, z, ry)); return pezzi; };
function fondi(pezzi, ombra = 0) {
  const pos = [], nor = [], col = [], k = new T.Color();
  for (const { g, c } of pezzi) {
    const n = g.index ? g.toNonIndexed() : g, P = n.attributes.position.array, N = n.attributes.normal.array;
    let lo = 1e9, hi = -1e9; for (let i = 1; i < P.length; i += 3) { lo = Math.min(lo, P[i]); hi = Math.max(hi, P[i]); }
    k.set(c);
    for (let i = 0; i < P.length; i += 3) {
      pos.push(P[i], P[i + 1], P[i + 2]); nor.push(N[i], N[i + 1], N[i + 2]);
      const f = ombra && hi - lo > 2 ? 1 - ombra * (1 - (P[i + 1] - lo) / (hi - lo)) : 1; col.push(k.r * f, k.g * f, k.b * f);
    }
  }
  const o = new T.BufferGeometry();
  o.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); o.setAttribute('normal', new T.Float32BufferAttribute(nor, 3)); o.setAttribute('color', new T.Float32BufferAttribute(col, 3));
  return o;
}
const MAT = new T.MeshLambertMaterial({ vertexColors: true });
function oggetto(pezzi, { ombra = 0, mat = MAT, cast = true, riceve = true } = {}) {
  const m = new T.Mesh(fondi(pezzi, ombra), mat); m.castShadow = cast; m.receiveShadow = riceve; return m;
}
// Una scritta dipinta su un pannello.
function cartello(testo, w, h, { fondo = null, colore = '#fff', font = '800 64px "Barlow Semi Condensed",sans-serif' } = {}) {
  const c = document.createElement('canvas'); c.width = 512; c.height = Math.round(512 * h / w);
  const x = c.getContext('2d'); if (fondo) { x.fillStyle = fondo; x.fillRect(0, 0, c.width, c.height); }
  const righe = testo.split('\n'); let px = c.height / righe.length * .72; x.font = font.replace(/\d+px/, px + 'px');
  const larga = Math.max(...righe.map(r => x.measureText(r).width)); if (larga > 470) { px *= 470 / larga; x.font = font.replace(/\d+px/, px + 'px'); }
  x.fillStyle = colore; x.textAlign = 'center'; x.textBaseline = 'middle';
  righe.forEach((r, i) => x.fillText(r, 256, c.height * (i + .5) / righe.length));
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4;
  return new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshLambertMaterial({ map: t, transparent: !fondo, polygonOffset: true, polygonOffsetFactor: -2 }));
}

// --- Suoni: tutti fatti al momento, nessun file.
const Suono = {
  ctx: null, muto: false,
  via() { if (this.ctx) return this.ctx.resume(); const A = window.AudioContext || window.webkitAudioContext; if (!A) return; this.ctx = new A(); this.out = this.ctx.createGain(); this.out.gain.value = .5; this.out.connect(this.ctx.destination);
    const b = this.rumore = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // il mare, sempre
    const s = this.ctx.createBufferSource(); s.buffer = b; s.loop = true; const f = this.ctx.createBiquadFilter(); f.frequency.value = 320; this.mare = this.ctx.createGain(); this.mare.gain.value = .05; const l = this.ctx.createOscillator(), lg = this.ctx.createGain(); l.frequency.value = .13; lg.gain.value = .025; l.connect(lg).connect(this.mare.gain); l.start(); s.connect(f).connect(this.mare).connect(this.out); s.start(); },
  nota(fr, dur = .2, tipo = 'sine', vol = .2, quando = 0, fine) { if (!this.ctx) return; const t = this.ctx.currentTime + quando, o = this.ctx.createOscillator(), g = this.ctx.createGain(); o.type = tipo; o.frequency.setValueAtTime(fr, t); if (fine) o.frequency.exponentialRampToValueAtTime(fine, t + dur); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + dur); o.connect(g).connect(this.out); o.start(t); o.stop(t + dur + .02); },
  soffio(dur, fr, vol = .3, quando = 0, q = 1) { if (!this.ctx) return; const t = this.ctx.currentTime + quando, s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain(); s.buffer = this.rumore; f.type = 'bandpass'; f.frequency.value = fr; f.Q.value = q; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + dur); s.connect(f).connect(g).connect(this.out); s.start(t, Math.random() * .5); s.stop(t + dur); },
  passo() { this.soffio(.05, 500 + Math.random() * 300, .1); },
  pugno() { this.soffio(.09, 260, .9); this.nota(130, .12, 'sine', .4, 0, 55); },
  vuoto() { this.soffio(.12, 900, .15); },
  tonfo() { this.nota(90, .25, 'sine', .5, 0, 38); this.soffio(.2, 180, .5); },
  fionda() { this.nota(300, .12, 'triangle', .2, 0, 900); },
  biglie() { for (let i = 0; i < 9; i++) this.nota(1500 + Math.random() * 1700, .06, 'sine', .08, i * .035 + Math.random() * .02); },
  tac(n = 1) { for (let i = 0; i < n; i++) { this.nota(210, .09, 'triangle', .6, i * .38, 120); this.soffio(.04, 1400, .4, i * .38); } },
  campanella() { for (let i = 0; i < 26; i++) { this.nota(1050, .07, 'square', .05, i * .06); this.nota(1390, .07, 'square', .04, i * .06 + .03); } },
  fischio() { this.nota(2300, .3, 'square', .05, 0, 2500); this.nota(2350, .25, 'square', .05, .34, 2500); },
  sirena() { this.nota(660, .4, 'triangle', .12); this.nota(880, .4, 'triangle', .12, .42); },
  penna() { this.soffio(.02, 3000, .6, 0, 4); this.soffio(.02, 2400, .5, .09, 4); },
  si() { this.nota(660, .1, 'triangle', .2); this.nota(990, .18, 'triangle', .2, .09); },
  no() { this.nota(220, .25, 'sawtooth', .1, 0, 150); },
  premio() { [523, 659, 784, 1047].forEach((f, i) => this.nota(f, .35, 'triangle', .2, i * .11)); },
  bau() { this.nota(420, .09, 'sawtooth', .13, 0, 220); this.nota(460, .1, 'sawtooth', .13, .16, 210); },
  // Musica: un giro di corde pizzicate che cambia passo con il momento.
  modo: 'giro', pross: 0, batt: 0,
  musica() {
    if (!this.ctx) return; const t = this.ctx.currentTime; if (this.pross < t) this.pross = t + .05; if (this.pross > t + .15) return;
    const M = { giro: [.27, [57, 60, 64, 60, 62, 65, 69, 65, 55, 59, 62, 59, 57, 60, 64, 71]], fuga: [.16, [57, 57, 64, 57, 68, 57, 64, 60, 53, 53, 60, 53, 65, 53, 64, 62]], botte: [.19, [45, 57, 45, 60, 48, 57, 51, 50, 45, 57, 45, 63, 62, 60, 57, 55]], notte: [.5, [57, 0, 64, 0, 72, 0, 71, 0, 53, 0, 60, 0, 69, 0, 67, 0]], zitto: [.4, [0]] }[this.modo];
    const n = M[1][this.batt % M[1].length], q = this.pross - t, f = m => 440 * 2 ** ((m - 69) / 12);
    if (n) { this.nota(f(n), .35, 'triangle', .075, q); this.nota(f(n + 12), .12, 'square', .008, q); }
    if (n && this.batt % 4 === 0) this.nota(f(n - 12), .5, 'sine', .13, q);
    if (this.modo === 'fuga' || this.modo === 'botte') { if (this.batt % 2) this.soffio(.04, 6000, .07, q); if (this.batt % 8 === 4) this.soffio(.1, 1200, .16, q); }
    this.batt++; this.pross += M[0];
  }
};

// --- Comandi: dito sul telefono, tastiera e mouse sul computer.
const Com = { x: 0, y: 0, corri: false, camX: 0, camY: 0, giu: {}, premuto: {},
  usa(k) { const v = this.premuto[k]; this.premuto[k] = false; return v; } };
const TASTI = { KeyJ: 'colpo', KeyK: 'schiva', KeyL: 'arma', KeyQ: 'cambia', KeyE: 'azione', Enter: 'azione', KeyF: 'skate', Space: 'azione' };
function comandi(tela) {
  const T0 = {}; let leva = null, vista = null; const base = document.getElementById('leva'), pomo = base.firstElementChild;
  addEventListener('keydown', e => { if (e.target.closest?.('button') && (e.code === 'Enter' || e.code === 'Space')) return; if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault(); if (!T0[e.code] && TASTI[e.code]) Com.premuto[TASTI[e.code]] = true; T0[e.code] = 1; tasti(); });
  addEventListener('keyup', e => { T0[e.code] = 0; tasti(); });
  addEventListener('blur', () => { for (const k in T0) T0[k] = 0; tasti(); });
  const tasti = () => { if (leva) return; Com.x = (T0.KeyD || T0.ArrowRight || 0) - (T0.KeyA || T0.ArrowLeft || 0); Com.y = (T0.KeyW || T0.ArrowUp || 0) - (T0.KeyS || T0.ArrowDown || 0); const l = Math.hypot(Com.x, Com.y); if (l > 1) { Com.x /= l; Com.y /= l; } Com.corri = !T0.ShiftLeft; };
  tela.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse' && e.clientX < innerWidth * .45 && !leva) { leva = { id: e.pointerId, x: e.clientX, y: e.clientY }; base.style.cssText = `left:${e.clientX}px;top:${e.clientY}px;opacity:1`; } else if (!vista) vista = { id: e.pointerId, x: e.clientX, y: e.clientY }; try { tela.setPointerCapture(e.pointerId); } catch { } });
  tela.addEventListener('pointermove', e => {
    if (leva?.id === e.pointerId) { let dx = e.clientX - leva.x, dy = e.clientY - leva.y; const l = Math.hypot(dx, dy), m = 46; if (l > m) { dx *= m / l; dy *= m / l; } Com.x = dx / m; Com.y = -dy / m; Com.corri = l > m * .72; pomo.style.transform = `translate(${dx}px,${dy}px)`; }
    if (vista?.id === e.pointerId) { Com.camX += e.clientX - vista.x; Com.camY += e.clientY - vista.y; vista.x = e.clientX; vista.y = e.clientY; }
  });
  const via = e => { if (leva?.id === e.pointerId) { leva = null; Com.x = Com.y = 0; base.style.cssText = ''; pomo.style.transform = ''; tasti(); } if (vista?.id === e.pointerId) vista = null; };
  tela.addEventListener('pointerup', via); tela.addEventListener('pointercancel', via);
  document.querySelectorAll('[data-tasto]').forEach(b => { b.addEventListener('pointerdown', e => { e.preventDefault(); Com.premuto[b.dataset.tasto] = true; b.classList.add('giu'); }); for (const x of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(x, () => b.classList.remove('giu')); });
  document.addEventListener('touchmove', e => { if (!e.target.closest('.scorre')) e.preventDefault(); }, { passive: false });
  document.addEventListener('gesturestart', e => e.preventDefault());
}
