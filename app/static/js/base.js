// Attrezzi comuni: creare elementi, parlare col programma, avvisi, fogli.
export const $ = (s, d = document) => d.querySelector(s);

/** h('button', {class:'x', onclick:f}, 'testo', altroElemento) */
export function h(tag, attributi = {}, ...figli) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attributi || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'stile') for (const [n, x] of Object.entries(v)) e.style.setProperty(n, x);
    else if (k in e && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...figli.flat(3).filter(f => f != null && f !== false));
  return e;
}

export function icona(nome) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  u.setAttribute('href', `/statico/icone.svg#${nome}`);
  s.setAttribute('aria-hidden', 'true');
  s.append(u);
  return s;
}

export class Errore extends Error {}

/** GET se non c'e' un corpo, altrimenti POST. Gli errori arrivano gia' scritti per chi usa l'app. */
export async function api(indirizzo, corpo) {
  let r;
  try {
    r = await fetch('/api/' + indirizzo, corpo === undefined ? {cache: 'no-store'} : corpo instanceof Blob
      ? {method: 'POST', body: corpo}
      : {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(corpo)});
  } catch {
    throw new Errore('Non raggiungo il PC. Controlla che sia acceso e sulla stessa rete Wi-Fi.');
  }
  if (r.status === 401) {
    document.dispatchEvent(new Event('serve-pin'));
    throw new Errore('Scrivi il PIN per continuare.');
  }
  const testo = r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text();
  if (!r.ok) throw new Errore(testo?.errore || 'Qualcosa non ha funzionato. Riprova.');
  return testo;
}

let sparisce;
export function avviso(testo, male = false) {
  const a = $('#avviso');
  // un foglio aperto copre tutto il resto: l'avviso si sposta li' dentro per restare visibile
  (document.querySelector('dialog[open]') || document.body).append(a);
  a.textContent = testo;
  a.className = 'avviso si' + (male ? ' male' : '');
  clearTimeout(sparisce);
  sparisce = setTimeout(() => (a.className = 'avviso'), male ? 5000 : 2600);
}

/** Esegue un'azione legata a un bottone: lo blocca finche' non finisce e mostra gli eventuali errori. */
export function azione(f) {
  return async evento => {
    const b = evento?.currentTarget;
    if (b?.disabled) return;
    if (b) b.disabled = true;
    try {
      return await f(evento);
    } catch (e) {
      if (!(e instanceof Errore)) console.error(e);
      avviso(e instanceof Errore ? e.message : 'Qualcosa non ha funzionato. Riprova.', true);
    } finally {
      if (b) b.disabled = false;
    }
  };
}

/** Apre il foglio dal basso con un titolo e un contenuto. */
export function foglio(titolo, ...contenuto) {
  const f = $('#foglio');
  $('#foglio-titolo').textContent = titolo;
  $('.corpo', f).replaceChildren(...contenuto.flat(3).filter(Boolean));
  if (!f.open) f.showModal();
  $('.corpo', f).scrollTop = 0;
  return () => f.close();
}

export function conferma(titolo, testo, si, f) {
  const chiudi = foglio(titolo, h('p', {class: 'nota'}, testo), h('div', {class: 'gruppo'},
    h('button', {class: 'secondo', onclick: () => chiudi()}, 'No'),
    h('button', {class: 'secondo', onclick: azione(async () => { await f(); chiudi(); })}, si)));
}

export function chiudiToccandoFuori(d) {
  d.addEventListener('click', e => { if (e.target === d) d.close(); });
  d.addEventListener('click', e => { if (e.target.closest('[data-chiudi]')) d.close(); });
}

/** Tempo in parole: "meno di un minuto", "circa 12 minuti", "circa 2 ore". */
export function durata(s) {
  if (s < 50) return 'meno di un minuto';
  const m = Math.round(s / 60);
  if (m < 90) return `circa ${m} ${m === 1 ? 'minuto' : 'minuti'}`;
  const o = Math.round(s / 1800) / 2;
  return `circa ${String(o).replace('.', ',')} ore`;
}

export const gb = n => `${String(Math.round(n * 10) / 10).replace('.', ',')}\u00a0GB`;
export const secondi = s => `${String(Math.round(s * 10) / 10).replace('.', ',')}\u00a0s`;

/** Quello che sappiamo: scelte possibili, lavori, stato dell'installazione. */
export const tutto = {opzioni: null, lavori: [], attivo: null, pronti: {}, installazione: {}, tempi: {}, v: 0};

export const memoria = {
  leggi(chiave, base) {
    try { return JSON.parse(localStorage.getItem(chiave)) ?? base; } catch { return base; }
  },
  scrivi(chiave, valore) {
    try { localStorage.setItem(chiave, JSON.stringify(valore)); } catch { /* navigazione privata */ }
  },
};

export function immagine(nome, alt = '') {
  return h('img', {src: `/statico/img/${nome}.jpg`, alt, loading: 'lazy', decoding: 'async', onerror: e => (e.target.hidden = true)});
}
