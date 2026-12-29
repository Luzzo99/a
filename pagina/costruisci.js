// Prende i testi in ../storia/*.md e crea index.html, la pagina da leggere sul telefono.
// Uso: node pagina/costruisci.js
const fs = require('fs'), path = require('path');
const DIR = path.join(__dirname, '..', 'storia');
const DISEGNI = require('./disegni.js');
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = s => esc(s)
  .replace(/\[PARLA:sì\]/g, '<span class="tasto on">Parla</span>')
  .replace(/\[PARLA\]/g, '<span class="tasto">Parla</span>')
  .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>')
  .replace(/\[([^\]]+)\]\((#[a-z0-9-]+)\)/g, '<a href="$2">$1</a>');

// blocchi speciali: citazioni la cui prima riga è **Nome del blocco**
const TOC = { 1: 'un tocco, sì', 2: 'due tocchi, no', 3: 'tre tocchi, sono qui' };
function special(lines) {
  const m = lines[0].match(/^\*\*(.+?)\*\*\s*(.*)$/);
  if (!m) return `<blockquote>${blocks(lines)}</blockquote>`;
  const name = m[1], rest = lines.slice(1), kind = name.split(/[ .,:]/)[0].toLowerCase();
  if (kind === 'nota') {
    const firma = rest.filter(l => /^— /.test(l)).map(l => l.slice(2)).join(' '), txt = rest.filter(l => l && !/^— /.test(l)).join(' ');
    return `<figure class="nota"><figcaption>${inline(name)}</figcaption><p>${inline(txt)}</p>${firma ? `<p class="firma">${inline(firma)}</p>` : ''}</figure>`;
  }
  if (kind === 'telefonata') {
    const rows = rest.filter(Boolean).map(l => {
      const t = l.match(/^(toc(?: toc)*)$/);
      if (t) { const n = t[1].split(' ').length; return `<p class="toc"><span role="img" aria-label="${TOC[n] || n + ' tocchi'}">${'<i></i>'.repeat(n)}</span></p>`; }
      return /^\(/.test(l) ? `<p class="did">${inline(l.replace(/^\(|\)$/g, ''))}</p>` : `<p class="dice">${inline(l)}</p>`;
    });
    return `<figure class="telefonata"><figcaption>${inline(name)}</figcaption>${rows.join('')}</figure>`;
  }
  if (kind === 'cassetta') return `<figure class="cassetta"><figcaption><b>${inline(name)}</b>${m[2] ? `<span>${inline(m[2])}</span>` : ''}<i class="bob" aria-hidden="true"></i></figcaption>${blocks(rest)}</figure>`;
  return `<section class="box ${kind.normalize('NFD').replace(/[^a-z]/g, '')}"><h4>${inline(name)}</h4>${blocks((m[2] ? [m[2], ''] : []).concat(rest))}</section>`;
}
function blocks(lines) {
  let out = '', i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    if (/^#{3,4} /.test(l)) { const n = l.match(/^#+/)[0].length; out += `<h${n}>${inline(l.replace(/^#+ /, ''))}</h${n}>`; i++; continue; }
    if (/^!\[disegno\]\((\w+)\)$/.test(l)) { out += `<div class="scena">${DISEGNI[l.match(/\((\w+)\)/)[1]]}</div>`; i++; continue; }
    if (/^>/.test(l)) { const q = []; while (i < lines.length && /^>/.test(lines[i])) q.push(lines[i++].replace(/^> ?/, '')); out += special(q); continue; }
    if (/^\|/.test(l)) {
      const rows = []; while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++].replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
      const [h, , ...b] = rows;
      out += `<table class="stack"><thead><tr>${h.map(c => `<th scope="col">${inline(c)}</th>`).join('')}</tr></thead><tbody>${b.map(r => `<tr>${r.map((c, k) => k ? `<td data-l="${esc(h[k])}">${inline(c)}</td>` : `<th scope="row">${inline(c)}</th>`).join('')}</tr>`).join('')}</tbody></table>`; continue;
    }
    if (/^(\d+\.|-) /.test(l)) {
      const ol = /^\d/.test(l), re = ol ? /^\d+\. / : /^- /, items = [];
      while (i < lines.length && (re.test(lines[i]) || /^ {2,}\S/.test(lines[i]) || (!lines[i].trim() && /^( {2,}\S|\d+\. |- )/.test(lines[i + 1] || '') && (re.test(lines[i + 1]) || /^ /.test(lines[i + 1]))))) {
        if (re.test(lines[i])) items.push([lines[i].replace(re, '')]); else if (lines[i].trim()) items[items.length - 1].push(lines[i].trim());
        i++;
      }
      const tag = ol ? 'ol' : 'ul';
      out += `<${tag}${ol ? ' class="missioni"' : ''}>${items.map(it => `<li>${ol ? `<h4>${inline(it[0].replace(/^\*\*|\*\*$/g, ''))}</h4>` : `<p>${inline(it[0])}</p>`}${it.slice(1).map(p => /^\*Si gioca così[.:]\*/.test(p) ? `<p class="gioca">${inline(p)}</p>` : `<p>${inline(p)}</p>`).join('')}</li>`).join('')}</${tag}>`; continue;
    }
    const p = []; while (i < lines.length && lines[i].trim() && !/^(#{3,4} |>|\||\d+\. |- |!\[)/.test(lines[i])) p.push(lines[i++]);
    out += `<p>${inline(p.join(' '))}</p>`;
  }
  return out;
}

// ogni file comincia con "# id | voce del menu | titolo" e poi il testo
const parti = fs.readdirSync(DIR).filter(f => /^\d\d-.*\.md$/.test(f)).sort().map(f => {
  const [first, ...body] = fs.readFileSync(path.join(DIR, f), 'utf8').split('\n');
  const [titolo, meta] = first.replace(/^# /, '').split(' <!-- ');
  const [id, menu] = meta.replace(' -->', '').split(' | ');
  return { id, menu, titolo, html: blocks(body) };
});
const nav = cur => parti.map(p => `<a href="#${p.id}"${p.id === cur ? ' aria-current="page"' : ''}>${esc(p.menu)}</a>`).join('');
const main = parti.map((p, i) => {
  const a = parti[i - 1], b = parti[i + 1];
  return `<article id="${p.id}" data-menu="${esc(p.menu)}">${i ? `<header><h2>${inline(p.titolo)}</h2></header>` : ''}<div class="testo">${p.html}</div>
<nav class="avanti" aria-label="Continua">${b ? `<a class="next" href="#${b.id}"><small>Avanti</small>${esc(b.menu)}</a>` : ''}${a ? `<a class="prev" href="#${a.id}"><small>Indietro</small>${esc(a.menu)}</a>` : ''}</nav></article>`;
}).join('\n');
const tpl = fs.readFileSync(path.join(__dirname, 'modello.html'), 'utf8');
fs.writeFileSync(path.join(__dirname, 'index.html'), tpl.replace('<!--MENU-->', () => nav()).replace('<!--COPERTINA-->', () => DISEGNI.copertina).replace('<!--TESTI-->', () => main));
const parole = parti.map(p => [p.id, p.html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length]);
console.log(parole.map(p => p.join(': ')).join('\n') + `\ntotale parole: ${parole.reduce((s, p) => s + p[1], 0)}`);
