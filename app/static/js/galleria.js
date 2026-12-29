// La galleria: lavori in corso, opere finite, dettaglio con tutte le azioni.
import {$, h, icona, api, carica, avviso, azione, foglio, conferma, sulPosto, durata, secondi, sulTelefono, tutto, Errore} from './base.js';
import {riprendi, nomeSuono} from './crea.js';

const NOMI = {video: 'Video', foto: 'Immagine', ritocco: 'Foto modificata', storia: 'Storia', '4k': '4K', suono: 'Video con audio',
  allunga: 'Video allungato', unisci: 'Video unito', importato: 'Video caricato', copione: 'Divido la storia'};
const FORMA = {orizzontale: 16 / 9, verticale: 9 / 16, quadrato: 1};
const CARICATO = 'Video caricato';
let filtro = 'tutto', scelti = null, aperto = null; // scelti = elenco di id mentre si uniscono i video
let arriva = ''; // a che punto e' il video che si sta caricando
let visti; // i lavori che c'erano gia'

export const video = l => l.file?.endsWith('.mp4');
const finite = () => tutto.lavori.filter(l => l.stato === 'fatto' && l.file);
// quelle che si vedono con il filtro scelto: le frecce del dettaglio passano da una all'altra di queste
const mostrate = () => finite().filter(l => scelti ? video(l) : filtro === 'tutto' || (filtro === 'video' ? video(l) : filtro === 'foto' ? !video(l) : l.cuore));
const vicine = l => { const f = mostrate(); return f.some(x => x.id === l.id) ? f : finite(); };
const forma = l => l.misura ? l.misura[0] / l.misura[1] : FORMA[l.formato] || 1;
const chiedi = (l, cosa, d = {}) => api(`lavori/${l.id}/${cosa}`, d);
const aggiorna = () => document.dispatchEvent(new Event('aggiorna'));

// ------------------------------------------------------------ in corso

function attivo(l) {
  const {avanzamento: q = 0, restano, passo} = l;
  return h('article', {class: 'attivo', id: 'attivo', 'data-id': l.id, stile: {'--r': FORMA[l.formato] || 1.78}},
    h('img', {class: 'anteprima', alt: 'Anteprima di quello che sta nascendo', hidden: true}),
    h('div', {class: 'giu'}, h('div', {class: 'riga'}, h('b', {}, passo || 'Inizio'),
      h('button', {class: 'secondo', onclick: () => conferma('Mi fermo?', tutto.attivo?.salvo ? 'Il video è già fatto e resta nella galleria: mi fermo solo con l’audio o il 4K.'
        : l.tipo === 'storia' ? 'Le scene già fatte di questa storia si perdono.' : 'Quello che è già fatto di questo lavoro si perde.',
        'Sì, ferma', async () => { await chiedi(l, 'annulla'); avviso('Mi fermo appena possibile'); aggiorna(); })}, 'Annulla')),
    h('div', {class: 'avanza', role: 'progressbar', 'aria-label': 'Avanzamento', 'aria-valuenow': Math.round(q * 100), stile: {'--q': `${q * 100}%`}}, h('i')),
    h('p', {class: 'nota tempo'}, tempo(l)), h('p', {}, l.idea),
    h('p', {class: 'nota'}, 'Lascia acceso il PC. Se è un portatile tieni aperto il coperchio e attaccata la corrente.')));
}

const tempo = l => tutto.accende ? 'Accendo il motore: la prima volta ci mette un po’.' : l.restano ? `Ancora ${durata(l.restano)}` : 'La prima volta non so dirti quanto ci vuole: poi imparo i tempi del tuo PC.';

/** Aggiorna barra e anteprima senza ridisegnare tutto. */
export function battito() {
  const a = $('#attivo'), l = tutto.attivo;
  if (!l || !a || a.dataset.id !== l.id) return;
  $('b', a).textContent = l.passo || 'Inizio';
  $('.tempo', a).textContent = tempo(l);
  $('.avanza', a).style.setProperty('--q', `${(l.avanzamento || 0) * 100}%`);
  $('.avanza', a).setAttribute('aria-valuenow', Math.round((l.avanzamento || 0) * 100));
  const img = $('.anteprima', a), base = l.scena || l.foto;
  const src = l.anteprima && l.passo !== img.dataset.passo ? `/anteprima/${l.anteprima}` : base ? `/file/${base}` : '';
  if (src && img.dataset.src !== src) {
    img.dataset.src = src;
    img.src = src;
    img.hidden = false;
  }
}

