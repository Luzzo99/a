// Prende i testi in ../storia/*.md e crea index.html, la pagina da leggere sul telefono.
// Uso: node pagina/costruisci.js
const fs = require('fs'), path = require('path');
const DIR = path.join(__dirname, '..', 'storia');
const DISEGNI = require('./disegni.js');
const COLORI = require('./colori.js');

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '’');
const tasto = (t, on) => `<span class="tasto${on ? ' on' : ''}">${t[0] + t.slice(1).toLowerCase()}</span>`;
const inline = s => esc(s)
  .replace(/\[([A-ZÀ-Ú]{4,}):sì\]/g, (_, t) => tasto(t, true))
  .replace(/\[([A-ZÀ-Ú]{4,})\](?!\()/g, (_, t) => tasto(t, false))
  .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>')
  .replace(/\[([^\]]+)\]\((\d\d-[a-z-]+\.md)\)/g, (_, t, f) => `<a href="${vista(f)}">${t}</a>`)
  .replace(/\[([^\]]+)\]\((https:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
// i testi si collegano fra loro con il nome del file; nella pagina ogni file è una vista (#cap1, #amore…)
const FILES = fs.readdirSync(DIR).filter(f => /^\d\d-.*\.md$/.test(f)).sort();
const testa = f => { // la prima riga di ogni file: "# Titolo <!-- id | voce del menu -->"
  const [titolo, meta] = fs.readFileSync(path.join(DIR, f), 'utf8').split('\n')[0].replace(/^# /, '').split(' <!-- ');
  const [id, menu] = meta.replace(' -->', '').split(' | ');
  return { id, menu, titolo };
};
const vista = f => { if (!FILES.includes(f)) throw new Error('Link a un file che non esiste: ' + f); return '#' + testa(f).id; };
const nudo = s => s.replace(/[*_\[\]]|\(#[^)]*\)/g, '');

// l'onda di un messaggio vocale: barrette ricavate dal testo, più la durata a ritmo di parlato
const onda = testo => {
  let s = 11; for (const c of testo) s = (s * 31 + c.charCodeAt(0)) % 2147483647;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const n = 44, barre = Array.from({ length: n }, (_, i) => { const h = 4 + Math.round((.25 + .75 * Math.abs(Math.sin(i * .55 + r()))) * r() * 26); return `<path d="M${3 + i * 6} ${18 - h / 2}v${h}"/>`; }).join('');
  const sec = Math.max(6, Math.round(testo.split(/\s+/).length / 2.7));
  return `<svg class="onda" viewBox="0 0 266 36" aria-hidden="true"><g stroke="currentColor" stroke-width="3" stroke-linecap="round">${barre}</g></svg><span class="durata">${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}</span>`;
};

// blocchi speciali: citazioni la cui prima riga è **Nome del blocco**
function speciale(righe) {
  const rosso = righe[0].match(/^\*In rosso:\*\s*(.+)$/);
  if (rosso) return `<p class="rosso"><span class="nasc">Scritto in rosso: </span>${inline(rosso[1])}</p>`;
  const m = righe[0].match(/^\*\*(.+?)\*\*\s*(.*)$/);
  if (!m) return `<blockquote>${blocchi(righe)}</blockquote>`;
  const nome = m[1], resto = righe.slice(1), tipo = nome.split(/[ .,:]/)[0].toLowerCase();
  if (tipo === 'nota') {
    const firma = resto.filter(l => /^— /.test(l)).map(l => l.slice(2)).join(' '), txt = resto.filter(l => l && !/^— /.test(l)).join(' ');
    return `<figure class="nota"><figcaption>${inline(nome)}</figcaption><p>${inline(txt)}</p>${firma ? `<p class="firma">${inline(firma)}</p>` : ''}</figure>`;
  }
  if (tipo === 'telefonata') {
    const r = resto.filter(Boolean).map(l => /^tac( tac)*$/.test(l) ? `<p class="tac">${l}</p>` : /^\(/.test(l) ? `<p class="did">${inline(l.replace(/^\(|\)$/g, ''))}</p>` : `<p class="dice">${inline(l)}</p>`);
    return `<figure class="telefonata"><figcaption>${inline(nome)}</figcaption>${r.join('')}</figure>`;
  }
  if (tipo === 'vocale') {
    const r = resto.filter(Boolean);
    return `<figure class="vocale"><figcaption><b>${inline(nome)}</b>${onda(r.join(' '))}</figcaption>${r.map(l => /^\(/.test(l) ? `<p class="did">${inline(l.replace(/^\(|\)$/g, ''))}</p>` : `<p>${inline(l)}</p>`).join('')}</figure>`;
  }
  if (tipo === 'scelta') {
    const v = resto.filter(Boolean).map(l => l.match(/^\*\*(.+?)\*\*\s*(.+)$/)).map(x => `<p><strong>${inline(x[1])}</strong> ${inline(x[2])}</p>`);
    return `<section class="scelta"><h4>${inline(nome)}</h4>${v.join('')}</section>`;
  }
  if (tipo === 'i' || tipo === 'le') { // elenchi di pagine: ogni riga è "- [Titolo](#id). Descrizione"
    const v = resto.filter(Boolean).map(l => l.match(/^- \[(.+?)\]\((\S+\.md)\)\.?\s*(.*)$/)).map(x => `<a href="${vista(x[2])}"><b>${inline(x[1])}</b><span>${inline(x[3])}</span></a>`);
    return `<nav class="indice" aria-label="${esc(nome)}"><h3>${inline(nome)}</h3>${v.join('')}</nav>`;
  }
  const classe = { cosa: 'sblocchi', attenzione: 'attenzione', la: 'lettera' }[tipo] || 'riquadro';
  return `<section class="${classe}"><h4>${inline(nome)}</h4>${blocchi((m[2] ? [m[2], ''] : []).concat(resto))}</section>`;
}
let pagina = ''; // id della pagina in lavorazione, per dare un'ancora alle missioni
function blocchi(righe) {
  let out = '', i = 0;
  while (i < righe.length) {
    const l = righe[i];
    if (!l.trim()) { i++; continue; }
    if (/^#{3,4} /.test(l)) {
      const n = l.match(/^#+/)[0].length, t = l.replace(/^#+ /, ''), num = t.match(/^(\d+)\. (.+)$/);
      out += num ? `<h${n} id="${pagina}-${num[1]}" class="missione"><span>${num[1]}</span> ${inline(num[2])}</h${n}>` : `<h${n}>${inline(t)}</h${n}>`; i++; continue;
    }
    const d = l.match(/^!\[.*\]\(disegni\/(\w+)\.svg\)$/);
    if (d) { if (!DISEGNI[d[1]]) throw new Error('Manca il disegno ' + d[1]); out += `<div class="scena">${DISEGNI[d[1]]}</div>`; i++; continue; }
    if (/^>/.test(l)) { const q = []; while (i < righe.length && /^>/.test(righe[i])) q.push(righe[i++].replace(/^> ?/, '')); out += speciale(q); continue; }
    if (/^\|/.test(l)) {
      const r = []; while (i < righe.length && /^\|/.test(righe[i])) r.push(righe[i++].replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
      const [h, , ...b] = r;
      out += `<table><thead><tr>${h.map(c => `<th scope="col">${inline(c)}</th>`).join('')}</tr></thead><tbody>${b.map(x => `<tr>${x.map((c, k) => k ? `<td data-l="${esc(h[k])}">${inline(c)}</td>` : `<th scope="row">${inline(c)}</th>`).join('')}</tr>`).join('')}</tbody></table>`; continue;
    }
    if (/^(\d+\.|-) /.test(l)) {
      const ol = /^\d/.test(l), re = ol ? /^\d+\. / : /^- /, v = [];
      while (i < righe.length && re.test(righe[i])) v.push(righe[i++].replace(re, ''));
      const tag = ol ? 'ol' : 'ul'; out += `<${tag}>${v.map(x => `<li>${inline(x)}</li>`).join('')}</${tag}>`; continue;
    }
    if (/^\. \. \.$/.test(l)) { out += '<p class="puntini">. . .</p>'; i++; continue; }
    const p = []; while (i < righe.length && righe[i].trim() && !/^(#{3,4} |>|\||\d+\. |- |!\[)/.test(righe[i])) p.push(righe[i++]);
    const g = p.join(' ').match(/^\*Si gioca così\.\*\s*(.+)$/);
    out += g ? `<p class="gioca"><b>Si gioca così.</b> ${inline(g[1])}</p>` : `<p>${inline(p.join(' '))}</p>`;
  }
  return out;
}

const parti = FILES.map(f => {
  const t = testa(f);
  pagina = t.id;
  return { ...t, html: blocchi(fs.readFileSync(path.join(DIR, f), 'utf8').split('\n').slice(1)) };
});
const INIZIO = '<p class="azioni"><a id="riprendi" class="riprendi" hidden></a><a class="next" href="#cap1">Comincia dal capitolo 1</a></p>';
parti[0].html = parti[0].html.replace('<nav class="indice"', INIZIO + '<nav class="indice"');

// controlla che ogni link interno porti davvero da qualche parte
const ancore = new Set(parti.flatMap(p => [p.id, ...[...p.html.matchAll(/ id="([^"]+)"/g)].map(m => m[1])]));
for (const p of parti) for (const m of p.html.matchAll(/href="#([^"]+)"/g)) if (!ancore.has(m[1])) throw new Error(`Link rotto in ${p.id}: #${m[1]}`);

const menu = parti.map(p => `<a href="#${p.id}">${esc(p.menu)}</a>`).join('');
const testi = parti.map((p, i) => {
  const a = parti[i - 1], b = parti[i + 1];
  return `<article id="${p.id}" data-menu="${esc(p.menu)}">${i ? `<header><h2>${/^\d/.test(p.menu) ? `<span>${p.menu[0]}</span> ` : ''}${inline(p.titolo)}</h2></header>` : ''}<div class="testo">${p.html}</div>
${i ? `<nav class="avanti" aria-label="Continua">${b ? `<a class="next" href="#${b.id}"><small>Avanti</small>${esc(b.menu)}</a>` : ''}<a class="prev" href="#${a.id}"><small>Indietro</small>${esc(a.menu)}</a></nav>` : ''}</article>`;
}).join('\n');
const css = o => Object.entries(o).map(([k, v]) => `--${k}:${v}`).join(';');
const mod = fs.readFileSync(path.join(__dirname, 'modello.html'), 'utf8');
const html = mod.replace('/*CHIARO*/', () => css(COLORI.chiaro)).replace(/\/\*SCURO\*\//g, () => css(COLORI.scuro))
  .replace('<!--MENU-->', () => menu).replace('<!--COPERTINA-->', () => DISEGNI.copertina).replace('<!--TESTI-->', () => testi);
fs.writeFileSync(path.join(__dirname, 'index.html'), html);

// gli stessi disegni, come file a sé, per chi legge i testi su GitHub
const QUAD = '<defs><pattern id="quad" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M32 0H0V32" fill="none" stroke="var(--grid)" stroke-width="1.5"/></pattern></defs>';
fs.mkdirSync(path.join(DIR, 'disegni'), { recursive: true });
for (const [nome, d] of Object.entries(DISEGNI)) if (typeof d === 'string')
  fs.writeFileSync(path.join(DIR, 'disegni', nome + '.svg'), d.replace(/^<svg ([^>]*)>/, `<svg xmlns="http://www.w3.org/2000/svg" $1>${QUAD}`).replace(/font-family="'Dela/g, 'font-weight="900" $&').replace(/var\(--(\w+)\)/g, (_, k) => COLORI.chiaro[k]) + '\n');

const parole = parti.map(p => [p.id, nudo(p.html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ')).split(/\s+/).filter(Boolean).length]);
console.log(parole.map(p => p.join(': ')).join('\n') + `\ntotale parole: ${parole.reduce((s, p) => s + p[1], 0)}  peso: ${Math.round(html.length / 1024)} KB`);
