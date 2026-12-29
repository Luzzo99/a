// Illustrazioni dei capitoli: forme piatte, blu penna, un solo rosso.
const W = 800, H = 420;
const svg = (label, body, h = H) => `<svg viewBox="0 0 ${W} ${h}" role="img" aria-label="${label}">${body}</svg>`;
const sky = (h = H, fill = 'var(--paper)') => `<rect width="${W}" height="${h}" fill="${fill}"/><rect width="${W}" height="${h}" fill="url(#quad)"/>`;
const notte = (h = H) => `<rect width="${W}" height="${h}" fill="var(--night)"/><rect width="${W}" height="${h}" fill="url(#quad)" opacity=".18"/>`;
const mix = (a, b, t) => a + (b - a) * t;
const poly = (pts, fill, extra = '') => `<path d="M${pts.map(p => p.map(n => +n.toFixed(1)).join(' ')).join('L')}Z" fill="${fill}"${extra}/>`;
const arco = (x, y, w, h, fill) => `<path d="M${x.toFixed(1)} ${(y + h).toFixed(1)}v${(-(h - w / 2)).toFixed(1)}a${(w / 2).toFixed(1)} ${(w / 2).toFixed(1)} 0 0 1 ${w.toFixed(1)} 0v${(h - w / 2).toFixed(1)}Z" fill="${fill}"/>`;
const waves = (y, amp, len, fill, base = H, shift = 0) => { let d = `M${-len + shift} ${base}V${y}`; for (let x = -len + shift; x < W + len; x += len) d += `q${len / 4} ${-amp} ${len / 2} 0t${len / 2} 0`; return `<path d="${d}V${base}Z" fill="${fill}"/>`; };
const signal = (x, y, n = 3, s = 16, both = true) => Array.from({ length: n }, (_, i) => { const r = (i + 1) * s; const a = `M${x + r * .7} ${y - r * .7}A${r} ${r} 0 0 1 ${x + r * .7} ${y + r * .7}`; const b = `M${x - r * .7} ${y - r * .7}A${r} ${r} 0 0 0 ${x - r * .7} ${y + r * .7}`; return `<path d="${a}${both ? b : ''}" stroke="var(--red)" stroke-width="5" stroke-linecap="round" fill="none"/>`; }).join('');

// un lato della scuola: da (x1, alto1, basso1) a (x2, alto2, basso2), con le finestre ad arco
const lato = (x1, a1, b1, x2, a2, b2, fill, cols, luce, spente = () => false) => {
  let o = poly([[x1, a1], [x2, a2], [x2, b2], [x1, b1]], fill);
  for (let r = 0; r < 3; r++) for (let c = 0; c < cols; c++) {
    const t = (c + .5) / cols, x = mix(x1, x2, t), a = mix(a1, a2, t), h = mix(b1, b2, t) - a, w = (x2 - x1) / cols * .34;
    o += arco(x - w / 2, a + h * (.13 + r * .29), w, h * .17, spente(c, r) ? 'var(--stoneHi)' : luce);
  }
  return o;
};
// il Lazzaretto visto dal mare: cinque lati (se ne vedono tre), la torre, l'Ala Nord chiusa con le assi
const lazzaretto = (x, y, k = 1, luce = 'var(--far)') => `<g transform="translate(${x} ${y}) scale(${k})">
 ${poly([[232, 44], [232, -26], [272, -26], [272, 50]], 'var(--wing)')}${poly([[226, -26], [252, -58], [278, -26]], 'var(--ink)')}${arco(246, -14, 12, 20, 'var(--glow)')}
 ${poly([[-10, 70], [26, 42], [152, 20], [322, 38], [336, 66], [170, 50]], 'var(--roof)')}
 ${lato(0, 68, 182, 170, 49, 192, 'var(--ink)', 6, luce)}${lato(170, 49, 192, 330, 64, 186, 'var(--wing)', 6, luce, (c, r) => (c * 5 + r * 3) % 7 === 0)}
 ${poly([[330, 64], [344, 58], [352, 70], [366, 50], [380, 66], [394, 54], [412, 74], [420, 72], [420, 180], [330, 186]], 'var(--ink)')}
 ${[[342, 92], [366, 94], [392, 96], [342, 130], [366, 131], [392, 132]].map(([a, b]) => `<path d="M${a} ${b}h15v24h-15z" fill="var(--stoneHi)"/><path d="M${a - 5} ${b + 3}l25 17M${a - 5} ${b + 20}l25 -16" stroke="var(--rim)" stroke-width="3.5"/>`).join('')}
 <path d="M386 58V14M378 32h16M381 22h10" stroke="var(--ink)" stroke-width="3.5"/><circle cx="386" cy="10" r="5" fill="var(--red)"/>
 ${poly([[-14, 178], [170, 188], [434, 176], [434, 194], [170, 208], [-14, 196]], 'var(--stoneHi)')}</g>`;