function inFila(l) {
  const togli = nome => h('button', {class: 'tondo', 'aria-label': nome, onclick: azione(async () => {
    if (l.stato !== 'errore') await chiedi(l, 'annulla');
    if (l.stato !== 'arrivo') await chiedi(l, 'elimina');
    aggiorna();
  })}, icona('chiudi'));
  if (l.stato === 'errore') {
    return h('div', {class: 'fila male'}, h('div', {}, h('p', {}, l.idea), h('p', {class: 'errore'}, l.errore)),
      l.tipo !== 'importato' && h('button', {class: 'secondo', onclick: azione(async () => { await chiedi(l, 'riprova'); aggiorna(); })}, 'Riprova'), togli('Togli'));
  }
  return h('div', {class: 'fila'}, h('div', {}, h('p', {}, l.idea), h('p', {class: 'nota'}, l.stato === 'arrivo' ? 'Ricevuto: lo preparo e tra poco compare qui sotto' : `${NOMI[l.tipo]}, in attesa`)),
    togli(l.stato === 'arrivo' ? 'Lascia stare' : 'Togli dalla fila'));
}

// ------------------------------------------------------------ muro

function opera(l) {
  const n = scelti ? scelti.indexOf(l.id) : -1;
  const b = h('button', {class: 'opera', stile: {'--r': Math.max(0.5, Math.min(2.2, forma(l)))}, 'aria-label': `${NOMI[l.tipo]}: ${l.idea}`,
    'aria-pressed': scelti ? String(n >= 0) : null, onclick: () => scelti ? spunta(l.id) : apri(l)},
  h('img', {src: '/file/' + l.miniatura, alt: '', loading: 'lazy', decoding: 'async'}),
  h('span', {class: 'segno'}, [l.in4k && '4K', video(l) && secondi(l.durata_video)].filter(Boolean).join(' · ') || 'Foto'),
  l.cuore && icona('cuore'), scelti && h('span', {class: 'numero'}, h('b', {}, n >= 0 ? n + 1 : '')));
  b.querySelector('svg')?.classList.add('cuore');
  if (video(l) && !scelti && matchMedia('(hover:hover)').matches) {
    let v;
    b.addEventListener('pointerenter', () => { v = h('video', {src: '/file/' + l.file, muted: true, loop: true, autoplay: true, playsInline: true}); b.insertBefore(v, b.children[1]); });
    b.addEventListener('pointerleave', () => { ferma(b); v?.remove(); }); // senza «ferma» il file resta aperto e Windows non lo elimina
  }
  return b;
}

function spunta(id) {
  scelti = scelti.includes(id) ? scelti.filter(x => x !== id) : [...scelti, id];
  disegna();
}

const unisci = dissolvenza => azione(async () => {
  await api('crea', {tipo: 'unisci', pezzi: scelti, dissolvenza});
  scelti = null;
  avviso('Unisco i video');
  aggiorna();
});

function caricaVideo() {
  const file = h('input', {type: 'file', accept: 'video/mp4,video/quicktime', class: 'solo-voce', 'aria-label': 'Carica un video', disabled: !!arriva});
  file.addEventListener('change', async () => {
    const f = file.files[0];
    if (!f) return;
    if (f.size > 700 * 2 ** 20) return avviso('Il video è troppo grande: al massimo 700 MB. Accorcialo dall’app Foto e riprova.', true);
    const dice = testo => { arriva = testo; const s = $('#carica-video'); if (s) s.textContent = arriva; };
    arriva = 'Lo sto caricando';
    disegna();
    try {
      await carica('carica?video=1', f, q => dice(`Lo sto caricando: ${Math.round(q * 100)}%. Tieni acceso lo schermo`));
    } catch (e) {
      avviso(e instanceof Errore ? e.message : 'Questo video non si apre.', true);
    }
    arriva = '';
    disegna();
    aggiorna();
  });
  return h('label', {class: 'secondo'}, icona('piu'), h('span', {id: 'carica-video'}, arriva || 'Carica un video'), file);
}

