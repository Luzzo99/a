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

/** Che cosa dire quando il programma non risponde: sul PC di solito e' stata chiusa la finestra nera. */
export const PERSO = ['127.0.0.1', 'localhost'].includes(location.hostname)
  ? ['Il programma non risponde', 'Se la finestra nera non c’è più, riapri Studio Video con l’icona sul Desktop: questa pagina torna da sola.']
  : ['Non raggiungo il PC', 'Controlla che sia acceso, con Studio Video aperto, e sulla stessa rete Wi-Fi.'];

/** GET se non c'e' un corpo, altrimenti POST. Gli errori arrivano gia' scritti per chi usa l'app. */
export async function api(indirizzo, corpo, entro) {
  let r;
  try {
    r = await fetch('/api/' + indirizzo, corpo === undefined ? {cache: 'no-store', signal: entro && AbortSignal.timeout?.(entro)} : corpo instanceof Blob
      ? {method: 'POST', body: corpo}
      : {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(corpo)});
  } catch {
    throw Object.assign(new Errore(PERSO.join('. ')), {perso: true});
  }
  if (r.status === 401) {
    document.dispatchEvent(new Event('serve-pin'));
    throw new Errore('Scrivi il PIN per continuare.');
  }
  const testo = r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text();
  if (!r.ok) throw new Errore(testo?.errore || 'Qualcosa non ha funzionato. Riprova.');
  return testo;
}

/** Come fetch, ma dice quanto e' gia' partito: per i video grandi ci vogliono minuti. */
export function carica(indirizzo, file, avanza) {
  return new Promise((va, male) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api/' + indirizzo);
    x.upload.addEventListener('progress', e => e.lengthComputable && avanza(e.loaded / e.total));
    x.addEventListener('load', () => {
      let r = null;
      try { r = JSON.parse(x.responseText); } catch { /* sotto diventa un errore */ }
      if (x.status === 401) document.dispatchEvent(new Event('serve-pin'));
      x.status === 200 && r ? va(r) : male(new Errore(r?.errore || 'Qualcosa non ha funzionato. Riprova.'));
    });
    for (const e of ['error', 'abort', 'timeout']) x.addEventListener(e, () => male(new Errore('Il caricamento si è interrotto. Tieni acceso lo schermo e riprova.')));
    x.send(file);
  });
}

/** Ridisegna un pezzo di pagina lasciando chi usa la tastiera o VoiceOver sullo stesso comando, non in cima alla pagina. */
export function sulPosto(dove, ridisegna) {
  const tasti = () => [...dove.querySelectorAll('button,input,textarea')], nome = e => e.id || e.getAttribute('aria-label') || e.textContent;
  const io = document.activeElement, prima = tasti();
  // con il mouse no: la barra spaziatrice, invece di scorrere la pagina, premerebbe il comando rimasto li'
  const posto = io.matches(':focus-visible') ? prima.indexOf(io) : -1, punto = posto < 0 ? null : io.selectionStart;
  const quale = prima.filter(e => nome(e) === nome(io)).indexOf(io);
  ridisegna();
  if (posto < 0 || dove.contains(document.activeElement)) return;
  const ora = tasti().filter(e => nome(e) === nome(io))[quale] || tasti()[posto];
  ora?.focus({preventScroll: true});
  if (punto != null && ora?.matches('textarea')) ora.setSelectionRange(punto, punto);
}
// Invio tenuto premuto vale una volta sola: con il comando che resta sotto le dita toglierebbe una scena dopo l'altra.
document.addEventListener('keydown', e => { if (e.repeat && e.key === 'Enter' && e.target.closest('button')) e.preventDefault(); });

let sparisce;
const a = $('#avviso'), fuori = () => document.body.append(a);
export function avviso(testo, male = false) {
  // un foglio aperto copre tutto il resto: l'avviso si sposta li' dentro, e ne esce quando si chiude
  const d = document.querySelector('dialog[open]');
  (d || document.body).append(a);
  d?.addEventListener('close', fuori, {once: true});
  a.textContent = testo;
  a.className = 'avviso si' + (male ? ' male' : '');
  clearTimeout(sparisce);
  sparisce = setTimeout(() => (a.className = 'avviso'), male ? 6000 : 3200);
}

/** Esegue un'azione legata a un bottone: lo blocca finche' non finisce e mostra gli eventuali errori. */
export function azione(f) {
  return async evento => {
    const b = evento?.currentTarget, qui = b?.matches(':focus-visible'); // con il mouse no, come in sulPosto
    if (b?.disabled) return;
    if (b) b.disabled = true;
    try {
      return await f(evento);
    } catch (e) {
      if (!(e instanceof Errore)) console.error(e);
      avviso(e instanceof Errore ? e.message : 'Qualcosa non ha funzionato. Riprova.', true);
    } finally {
      if (b) b.disabled = false;
      if (qui && document.activeElement === document.body) b.focus({preventScroll: true}); // un tasto spento perde la tastiera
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

/** Un doppio clic vale uno: il secondo cade su quello che il primo ha appena aperto, chiuso o spostato. Si guardano ora e posto,
    perche' sull'iPhone ogni tocco dice detail 1. Le frecce e il video del dettaglio invece si possono toccare in fretta. */
let clic;
const svelto = e => e.target.closest('video[controls],[aria-label^="Più "]');
document.addEventListener('click', e => {
  if (!e.detail || e.target.matches('input')) return; // la tastiera, e il clic che un'etichetta passa alla sua casella
  const doppio = clic && e.timeStamp - clic.timeStamp < 500 && Math.hypot(e.clientX - clic.clientX, e.clientY - clic.clientY) < 24
    && !(svelto(e) && svelto(clic));
  clic = e;
  if (doppio) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);

/** Toccare fuori chiude il foglio, ma non se dentro c'e' qualcosa di scritto: si perderebbe. */
export function chiudiToccandoFuori(d) {
  d.addEventListener('click', e => { if (e.target === d && ![...d.querySelectorAll('textarea')].some(t => t.value.trim())) d.close(); });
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
export const tutto = {opzioni: null, lavori: [], attivo: null, pronti: {}, installazione: {}, avvio: 0, v: 0};
export const sulTelefono = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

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

/** I riquadri di testo crescono con quello che si scrive anche nei browser che non lo fanno da soli. */
if (!CSS.supports('field-sizing', 'content')) {
  const cresci = t => {
    if (!t.offsetParent) return;
    t.style.height = 'auto';
    t.style.height = `${t.scrollHeight}px`;
  };
  const tutti = () => document.querySelectorAll('textarea').forEach(cresci);
  document.addEventListener('input', e => e.target.matches('textarea') && cresci(e.target));
  new MutationObserver(tutti).observe(document.body, {childList: true, subtree: true});
  addEventListener('resize', tutti);
}