// persone fatte con pochi tratti spessi
const tratto = (d, c = 'var(--ink)', w = 9) => `<path d="${d}" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`;
const testa = (x, y, r = 7, c = 'var(--ink)') => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`;
const cane = (x, y, k = 1, c = 'var(--ink)') => `<g transform="translate(${x} ${y}) scale(${k})"><path d="M-30 -10C-30 -20 -22 -23 -12 -23H12L22 -36L27 -30L40 -27L38 -19L27 -16L24 -8L22 0H15L13 -9H-14L-17 0H-24Z" fill="${c}"/><path d="M-28 -16L-40 -30" stroke="${c}" stroke-width="5" stroke-linecap="round"/></g>`;

const A = {};

A.ricreazione = svg('Una vespa parcheggiata su un tetto con un\'antenna radio montata sul portapacchi', `${sky()}
 <circle cx="628" cy="112" r="74" fill="var(--far)"/>
 <path d="M0 300C200 288 500 288 800 300V420H0Z" fill="var(--mid)"/>
 <g fill="var(--roof)"><path d="M0 420V262L46 232L92 262V420ZM110 420V286L150 260L190 286V420ZM560 420V270L606 238L652 270V420ZM690 420V250L744 214L800 250V420Z"/></g>
 <g fill="var(--paper)" opacity=".85"><path d="M28 282h14v18H28zM56 282h14v18H56zM140 306h14v18h-14zM588 292h14v18h-14zM614 292h14v18h-14zM722 276h14v18h-14zM752 276h14v18h-14z"/></g>
 <path d="M0 420V390L180 330H620L800 386V420Z" fill="var(--bic)"/><path d="M180 330H620L634 344H164Z" fill="var(--rim)"/>
 <path d="M210 420L250 344M330 420L350 344M460 420L450 344M580 420L548 344" stroke="var(--ink)" stroke-width="3" opacity=".35"/>
 <g transform="translate(262 132)">
  <path d="M34 104V-52M14 -8H54M20 -30H48" stroke="var(--ink)" stroke-width="6" fill="none"/><circle cx="34" cy="-56" r="8" fill="var(--red)"/>${signal(34, -56, 3, 20)}
  <circle cx="62" cy="170" r="30" fill="var(--ink)"/><circle cx="62" cy="170" r="12" fill="var(--far)"/><circle cx="236" cy="170" r="30" fill="var(--ink)"/><circle cx="236" cy="170" r="12" fill="var(--far)"/>
  <path d="M10 118C14 96 34 86 66 86H128C140 86 146 96 146 108L150 150H176C196 150 206 132 210 108L216 60L232 58L230 112C250 116 268 136 270 158C250 142 226 142 208 158C200 170 188 176 172 176H100C98 154 82 138 60 138C40 138 26 150 20 166C8 152 6 134 10 118Z" fill="var(--red)"/>
  <path d="M12 118C16 98 36 88 66 88H88C60 92 40 104 32 126C26 138 22 150 20 164C8 150 8 132 12 118Z" fill="#fff" opacity=".28"/>
  <path d="M22 86C22 74 34 70 50 70H124C138 70 146 78 144 88Z" fill="var(--ink)"/><path d="M206 60H238L232 34C228 24 214 24 210 34Z" fill="var(--red)"/><circle cx="238" cy="44" r="11" fill="var(--paper)" stroke="var(--ink)" stroke-width="4"/><path d="M212 34L190 22M212 34L200 18" stroke="var(--ink)" stroke-width="6" stroke-linecap="round"/><path d="M12 92H58V104H12Z" fill="var(--ink)"/></g>`);
A.interrogazione = (() => {
  // maschera da corvo: testa con cappello, occhio tondo e becco
  const mask = (x, y, k, f, eye, flip) => `<g transform="translate(${x} ${y}) scale(${flip ? -k : k} ${k})"><path d="M-46 150C-50 90 -40 50 -30 30H40C52 60 56 100 56 150Z" fill="${f}"/><path d="M-34 -4C-34 -34 -14 -52 10 -52C36 -52 50 -32 50 -4C50 20 36 40 10 40C-6 40 -18 34 -26 26C-60 34 -96 52 -124 80C-118 40 -80 4 -34 -4Z" fill="${f}"/><path d="M-34 0C-74 10 -104 38 -120 72" stroke="var(--paper)" stroke-width="3" opacity=".35" fill="none"/><path d="M-62 -48C-20 -62 40 -62 82 -48L78 -38C40 -50 -18 -50 -58 -38ZM-26 -54L-16 -104H36L46 -54Z" fill="${f}"/><path d="M-24 -62H44V-54H-26Z" fill="var(--paper)" opacity=".25"/><circle cx="-4" cy="-10" r="13" fill="${eye}"/><circle cx="-4" cy="-10" r="13" fill="none" stroke="var(--paper)" stroke-width="3" opacity=".6"/></g>`;
  let b = `<rect width="800" height="420" fill="var(--bic)"/><rect width="800" height="420" fill="url(#quad)" opacity=".16"/>`;
  const bunt = []; for (let i = 0; i < 12; i++) bunt.push(`<path d="M${i * 70} ${28 + Math.sin(i / 11 * Math.PI) * 26}h34l-17 30z" fill="${i % 3 === 1 ? 'var(--red)' : 'var(--paper)'}" opacity=".9"/>`);
  b += bunt.join('');
  for (let i = 0; i < 7; i++) b += mask(70 + i * 118, 208, .72, 'var(--roof)', 'var(--far)', i % 3 === 0);
  for (let i = 0; i < 6; i++) b += mask(30 + i * 156, 268, .92, 'var(--wing)', 'var(--far)', i % 2 === 1);
  for (let i = 0; i < 4; i++) b += mask(120 + i * 212, 338, 1.2, 'var(--ink)', i === 2 ? 'var(--red)' : 'var(--far)', false);
  return svg('Una folla di maschere da corvo a Carnevale: una sola ha gli occhi rossi', b);
})();

A.appello = svg('Un ragazzo con la giacca rossa corre sul ponte verso la scuola. Dietro ha un cane attaccato alla giacca e la macchina della polizia, davanti una ragazza in skateboard', `${sky()}
 <circle cx="560" cy="128" r="112" fill="var(--far)" opacity=".7"/>
 <path d="M0 222C50 196 110 200 170 218L230 238H0Z" fill="var(--far)"/>
 <path d="M0 238H800V420H0Z" fill="var(--mid)"/><path d="M40 262H150M250 280H340M90 300H170M420 270H500" stroke="var(--paper)" stroke-width="4" opacity=".55" stroke-linecap="round"/>
 <g transform="translate(214 182) scale(.62)"><path d="M0 30H150L132 60H14Z" fill="var(--ink)"/><path d="M18 10H116V30H18ZM40 -8H98V10H40Z" fill="#fff"/><path d="M28 16h11v8H28zM48 16h11v8H48zM68 16h11v8H68zM88 16h11v8H88z" fill="var(--bic)"/><path d="M58 -34H76V-8H58Z" fill="var(--red)"/></g>
 ${lazzaretto(362, 62)}
 <path d="M0 338H800V420H748A44 44 0 0 0 660 420H588A44 44 0 0 0 500 420H428A44 44 0 0 0 340 420H268A44 44 0 0 0 180 420H108A44 44 0 0 0 20 420H0Z" fill="var(--bic)"/><path d="M0 326H800V342H0Z" fill="var(--stoneHi)"/>
 <g transform="translate(28 326)"><path d="M2 -14V-42L22 -48L42 -80H112L134 -48L156 -42V-14Z" fill="var(--ink)"/><path d="M32 -50L48 -73H74V-50ZM82 -50V-73H108L124 -50Z" fill="var(--far)"/><path d="M2 -34H156V-26H2Z" fill="#fff"/><path d="M68 -92H92V-80H68Z" fill="var(--red)"/><path d="M80 -112V-100M52 -106L60 -97M108 -106L100 -97" stroke="var(--red)" stroke-width="5" stroke-linecap="round"/>${testa(34, -13, 14)}${testa(124, -13, 14)}${testa(34, -13, 5, 'var(--far)')}${testa(124, -13, 5, 'var(--far)')}</g>
 <g transform="translate(284 325) rotate(-22)">${cane(0, 0, 1.14)}</g>
 <g transform="translate(362 326)">${tratto('M-6 -42L-28 -26L-52 -34', 'var(--ink)', 12)}${tratto('M-4 -42L20 -30L14 -4H24', 'var(--ink)', 12)}<path d="M20 -86L30 -46L-8 -34L-52 -48L-44 -58L-22 -56L-8 -88Z" fill="var(--red)"/>${tratto('M10 -78L36 -60L52 -76', 'var(--red)', 12)}${testa(21, -101, 13, '#fff')}<path d="M7 -101C4 -120 34 -124 36 -106C26 -110 20 -106 16 -98Z" fill="var(--ink)"/></g>
 <g transform="translate(560 326)"><path d="M-42 -14C-36 -10 -30 -10 -24 -10H30C36 -10 42 -10 48 -16" stroke="var(--red)" stroke-width="7" stroke-linecap="round" fill="none"/>${testa(-20, -5, 5)}${testa(26, -5, 5)}${tratto('M-18 -14L-14 -36L4 -52', 'var(--ink)', 11)}${tratto('M22 -14L26 -38L4 -52', 'var(--ink)', 11)}${tratto('M4 -54L14 -82', 'var(--paper)', 26)}${tratto('M4 -54L14 -82', 'var(--bic)', 21)}${tratto('M14 -80L40 -72L56 -84', 'var(--bic)', 9)}${tratto('M12 -80L-10 -70L-24 -78', 'var(--bic)', 9)}${testa(23, -101, 12.5, '#fff')}<path d="M34 -108C30 -120 14 -120 8 -110C-6 -114 -20 -106 -36 -112C-26 -96 -8 -92 8 -94C14 -96 14 -104 22 -107Z" fill="var(--ink)"/></g>`);

A.assenti = (() => {
  const flakes = []; let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 95; i++) flakes.push(`<circle cx="${(r() * 800).toFixed(0)}" cy="${(r() * 400).toFixed(0)}" r="${(1.6 + r() * 3.4).toFixed(1)}"/>`);
  let f = '';
  for (let j = 0; j < 3; j++) for (let i = 0; i < 12; i++) { const x = 92 + i * 46, y = 142 + j * 62; if (j < 2 || i < 2 || i > 5) f += arco(x, y, 20, 36, 'var(--wing)'); }
  const orme = []; for (let i = 0; i < 9; i++) orme.push(`<ellipse cx="${300 + i * 38}" cy="${352 + i * 4 + (i % 2) * 9}" rx="6.5" ry="3.4"/>`);
  return svg('La scuola sotto la neve, di notte. È accesa una finestra sola, quella della cucina. Una fila di impronte porta a una minicar parcheggiata in un angolo', `${notte()}
 <circle cx="706" cy="62" r="32" fill="var(--rim)"/>
 <path d="M494 70V30H546V70Z" fill="var(--wing)"/><path d="M484 34L520 0L556 34Z" fill="var(--snow)"/>
 <path d="M58 336V116H668V336Z" fill="var(--ink)"/><path d="M36 122L92 62H634L690 122Z" fill="var(--roof)"/><path d="M36 122L92 62H634L690 122C660 130 640 112 604 122C570 132 540 114 500 124C450 134 420 112 372 122C330 132 290 114 246 124C200 134 170 114 130 124C96 132 70 120 36 122Z" fill="var(--snow)"/>
 ${f}
 <path d="M176 352L196 262H352L400 372H150Z" fill="var(--glow)" opacity=".2"/>
 <path d="M206 330V290a34 34 0 0 1 34 -34H308a34 34 0 0 1 34 34V330Z" fill="var(--glow)"/><path d="M274 256V330M206 294H342" stroke="var(--ink)" stroke-width="5"/>
 <g fill="var(--ink)"><circle cx="226" cy="312" r="7"/><path d="M216 330c0-16 20-16 20 0z"/><circle cx="250" cy="309" r="7"/><path d="M239 330c0-18 22-18 22 0z"/><circle cx="296" cy="311" r="7"/><path d="M286 330c0-16 20-16 20 0z"/><circle cx="322" cy="308" r="7"/><path d="M311 330c0-20 22-20 22 0z"/></g>
 <path d="M0 334C140 322 300 338 420 332C560 326 700 340 800 328V420H0Z" fill="var(--snow)"/><path d="M0 392C200 376 420 404 800 380V420H0Z" fill="var(--far)" opacity=".5"/>
 <g fill="var(--mid)">${orme.join('')}</g>
  <g fill="var(--snow)">${flakes.join('')}</g>
 <g transform="translate(652 398)"><path d="M0 -12V-34L10 -40L22 -66H72L86 -40L96 -34V-12Z" fill="var(--ink)"/><path d="M18 -42L28 -60H46V-42ZM52 -42V-60H68L77 -42Z" fill="var(--glow)" opacity=".85"/><path d="M16 -64C30 -76 62 -76 78 -64Z" fill="var(--snow)"/>${testa(22, -10, 11)}${testa(76, -10, 11)}${testa(22, -10, 4, 'var(--far)')}${testa(76, -10, 4, 'var(--far)')}</g>`);
})();

A.sospensione = (() => {
  // la catena: [x, y dell'acqua sul corpo, altezza, colore, testa]
  const gente = [[214, 196, 1.25, 'var(--roof)'], [292, 214, 1, 'var(--far)'], [362, 228, .92, 'var(--stoneHi)'], [434, 236, 1.02, '#fff'], [508, 246, 1.1, 'var(--rim)'], [586, 262, 1, 'var(--far)']];
  let b = `${notte()}<path d="M0 0H800V64C720 94 660 68 590 86C520 104 470 70 396 86C320 102 260 72 190 88C120 104 60 78 0 94Z" fill="var(--wing)"/>`;
  for (let i = 0; i < 34; i++) { const x = (i * 53) % 820, y = 96 + (i * 71) % 190; b += `<path d="M${x} ${y}l-12 30" stroke="var(--rim)" stroke-width="3" opacity=".45" stroke-linecap="round"/>`; }
  b += waves(252, 40, 260, 'var(--bic)', H, 0);
  b += `<path d="M0 420V236L58 218L112 232L164 222L206 262L226 330L250 420Z" fill="var(--ink)"/><path d="M58 218L112 232L96 300L40 290ZM164 222L206 262L170 300Z" fill="var(--wing)"/>`;
  b += `<g transform="translate(40 226)"><path d="M-34 0C-28 -18 -4 -22 16 -16L46 -8L54 6L22 10L-16 12Z" fill="var(--red)"/><path d="M-10 -15L8 8M24 -14L32 8" stroke="#8f0f20" stroke-width="3.5"/></g>${cane(136, 230, 1.05, 'var(--snow)')}`;
  // le braccia, una linea sola da un capo all'altro
  b += tratto('M190 236L214 200L254 214L292 206L328 226L362 220L398 236L434 226L472 242L508 232L548 252L586 250L640 236L664 218', 'var(--snow)', 10);
  const capelli = ['M-15 -22C-16 -40 16 -40 15 -22L10 -28H-10Z', 'M-17 -14V-22C-17 -42 17 -42 17 -22V-14L10 -24H-10Z', 'M-19 -4C-24 -46 24 -46 19 -4L12 -10V-24H-12V-10Z', 'M-14 -20C-16 -38 12 -42 15 -24L2 -30Z', 'M-15 -22C-14 -39 14 -39 15 -22Z', 'M-14 -14A9 9 0 0 1 -16 -28A10 10 0 0 1 -4 -38A10 10 0 0 1 12 -34A10 10 0 0 1 15 -14L9 -26H-8Z'];
  gente.forEach(([x, y, k, c], i) => { b += `<g transform="translate(${x} ${y}) scale(${k})"><path d="M-19 60V8C-19 -8 19 -8 19 8V60Z" fill="${c}"/>${testa(0, -20, 14, '#fff')}<path d="${capelli[i]}" fill="var(--ink)"/></g>`; });
  b += `<g transform="translate(716 250)"><circle cx="8" cy="-2" r="15" fill="#fff"/><path d="M-7 -4C-8 -22 22 -22 23 -4L10 -12Z" fill="var(--ink)"/>${tratto('M-6 24L-22 -6L-40 -26', 'var(--red)', 11)}</g>`;
  b += waves(290, 34, 300, 'var(--mid)', H, 110) + `<path d="M198 420V340L226 330L250 420Z" fill="var(--ink)"/>` + waves(338, 26, 240, 'var(--stoneHi)', H, 20) + waves(384, 20, 300, 'var(--wing)', H, 80);
  return svg('Una catena di ragazzi che si tengono per mano, dagli scogli fino al mare in tempesta. L\'ultima allunga il braccio verso qualcuno in acqua. Sullo scoglio ci sono una giacca rossa e un cane', b);
})();

A.maturita = (() => {
  let f = '';
  for (let i = 0; i < 13; i++) { const x = 196 + i * 48; f += arco(x, 100, 20, 34, i % 4 === 2 ? 'var(--wing)' : 'var(--glow)') + arco(x, 262, 20, 34, i % 5 === 1 ? 'var(--wing)' : 'var(--glow)'); }
  const teste = Array.from({ length: 16 }, (_, i) => { const x = 236 + i * 38, y = 372 + (i * 37 % 17); return `<circle cx="${x}" cy="${y}" r="13"/><path d="M${x - 22} 420c0-34 44-34 44 0z"/>`; }).join('');
  return svg('Un microfono acceso in mezzo al cortile. Sul muro della scuola, a lettere enormi, c\'è scritto Mi chiamo. Le finestre sono accese', `${notte()}
 <path d="M150 420V84H800V420Z" fill="var(--bic)"/><path d="M134 90L176 46H800V90Z" fill="var(--roof)"/><path d="M520 46V6H566V46Z" fill="var(--wing)"/>
 ${f}
 <path d="M0 420L196 152H790V246H330Z" fill="#fff" opacity=".1"/>
 <text x="488" y="226" text-anchor="middle" font-family="'Dela Gothic One',Impact,sans-serif" font-size="82" fill="#fff" textLength="560" lengthAdjust="spacingAndGlyphs">MI CHIAMO</text>
 <g fill="var(--ink)">${teste}</g>
 <g transform="translate(70 66)"><path d="M58 210V360" stroke="var(--ink)" stroke-width="16"/><path d="M8 126C8 176 30 204 58 204C86 204 108 176 108 126" stroke="var(--ink)" stroke-width="12" fill="none"/><rect x="20" y="20" width="76" height="160" rx="38" fill="var(--snow)"/><path d="M20 58H96M20 78H96M20 98H96M20 118H96" stroke="var(--mid)" stroke-width="6"/><path d="M58 20A38 38 0 0 1 96 58V142A38 38 0 0 1 58 180Z" fill="var(--ink)" opacity=".16"/><circle cx="58" cy="150" r="9" fill="var(--red)"/></g>`);
})();

// la scritta sul portone: intera. In copertina è coperta a metà dall'intonaco
const SCRITTA = y => `<text x="42" y="${y}" font-family="Georgia,'Times New Roman',serif" font-weight="700" font-size="47" fill="#fff" textLength="716" lengthAdjust="spacing">CHI TACE ACCONSENTE</text>`;
A.scritta = svg('L\'intonaco è caduto: sul portone adesso si legge Chi tace acconsente', `<rect width="800" height="300" fill="var(--night)"/><rect width="800" height="300" fill="url(#quad)" opacity=".18"/>
 <path d="M0 78H800V190H0Z" fill="var(--stone)"/><path d="M0 60H800V84H0Z" fill="var(--stoneHi)"/><path d="M0 186H800V196H0Z" fill="var(--ink)"/>${SCRITTA(148)}
 <path d="M392 84L386 96L398 104L392 84ZM800 84V104L786 96L776 84ZM404 186L398 172L416 180L420 186Z" fill="var(--stoneHi)"/>
 <g fill="var(--snow)"><path d="M392 236l34 -14l26 12l-10 20l-40 2zM478 214l22 -8l12 12l-14 12zM548 244l40 -12l30 10l-6 22l-52 4zM650 222l28 -4l14 16l-26 10zM708 250l36 -10l18 18l-30 12zM452 272l26 -8l20 12l-24 10zM618 278l22 -6l14 12l-20 8z"/></g>
 <path d="M330 300C322 272 352 258 374 266C384 238 424 236 440 256C458 226 506 224 522 250C546 218 602 220 616 248C640 224 688 228 698 254C722 236 762 244 766 268C788 264 800 280 800 300Z" fill="var(--snow)" opacity=".26"/>`, 300);

A.epilogo = svg('Il telefono della scuola con la cornetta alzata. Dalla finestra si vede la nave che arriva', `${sky()}
 <path d="M70 0H730V268H70Z" fill="var(--far)"/><circle cx="400" cy="190" r="74" fill="var(--red)"/><path d="M70 190H730V268H70Z" fill="var(--mid)"/><path d="M330 208H470M352 226H448M376 244H424" stroke="var(--red)" stroke-width="6" stroke-linecap="round"/>
 <g transform="translate(540 142)"><path d="M0 34H128L112 60H14Z" fill="var(--ink)"/><path d="M16 16H100V34H16ZM36 0H86V16H36Z" fill="#fff"/><path d="M52 -24H68V0H52Z" fill="var(--red)"/></g>
 <path d="M56 0H76V280H56ZM724 0H744V280H724Z" fill="var(--bic)"/><path d="M40 266H760V286H40Z" fill="var(--bic)"/>
 <path d="M0 352H800V420H0Z" fill="var(--ink)"/><path d="M0 344H800V360H0Z" fill="var(--stoneHi)"/>
 <g transform="translate(284 344)"><path d="M10 0C10 -40 30 -66 60 -74H172C202 -66 222 -40 222 0Z" fill="var(--red)"/><circle cx="116" cy="-32" r="25" fill="var(--paper)"/><circle cx="116" cy="-32" r="8" fill="var(--red)"/><g fill="var(--red)"><circle cx="116" cy="-49" r="3.6"/><circle cx="131" cy="-40" r="3.6"/><circle cx="131" cy="-24" r="3.6"/><circle cx="116" cy="-15" r="3.6"/><circle cx="101" cy="-24" r="3.6"/><circle cx="101" cy="-40" r="3.6"/></g><path d="M66 -74V-88H84V-74ZM148 -74V-88H166V-74Z" fill="var(--red)"/></g>
 <path d="M300 336C250 330 236 316 246 304C256 292 240 286 232 278C224 270 236 260 226 250" stroke="var(--ink)" stroke-width="6" fill="none"/>
 <g transform="translate(196 214) rotate(-58)"><path d="M-78 10C-78 -20 -58 -34 -34 -32L34 -32C58 -34 78 -20 78 10L44 14C42 -4 34 -8 22 -8H-22C-34 -8 -42 -4 -44 14Z" fill="var(--red)"/></g>
 ${signal(262, 130, 3, 18, false)}`);

A.copertina = `<svg viewBox="0 84 800 716" role="img" aria-label="Un corvo sul portone della scuola tiene nel becco un telefono con un sei rosso. Sotto c'è scritto Chi tace, poi comincia l'intonaco">
<defs>
<linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--far)"/><stop offset="1" stop-color="var(--mid)"/></linearGradient>
<path id="bodyp" d="M296 214C330 178 394 176 432 214C468 250 494 282 542 326C612 390 668 468 706 546C730 592 756 634 784 672L754 680C742 676 730 672 720 668L728 692C704 688 688 678 674 666C640 680 596 684 556 676C484 670 414 644 368 586C332 540 324 484 320 436C316 408 302 388 292 366C278 338 272 312 274 282C276 252 284 230 296 214Z"/>
<clipPath id="body"><use href="#bodyp"/></clipPath>
</defs>