export function disegna() {
  // quello che nasce si deve vedere: un filtro rimasto acceso lo nasconderebbe
  const vivi = tutto.lavori.filter(l => l.stato !== 'errore' && l.tipo !== 'copione').map(l => l.id);
  if (visti && vivi.some(id => !visti.includes(id))) filtro = 'tutto';
  visti = vivi;
  const corso = tutto.lavori.filter(l => l.stato === 'in corso' && l.tipo !== 'copione');
  const fila = [...tutto.lavori].reverse().filter(l => ['in coda', 'arrivo', 'errore'].includes(l.stato) && l.tipo !== 'copione');
  const opere = mostrate();
  const tasto = (v, nome) => h('button', {'aria-pressed': String(filtro === v), onclick: () => { filtro = v; disegna(); }}, nome);
  const vecchio = $('#attivo');
  sulPosto($('#galleria'), () => $('#galleria').replaceChildren(...[
    h('div', {class: 'incorso'}, corso.map(l => vecchio?.dataset.id === l.id ? vecchio : attivo({...l, ...(tutto.attivo?.id === l.id ? tutto.attivo : {})})), fila.map(inFila)),
    scelti ? h('div', {class: 'filtri'}, h('p', {}, scelti.length < 2 ? 'Tocca i video nell’ordine giusto' : `${scelti.length} video scelti`),
      scelti.length > 1 && h('button', {'aria-pressed': 'true', onclick: unisci(false)}, 'Unisci'),
      scelti.length > 1 && h('button', {onclick: unisci(true)}, 'Con dissolvenza'),
      h('button', {onclick: () => { scelti = null; disegna(); }}, 'Lascia stare'))
      : finite().length > 0 && h('div', {class: 'filtri'}, tasto('tutto', 'Tutto'), tasto('video', 'Video'), tasto('foto', 'Immagini'), tasto('cuore', 'Preferiti'),
        finite().filter(video).length > 1 && h('button', {onclick: () => { scelti = []; disegna(); }}, 'Unisci video')),
    opere.length ? h('div', {class: 'muro'}, opere.map(opera))
      : h('div', {class: 'vuoto'}, h('h2', {}, finite().length ? 'Qui non c’è ancora niente' : 'La tua galleria è vuota'),
        h('p', {class: 'nota'}, finite().length ? 'Prova con un altro filtro.' : 'Scrivi un’idea in «Crea»: quello che nasce arriva qui, e resta sul tuo PC.')),
    h('p', {stile: {'margin-top': '22px'}}, tutto.pronti.immagini && caricaVideo()),
  ].filter(Boolean)));
  battito();
  if (aperto) {
    const l = tutto.lavori.find(x => x.id === aperto.id);
    if (!l) $('#visore').close();
    else if (JSON.stringify(l) !== JSON.stringify(aperto)) apri(l);
  }
}

// ------------------------------------------------------------ dettaglio

const vaiACrea = () => { $('#visore').close(); document.dispatchEvent(new CustomEvent('vai', {detail: 'crea'})); };

function foglioAllunga(l) {
  const testo = h('textarea', {'aria-label': 'Che cosa succede dopo', placeholder: 'Es.: poi si gira e guarda verso di noi', maxlength: '1500'});
  let quanto = '5';
  const tasti = h('div', {class: 'segmenti'}, ['3', '5'].map(v => h('button', {'aria-pressed': String(v === quanto), onclick: e => {
    quanto = v; for (const b of tasti.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); }}, `${v} secondi`)));
  const chiudi = foglio('Che cosa succede dopo?', testo, tasti, h('p', {class: 'nota'}, 'Continua da dove finisce il video. Dopo due o tre volte il soggetto può cambiare un po’.',
    l.audio && ` La parte nuova nasce muta${tutto.pronti.suoni ? ': per avere l’audio su tutto, dopo tocca «Cambia audio»' : ''}.`),
    h('button', {class: 'primo', onclick: azione(async () => { await chiedi(l, 'allunga', {idea: testo.value, secondi: quanto}); chiudi(); $('#visore').close(); avviso('Aggiunto alla fila'); aggiorna(); })}, 'Allunga il video'));
}

function foglioSuono(l) {
  const testo = h('textarea', {'aria-label': 'Descrivi il suono', placeholder: 'Es.: passi sulla ghiaia e vento leggero', maxlength: '500'});
  const manda = (suono, t = '') => azione(async () => { await chiedi(l, 'suono', {suono, testo: t}); chiudi(); $('#visore').close(); avviso('Aggiunto alla fila'); aggiorna(); });
  const chiudi = foglio('Aggiungi suoni o musica',
    l.idea !== CARICATO && h('button', {class: 'primo', onclick: manda('auto')}, 'Suoni adatti alla scena'),
    h('h3', {}, 'Rumori'), h('div', {class: 'gruppo'}, tutto.opzioni.suoni.map(s => h('button', {class: 'secondo', onclick: manda(s.id)}, s.nome))),
    h('h3', {}, 'Musica'), h('div', {class: 'gruppo'}, tutto.opzioni.musiche.map(s => h('button', {class: 'secondo', onclick: manda(s.id)}, s.nome))),
    h('h3', {}, 'Oppure scrivilo tu'), testo, h('button', {class: 'secondo', onclick: e => testo.value.trim() ? manda('auto', testo.value)(e) : testo.focus()}, 'Crea questo suono'),
    h('p', {class: 'nota'}, 'Nasce un video nuovo: quello di prima resta com’è. Le voci che parlano non sono possibili.'));
}

/** Sull'iPhone un file scaricato non finisce da solo tra le foto: i passaggi restano scritti finche' servono. */
function foglioSalva(l) {
  const passi = video(l) ? ['Tocca «Scarica» qui sotto e conferma.', 'Quando ha finito apri l’app File, poi «Download».', 'Tieni il dito sul video, tocca «Condividi» e poi «Salva video».']
    : ['Chiudi questo foglio.', 'Tieni il dito sull’immagine.', 'Tocca «Salva in Foto».'];
  foglio('Per averlo in Foto', h('ol', {class: 'passi'}, passi.map(p => h('li', {}, p))),
    video(l) && navigator.standalone && h('p', {class: 'nota'}, 'Se poi non trovi il file, apri questa pagina in Safari e scaricalo da lì.'),
    h('a', {class: 'secondo', href: `/file/${l.file}?scarica`, download: l.file}, icona('scarica'), 'Scarica'));
}

function dettagli(l) {
  const o = tutto.opzioni, nome = (elenco, id) => o[elenco].find(x => x.id === id)?.nome;
  return [NOMI[l.tipo], video(l) && secondi(l.durata_video), l.in4k ? '4K' : l.misura?.join(' × '), l.camera && nome('camera', l.camera), l.effetto && nome('effetti', l.effetto),
    l.stile && nome('stili', l.stile), l.suono && nomeSuono(l.suono), l.durata && `fatto in ${durata(l.durata).replace('circa ', '')}`].filter(Boolean).join(' · ');
}