<path d="M0 498H800V740H0Z" fill="url(#sea)"/>
<path d="M0 520H800M0 548H800" stroke="var(--paper)" stroke-width="2" opacity=".35" stroke-dasharray="60 90"/>
<path d="M622 502C640 486 668 478 700 478C738 478 770 490 800 498V502Z" fill="var(--bic)"/>
<path d="M702 480L709 372H733L740 480Z" fill="var(--bic)"/><path d="M706.5 412H735.5L737 436H705Z" fill="var(--paper)" opacity=".85"/><path d="M702 372H740V362H702Z" fill="var(--ink)"/><path d="M709 362V338H733V362Z" fill="var(--rim)"/><path d="M704 338L721 320L738 338Z" fill="var(--ink)"/>
<g transform="translate(222 560)"><path d="M-6 20H112L96 46H8Z" fill="var(--ink)"/><path d="M10 4H84V20H10ZM26 -10H70V4H26Z" fill="#fff"/><path d="M18 9H28V15H18ZM36 9H46V15H36ZM54 9H64V15H54Z" fill="var(--bic)"/><path d="M38 -28H52V-10H38Z" fill="var(--red)"/><path d="M116 48C150 52 190 54 240 52M124 60C176 66 220 66 300 62" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round" opacity=".85"/></g>
<g fill="var(--roof)"><path d="M0 700V636L34 610L68 636V622L100 598L134 622V650L160 632L190 654V700Z"/><path d="M190 700V662L214 646L240 662V700Z"/></g>
<g fill="var(--paper)" opacity=".9"><path d="M20 652h12v14H20zM44 652h12v14H44zM92 640h12v14H92zM112 640h12v14h-12zM156 664h10v12h-10z"/></g>
<path d="M0 706H800V800H0Z" fill="var(--stone)"/><path d="M0 688H800V712H0Z" fill="var(--stoneHi)"/>
${SCRITTA(772)}
<path d="M386 712L374 727L391 741L377 757L394 771L383 787L391 800H800V712Z" fill="var(--stoneHi)"/><path d="M446 712L470 742L456 764L484 800M598 712L584 736L616 760L604 800M716 712L734 748L722 774L744 800" stroke="var(--stone)" stroke-width="4" fill="none" stroke-linejoin="round"/>
<g stroke="var(--ink)" stroke-width="13" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="M486 650L480 688M480 688L446 692M480 688L506 694"/><path d="M560 664L558 688M558 688L526 694M558 688L586 694"/></g>
<use href="#bodyp" fill="var(--ink)"/>
<g clip-path="url(#body)"><path d="M428 352C486 366 566 430 624 498C680 562 722 616 790 684L700 672C640 654 566 622 506 562C456 512 426 434 428 352Z" fill="var(--wing)"/><g stroke="var(--ink)" stroke-width="6" fill="none"><path d="M480 420C528 498 604 578 706 640"/><path d="M456 460C496 540 564 610 664 660"/><path d="M530 420C596 488 664 566 734 638"/></g>
<path d="M296 214C336 182 398 184 434 220C470 256 498 288 546 332" stroke="var(--rim)" stroke-width="11" fill="none"/></g>
<path d="M286 352L268 384L294 378L284 412L314 398L310 438L342 410Z" fill="var(--ink)"/>
<path d="M296 220C246 214 194 238 152 284C146 294 150 301 159 296C200 276 244 272 288 278Z" fill="var(--ink)"/>
<path d="M290 229C250 228 212 246 180 273" stroke="var(--rim)" stroke-width="5" fill="none" stroke-linecap="round"/>
<g transform="rotate(-8 146 400)"><rect x="84" y="286" width="126" height="236" rx="20" fill="var(--ink)"/><rect x="93" y="296" width="108" height="216" rx="12" fill="var(--screen)"/><rect x="129" y="303" width="36" height="9" rx="4.5" fill="var(--ink)"/>
<path d="M172 354C146 356 122 386 119 424C117 456 134 471 152 468C171 465 181 447 176 429C171 412 150 408 136 421C128 429 123 438 122 446" stroke="var(--red)" stroke-width="12" fill="none" stroke-linecap="round"/>
<path d="M110 488C134 480 164 482 188 476" stroke="var(--red)" stroke-width="6" fill="none" stroke-linecap="round"/></g>
<path d="M288 290C246 286 206 296 172 314C166 321 172 326 180 324C218 316 252 322 286 328Z" fill="var(--ink)"/>
<circle cx="338" cy="248" r="14" fill="#fff"/><circle cx="334" cy="248" r="7.5" fill="var(--red)"/>
</svg>`;

module.exports = A;