export function apri(l) {
  aperto = l;
  const v = $('#visore'), cambiato = v.dataset.id !== l.id, fatto = vicine(l), i = fatto.findIndex(x => x.id === l.id);
  v.dataset.id = l.id;
  const passa = d => fatto[i + d] && h('button', {class: 'tondo', 'aria-label': d < 0 ? 'Più recente' : 'Più vecchia', onclick: () => apri(fatto[i + d])}, icona(d < 0 ? 'indietro' : 'avanti'));
  const voce = (nome, disegno, f, extra = {}) => h('button', {onclick: azione(f), ...extra}, icona(disegno), nome);
  const lancia = cosa => async () => { await chiedi(l, cosa); v.close(); avviso('Aggiunto alla fila'); aggiorna(); };
  const grande = !cambiato && $('.grande', v) || (video(l)
    ? h('video', {class: 'grande', src: '/file/' + l.file, poster: '/file/' + l.miniatura, controls: true, loop: true, autoplay: true, playsInline: true, preload: 'auto'})
    : h('img', {class: 'grande', src: '/file/' + l.file, alt: l.idea}));
  if (cambiato) ferma(v);
  sulPosto(v, () => v.replaceChildren(
    h('div', {class: 'alto'}, h('div', {}, passa(-1) || h('i', {stile: {width: '44px'}}), passa(1)), h('div', {},
      h('button', {class: 'tondo', 'aria-label': l.cuore ? 'Togli dai preferiti' : 'Metti nei preferiti', 'aria-pressed': String(!!l.cuore), stile: l.cuore ? {color: 'var(--corallo)', fill: 'currentColor'} : {},
        onclick: azione(async () => { await chiedi(l, 'cuore'); aggiorna(); })}, icona('cuore')),
      h('button', {class: 'tondo', 'data-chiudi': '', 'aria-label': 'Chiudi'}, icona('chiudi')))),
    grande,
    h('div', {class: 'sotto'}, h('p', {class: 'idea-testo'}, l.idea), h('p', {class: 'nota'}, dettagli(l)), l.nota && h('p', {class: 'avvertenza'}, l.nota),
      l.scene?.length > 1 && h('ol', {class: 'nota'}, l.scene.map(s => h('li', {}, s.idea || s))),
      h('div', {class: 'azioni'},
        sulTelefono ? h('button', {class: 'forte', onclick: () => foglioSalva(l)}, icona('scarica'), 'Salva sull’iPhone')
          : h('a', {class: 'forte', href: `/file/${l.file}?scarica`, download: l.file}, icona('scarica'), 'Scarica'),
        !video(l) && voce('Fanne un video', 'anima', () => { riprendi({foto: l.file, formato: l.formato, stile: l.stile}, 'video'); vaiACrea(); }),
        !video(l) && tutto.pronti.ritocco && voce('Modifica', 'penna', () => { riprendi({foto: l.file}, 'ritocco'); vaiACrea(); }),
        !l.in4k && voce('Porta in 4K', 'quattrok', lancia('4k')),
        video(l) && tutto.pronti.suoni && voce(l.audio ? 'Cambia audio' : 'Aggiungi audio', 'nota', () => foglioSuono(l)),
        video(l) && voce('Allunga', 'allunga', () => foglioAllunga(l)),
        !['importato', 'unisci'].includes(l.tipo) && voce('Rifai diverso', 'rifai', lancia('rifai')),
        ['video', 'foto', 'ritocco', 'storia'].includes(l.tipo) && voce('Cambia e rifai', 'crea', () => { riprendi(l, l.tipo); vaiACrea(); }),
        voce('Elimina', 'cestino', () => conferma('Lo elimino?', 'Il file sparisce dal PC e non si può recuperare.', 'Elimina', async () => {
          v.close(); // prima si smette di guardarlo: Windows non cancella un file aperto
          await chiedi(l, 'elimina');
          aggiorna();
        }))))));
  if (!v.open) {
    v.showModal();
    if (!document.activeElement.matches(':focus-visible')) document.activeElement.blur(); // con il mouse lo spazio premerebbe una freccia
  }
  if (cambiato) v.scrollTop = 0;
}

/** Un video tolto dalla pagina continuerebbe a scaricarsi, e il file resterebbe occupato. */
function ferma(v) {
  const film = $('video', v);
  if (!film) return;
  film.removeAttribute('src');
  film.load();
}

export function prepara() {
  document.addEventListener('creato', () => (scelti = null));
  $('#visore').addEventListener('close', e => {
    if (e.target !== e.currentTarget) return;
    ferma(e.target);
    aperto = null;
    delete e.target.dataset.id;
    e.target.replaceChildren();
  });
  document.addEventListener('keydown', e => {
    if (!aperto || $('#foglio').open || ![' ', 'ArrowLeft', 'ArrowRight'].includes(e.key) || e.target.closest('textarea,input,video')) return;
    if (e.key === ' ') {
      const film = $('#visore video');
      if (film && !e.target.closest('button,a')) { e.preventDefault(); if (!e.repeat) film.paused ? film.play() : film.pause(); }
      return;
    }
    const f = vicine(aperto), n = f[f.findIndex(x => x.id === aperto.id) + (e.key === 'ArrowLeft' ? -1 : 1)];
    if (n) apri(n);
  });
}
