// La pagina «Crea»: video, immagini, modifica delle foto, storie.
import {$, h, icona, api, avviso, azione, foglio, conferma, sulPosto, durata, tutto, memoria, immagine, Errore} from './base.js';

const VUOTO = {
  modo: 'video', idea: '', pronta: '', foto: null, foto_fine: null, altre: [], camera: '', effetto: '', stile: '', luce: '',
  formato: 'orizzontale', secondi: '5', motore: 'veloce', suono: '', quattrok: false, quante: '1',
  scene: [], quante_scene: '4', stesso: true, dissolvenza: false, intera: true,
};
export const m = {...VUOTO, ...memoria.leggi('modulo', {})};
if (!Array.isArray(m.scene)) m.scene = [];
let copione = memoria.leggi('copione', null); // il lavoro che sta dividendo l'idea in scene
let scritto = 0; // quando si e' scritto l'ultima volta
document.addEventListener('input', () => (scritto = Date.now()));
let arrivano = 0; // foto ancora in viaggio verso il PC: partire adesso vorrebbe dire creare senza
let stimato = {}; // quanto ci vorra': {chiesto: la richiesta, secondi}

const MODI = {video: 'Video', foto: 'Immagine', ritocco: 'Modifica', storia: 'Storia'};
const DOMANDE = {video: 'Che cosa succede?', foto: 'Che cosa vuoi vedere?', ritocco: 'Che cosa cambio?', storia: 'Che storia racconti?'};
const ESEMPI = {
  video: 'Un drago nero atterra sul tetto del castello e ruggisce, è notte e piove',
  foto: "Un vecchio bar con l'insegna «Da Mario», di sera, luce calda dalle finestre",
  ritocco: 'Metti sullo sfondo una spiaggia al tramonto',
  storia: 'Un piccolo robot trova un fiore in una fabbrica abbandonata e lo porta alla luce',
  mossa: 'Si gira verso di noi e sorride, il vento muove i capelli',
};
const RITOCCHI = ['Cambia lo sfondo: una città di notte', 'Trasformala in un cartone animato', 'Fai diventare inverno, con la neve',
  "Falla sembrare una foto degli anni '70", 'Togli gli oggetti sul tavolo', 'Metti il soggetto della prima foto nel luogo della seconda'];
const FORME = {orizzontale: ['Orizzontale', 16 / 9], verticale: ['Verticale', 9 / 16], quadrato: ['Quadrato', 1]};
const MOTORI = {veloce: ['Normale', 'video'], massima: ['Grande', 'massima'], sonoro: ["Con l'audio", 'sonoro']};
const PACCO = {video: 'video', foto: 'immagini', ritocco: 'ritocco', storia: 'video'};
const SOPRANNOMI = {camera: 'camera', effetto: 'effetti', stile: 'stili', luce: 'luci'};

export function cambia(nuovo, ridisegna = true) {
  Object.assign(m, nuovo);
  memoria.scrivi('modulo', m);
  if (ridisegna) disegna();
}

/** Riempie il modulo partendo da un lavoro gia' fatto o da una foto. Quello che si stava scrivendo resta, se il lavoro non ne ha uno suo. */
export function riprendi(l, modo) {
  const {idea, scene, quante_scene} = m;
  cambia({...VUOTO, idea: modo === 'storia' || l.foto && !l.idea ? '' : idea, scene, quante_scene,
    ...Object.fromEntries(Object.keys(VUOTO).filter(k => l[k] != null).map(k => [k, l[k]])), modo, ...(l.tipo === 'video' && {intera: !!l.intera}),
    ...(l.scene && {scene: l.scene.map(s => typeof s === 'string' ? {idea: s} : {idea: s.idea, camera: s.camera, effetto: s.effetto}), stesso: !!l.stesso})});
}

const nomeDi = (genere, id) => tutto.opzioni[SOPRANNOMI[genere]].find(x => x.id === id)?.nome;

// ------------------------------------------------------------ fogli di scelta

function foglioPreset(genere, scelto, prendi) {
  const titoli = {camera: 'Come si muove la camera', effetto: 'Effetto speciale', stile: 'Stile', luce: 'Luce'};
  const elenco = tutto.opzioni[SOPRANNOMI[genere]];
  const base = {camera: 'Automatica', effetto: 'Nessuno', stile: null, luce: null}[genere];
  const tessere = elenco.map(x => h('button', {
    class: 'tessera', 'aria-pressed': String((scelto || elenco[0].id) === x.id && (!base || !!scelto)),
    onclick: () => { chiudi(); prendi(x.id); },
  }, h('span', {class: `quadro ${genere === 'camera' ? 'mossa m-' + x.id : ''}`},
    immagine(genere === 'camera' ? 'camera' : `${genere}_${x.id}`), difficile(x) ? h('span', {class: 'forse'}, x.esito === 0 ? 'raro' : 'a volte') : null),
  h('span', {}, x.nome, x.info ? h('small', {}, x.info) : null)));
  if (base) {
    tessere.unshift(h('button', {class: 'tessera', 'aria-pressed': String(!scelto), onclick: () => { chiudi(); prendi(''); }},
      h('span', {class: 'quadro'}, icona(genere === 'camera' ? 'anima' : 'chiudi')), h('span', {}, base,
        h('small', {}, genere === 'camera' ? 'Decide in base alla scena' : 'Solo quello che scrivi'))));
  }
  const nota = ['camera', 'effetto'].includes(genere) && h('p', {class: 'nota'}, '«A volte» e «raro» vuol dire che non riesce sempre: se il video non ti piace, aprilo e tocca «Rifai diverso».',
    m.foto && m.modo === 'video' ? ' Il video parte dalla tua foto così com’è: i movimenti che vogliono un’altra inquadratura riescono meno.' : '');
  const chiudi = foglio(titoli[genere], nota, h('div', {class: 'griglia'}, tessere));
}

const speciale = id => m.motore === 'massima' && tutto.opzioni.speciali.includes(id);
const difficile = x => x.esito != null && !speciale(x.id) && (x.esito < 2 || x.vista && m.foto && m.modo === 'video');

function foglioSuoni() {
  const voce = (id, nome, info) => h('button', {class: 'secondo', 'aria-pressed': String(m.suono === id),
    onclick: () => { chiudi(); cambia({suono: id}); }}, m.suono === id ? icona('spunta') : null, nome, info);
  const chiudi = foglio('Suoni e musica',
    h('div', {class: 'gruppo'}, voce('', 'Muto'), voce('auto', 'Suoni della scena')),
    h('h3', {}, 'Rumori'), h('div', {class: 'gruppo'}, tutto.opzioni.suoni.map(s => voce(s.id, s.nome))),
    h('h3', {}, 'Musica'), h('div', {class: 'gruppo'}, tutto.opzioni.musiche.map(s => voce(s.id, s.nome))),
    h('p', {class: 'nota'}, 'Non crea voci che parlano.'));
}

export function nomeSuono(id) {
  if (!id) return 'Muto';
  if (id === 'auto') return 'Suoni della scena';
  return [...tutto.opzioni.suoni, ...tutto.opzioni.musiche].find(s => s.id === id)?.nome || id;
}

// ------------------------------------------------------------ pezzi del modulo

function posto(titolo, foto, prendi, grande = false) {
  if (foto) {
    return h('div', {class: 'posto pieno' + (grande ? ' grande' : '')}, h('img', {src: '/file/' + foto, alt: titolo}),
      h('em', {}, titolo), h('button', {class: 'via', type: 'button', 'aria-label': `Togli: ${titolo}`, onclick: () => prendi(null)}, icona('chiudi')));
  }
  const file = h('input', {type: 'file', accept: 'image/jpeg,image/png,image/webp', class: 'solo-voce', 'aria-label': titolo});
  const casella = h('label', {class: 'posto' + (grande ? ' grande' : '')}, icona('foto'), h('span', {}, titolo), file);
  file.addEventListener('change', async () => {
    if (!file.files[0]) return;
    casella.classList.add('attesa');
    arrivano++;
    aggiornaBottone();
    try {
      prendi(await api('carica', file.files[0]).finally(() => arrivano--));
    } catch (e) {
      casella.classList.remove('attesa');
      aggiornaBottone();
      avviso(e instanceof Errore ? e.message : 'Questa foto non si apre.', true);
    }
  });
  return casella;
}

function posti() {
  if (m.modo === 'ritocco') {
    const altre = m.altre.map((f, i) => posto(`${i + 2}ª foto`, f, () => cambia({altre: m.altre.filter((_, n) => n !== i)})));
    return h('div', {class: 'posti'}, posto(m.foto ? '1ª foto' : 'Scegli la foto da modificare', m.foto, r => cambia({foto: r?.foto || null, intera: true}), !m.foto),
      m.foto && altre, m.foto && m.altre.length < 2 && posto("Aggiungi un'altra foto", null, r => cambia({altre: [...m.altre, r.foto]})));
  }
  if (m.modo === 'video') {
    return h('div', {class: 'posti'},
      posto(m.foto ? 'Inizio' : 'Parti da una foto', m.foto, r => cambia(r ? {foto: r.foto, formato: r.formato, intera: true, pronta: ''} : {foto: null, foto_fine: null})),
      m.foto && m.motore === 'massima' && tutto.pronti.massima && posto(m.foto_fine ? 'Fine' : 'Foto finale (se vuoi)', m.foto_fine, r => cambia({foto_fine: r?.foto || null})));
  }
  return null;
}

function idee() {
  return h('div', {class: 'idee', role: 'group', 'aria-label': 'Idee pronte'}, tutto.opzioni.idee.map(i => h('button', {
    class: 'idea', onclick: () => cambia({idea: i.idea, pronta: i.id, formato: i.formato, camera: i.camera, effetto: i.effetto, stile: i.stile, luce: '', foto: null, foto_fine: null}),
  }, immagine('idea_' + i.id), h('span', {}, i.titolo))));
}

function scelta(genere, etichetta, vuota) {
  const id = m[genere];
  const nome = id ? nomeDi(genere, id) : vuota;
  const quadro = genere === 'camera' ? (id ? immagine('camera') : icona('anima')) : id ? immagine(`${genere}_${id}`) : icona(genere === 'effetto' ? 'crea' : 'foto');
  return h('button', {class: 'scelta' + (id ? ' attiva' : ''), onclick: () => foglioPreset(genere, id, x => cambia({[genere]: x}))},
    h('span', {class: `quadro ${genere === 'camera' && id ? 'mossa m-' + id : ''}`}, quadro), h('span', {}, h('small', {}, etichetta), h('b', {}, nome)));
}

function segmenti(etichetta, valori, attuale, prendi) {
  return h('div', {role: 'group', 'aria-label': etichetta}, h('span', {class: 't'}, etichetta), h('div', {class: 'segmenti'},
    Object.entries(valori).map(([v, nome]) => h('button', {'aria-pressed': String(attuale === v), onclick: () => prendi(v)}, nome))));
}

function forme() {
  const foto = m.modo === 'video' && m.foto, intera = foto && m.intera; // con una foto il video puo' avere la sua forma
  const lunga = h('p', {class: 'nota', hidden: true}, 'Questa foto è molto lunga: nel video resta la parte centrale.'); // il motore arriva al doppio di un lato
  return h('div', {role: 'group', 'aria-label': 'Formato'}, h('span', {class: 't'}, 'Formato'), h('div', {class: 'forme'},
    foto && h('button', {'aria-pressed': String(!!intera), onclick: () => cambia({intera: true})}, h('img', {src: '/file/' + foto, alt: '', onload: ({target: {naturalWidth: w, naturalHeight: a}}) => { lunga.hidden = !intera || Math.max(w / a, a / w) < 2.2; }}), 'La foto intera'),
    Object.entries(FORME).map(([v, [nome, r]]) => h('button', {'aria-pressed': String(!intera && m.formato === v), onclick: () => cambia({formato: v, intera: false})},
      h('i', {stile: {'aspect-ratio': r, height: r > 1 ? '18px' : '24px'}}), nome))), lunga);
}

export function levetta(titolo, info, attiva, cambiaLa, spenta = false) {
  return h('button', {class: 'levetta', role: 'switch', 'aria-checked': String(!!attiva), disabled: spenta, onclick: () => cambiaLa(!attiva)},
    h('span', {}, titolo, info ? h('small', {}, info) : null), h('span', {class: 'leva'}));
}

function motori() {
  const presenti = Object.entries(MOTORI).filter(([v, [, p]]) => v === 'veloce' || tutto.pronti[p]);
  if (presenti.length < 2) return null;
  return segmenti('Motore', Object.fromEntries(presenti.map(([v, [n]]) => [v, n])), m.motore, v => cambia({motore: v, ...(v !== 'massima' && {foto_fine: null}), ...(v === 'sonoro' && {suono: ''})}));
}

function finiture() {
  const suoni = tutto.pronti.suoni && m.motore !== 'sonoro';
  return h('div', {class: 'righe'},
    suoni && h('button', {class: 'scelta' + (m.suono ? ' attiva' : ''), onclick: foglioSuoni}, h('span', {class: 'quadro'}, icona('nota')),
      h('span', {}, h('small', {}, 'Suoni e musica'), h('b', {}, nomeSuono(m.suono)))),
    levetta('Porta subito in 4K', 'Ci vuole di più. Puoi farlo anche dopo, solo sui video che ti piacciono.', m.quattrok, v => cambia({quattrok: v})));
}

function scene() {
  const nuova = (i, s) => cambia({scene: m.scene.map((x, n) => n === i ? {...x, ...s} : x)});
  const sposta = (i, d) => { const s = [...m.scene]; [s[i], s[i + d]] = [s[i + d], s[i]]; cambia({scene: s}); };
  return h('div', {class: 'righe'}, m.scene.map((s, i) => h('div', {class: 'scena'},
    h('header', {}, h('span', {}, `Scena ${i + 1}`),
      i > 0 && h('button', {class: 'tondo', 'aria-label': `Sposta su la scena ${i + 1}`, onclick: () => sposta(i, -1)}, icona('su')),
      i < m.scene.length - 1 && h('button', {class: 'tondo', 'aria-label': `Sposta giù la scena ${i + 1}`, onclick: () => sposta(i, 1)}, icona('giu')),
      h('button', {class: 'tondo', 'aria-label': `Togli la scena ${i + 1}`, onclick: e => e.detail > 1 || cambia({scene: m.scene.filter((_, n) => n !== i)})}, icona('cestino'))),
    h('textarea', {'aria-label': `Testo della scena ${i + 1}`, maxlength: '1500', oninput: e => { m.scene[i].idea = e.target.value; cambia({}, false); aggiornaBottone(); }}, s.idea || ''),
    h('div', {class: 'gruppo'},
      h('button', {class: 'secondo', onclick: () => foglioPreset('camera', s.camera, x => nuova(i, {camera: x}))}, `Camera: ${s.camera ? nomeDi('camera', s.camera) : 'automatica'}`),
      h('button', {class: 'secondo', onclick: () => foglioPreset('effetto', s.effetto, x => nuova(i, {effetto: x}))}, `Effetto: ${s.effetto ? nomeDi('effetto', s.effetto) : 'nessuno'}`)))),
  m.scene.length < 8 && h('button', {class: 'secondo', onclick: () => cambia({scene: [...m.scene, {idea: ''}]})}, icona('piu'), 'Aggiungi una scena'));
}

// ------------------------------------------------------------ bottone

function richiesta() {
  const campi = {
    foto: ['idea', 'pronta', 'stile', 'luce', 'formato', 'quante'],
    ritocco: ['idea', 'foto', 'altre'],
    video: ['idea', 'pronta', 'foto', 'foto_fine', 'intera', 'camera', 'effetto', 'stile', 'luce', 'formato', 'secondi', 'motore', 'suono', 'quattrok'],
    storia: ['idea', 'scene', 'stile', 'luce', 'formato', 'secondi', 'motore', 'suono', 'quattrok', 'stesso', 'dissolvenza'],
  }[m.modo];
  const d = Object.fromEntries(campi.map(k => [k, m[k]]));
  if (m.modo === 'storia') d.stesso = m.stesso && !!tutto.pronti.ritocco;
  if (m.modo === 'video' && m.foto) d.stile = d.luce = ''; // la foto ha gia' il suo stile e la sua luce
  if (!tutto.pronti.suoni) d.suono = '';
  if (d.motore && !tutto.pronti[MOTORI[d.motore][1]]) d.motore = 'veloce';
  if (d.motore !== 'massima') delete d.foto_fine; // gli altri motori non sanno arrivare a una foto precisa
  return {tipo: m.modo, ...d};
}

/** Chiede al programma quanto ci vorra', un attimo dopo l'ultima modifica. */
let presto;
function stima() {
  const chiesto = JSON.stringify({...richiesta(), idea: 'una prova', scene: m.scene.filter(s => s.idea?.trim().length > 2).map(() => ({idea: 'una prova'})), n: tutto.lavori.filter(l => l.stato === 'fatto').length});
  if (stimato.chiesto !== chiesto) {
    stimato = {chiesto, secondi: null};
    clearTimeout(presto);
    presto = setTimeout(async () => {
      try {
        const r = await api('stima', JSON.parse(chiesto));
        if (stimato.chiesto === chiesto) { stimato.secondi = r.secondi; aggiornaBottone(); }
      } catch { /* senza stima il tasto funziona lo stesso */ }
    }, 350);
  }
  return stimato.secondi;
}

function statoBottone() {
  const pacco = PACCO[m.modo];
  if (!tutto.pronti.immagini && m.modo !== 'ritocco' || !tutto.pronti[pacco]) {
    const inArrivo = tutto.installazione.attiva && tutto.installazione.scelti?.includes(pacco);
    return {testo: inArrivo ? 'Si sta ancora scaricando' : `Serve il pacchetto «${{immagini: 'Immagini', video: 'Video', ritocco: 'Modifica foto'}[pacco]}»`,
      sotto: inArrivo ? 'Appena è pronto si accende da solo' : 'Si aggiunge da Impostazioni', no: true};
  }
  if (arrivano && ['video', 'ritocco'].includes(m.modo)) return {testo: 'Aspetto la foto…', sotto: '', no: true};
  const testo = {video: 'Crea il video', foto: m.quante === '1' ? "Crea l'immagine" : `Crea ${m.quante} immagini`, ritocco: 'Modifica la foto', storia: 'Crea la storia'}[m.modo];
  const manca = m.modo === 'ritocco' ? !m.foto || m.idea.trim().length < 3
    : m.modo === 'storia' ? m.scene.filter(s => s.idea?.trim().length > 2).length < 2 : m.idea.trim().length < 3 && !(m.modo === 'video' && m.foto);
  const s = !manca && stima();
  return {testo, sotto: s ? `Tempo previsto: ${durata(s)}` : '', no: manca};
}

export function aggiornaBottone() {
  const b = $('#crea .modulo .vai .primo'); // non quello della pagina di benvenuto, che sta nello stesso posto
  if (!b || b.dataset.occupato) return;
  const s = statoBottone();
  b.disabled = s.no;
  b.replaceChildren(s.testo, s.sotto ? h('small', {}, s.sotto) : '');
}

const invia = azione(async evento => {
  if (evento.detail > 1) return; // un doppio clic non deve creare due video
  const b = evento.currentTarget;
  b.dataset.occupato = '1';
  try {
    await api('crea', richiesta());
    avviso(tutto.attivo ? 'Aggiunto alla fila' : 'Si parte');
    document.dispatchEvent(new CustomEvent('creato'));
  } finally {
    delete b.dataset.occupato;
    setTimeout(aggiornaBottone);
  }
});

const dividi = azione(async () => {
  const [l] = await api('crea', {tipo: 'copione', idea: m.idea, quante: m.quante_scene});
  memoria.scrivi('copione', copione = l.id);
  disegna();
});

const attesaCopione = () => tutto.lavori.find(x => x.id === copione)?.stato === 'in coda' && tutto.attivo
  ? 'La divido appena finisce il lavoro in corso' : 'Sto dividendo la storia…';

/** Chiamata a ogni aggiornamento: quando il copione e' pronto riempie le scene. */
export function controllaCopione() {
  if (!copione) return;
  const l = tutto.lavori.find(x => x.id === copione), t = $('#dividi');
  if (l && !['fatto', 'errore', 'annullato'].includes(l.stato)) {
    if (t && t.textContent !== attesaCopione()) t.lastChild.textContent = attesaCopione();
    return;
  }
  const nuove = l?.stato === 'fatto' && {scene: l.scene.map(idea => ({idea}))}, scritte = m.scene.some(s => s.idea?.trim());
  // si aspetta: nel foglio aperto puo' esserci qualcosa di scritto, e a chi sta scrivendo la domanda si aprirebbe sotto le dita
  if (document.querySelector('dialog[open]') || nuove && scritte && Date.now() - scritto < 3000) return;
  memoria.scrivi('copione', copione = null);
  if (nuove && !scritte) cambia(nuove);
  else disegna();
  if (nuove && scritte) {
    conferma('Le scene nuove sono pronte', 'Le metto al posto di quelle che ci sono adesso?', 'Sostituisci', () => cambia(nuove));
    document.activeElement.blur(); // si apre da sola: a chi riprende a scrivere il primo spazio premerebbe la X e le scene andrebbero perse
  }
  if (l?.stato === 'errore') avviso(l.errore, true);
  if (l) api(`lavori/${l.id}/elimina`, {}).catch(() => {});
}

// ------------------------------------------------------------ disegno

/** Non c'e' niente da togliere: ne' un testo, ne' le scelte lasciate da un'idea pronta. */
const pulito = () => !['video', 'foto'].includes(m.modo) || !m.idea && !m.stile && !m.luce && (m.modo === 'foto' || !m.camera && !m.effetto);

export function disegna() {
  const dove = $('#crea');
  if (!tutto.opzioni || document.body.classList.contains('nuovo')) return dove.replaceChildren();
  const testo = h('textarea', {id: 'idea', maxlength: '1500', placeholder: `Es.: ${ESEMPI[m.modo === 'video' && m.foto ? 'mossa' : m.modo]}`,
    oninput: e => { cambia({idea: e.target.value, pronta: ''}, false); aggiornaBottone(); $('#idee-qui').hidden = !!m.idea || m.modo === 'storia'; $('#da-capo').hidden = pulito(); }}, m.idea);
  const storia = m.modo === 'storia';
  const riga = (...x) => h('div', {class: 'scelte'}, x);
  sulPosto(dove, () => dove.replaceChildren(
    h('div', {class: 'modi', role: 'group', 'aria-label': 'Che cosa vuoi creare'}, Object.entries(MODI).map(([v, nome]) =>
      h('button', {'aria-pressed': String(m.modo === v), onclick: () => cambia({modo: v})}, nome))),
    h('div', {class: 'modulo'},
      m.modo === 'ritocco' && posti(),
      h('div', {class: 'domanda'}, h('label', {for: 'idea'}, m.modo === 'video' && m.foto ? 'Come si muove la foto?' : DOMANDE[m.modo]), testo,
        h('button', {id: 'da-capo', class: 'secondo', hidden: pulito(), onclick: () => cambia({...VUOTO, modo: m.modo, scene: m.scene})}, 'Ricomincia da capo'),
        h('div', {id: 'idee-qui', hidden: !!m.idea || storia}, m.modo === 'ritocco'
          ? h('div', {class: 'gruppo'}, RITOCCHI.map(r => h('button', {class: 'secondo', onclick: () => cambia({idea: r})}, r))) : !(m.modo === 'video' && m.foto) && idee())),
      m.modo === 'video' && posti(),
      storia && h('div', {class: 'righe'},
        segmenti('Quante scene', {2: '2', 3: '3', 4: '4', 5: '5', 6: '6'}, m.quante_scene, v => cambia({quante_scene: v})),
        h('button', {id: 'dividi', class: 'secondo', disabled: !!copione || !tutto.pronti.immagini, onclick: dividi}, icona('crea'),
          copione ? attesaCopione() : m.scene.length ? 'Dividi di nuovo' : 'Dividi in scene'),
        m.scene.length ? null : h('p', {class: 'nota'}, "Il PC propone le scene e tu le correggi. Se preferisci, scrivile tu una per una.")),
      storia && scene(),
      m.modo === 'video' && riga(scelta('camera', 'Camera', 'Automatica'), scelta('effetto', 'Effetto', 'Nessuno'),
        !m.foto && scelta('stile', 'Stile', 'Naturale'), !m.foto && scelta('luce', 'Luce', 'Automatica')),
      (m.modo === 'foto' || storia) && riga(scelta('stile', 'Stile', 'Naturale'), scelta('luce', 'Luce', 'Automatica')),
      m.modo !== 'ritocco' && forme(),
      m.modo === 'foto' && segmenti('Quante', {1: '1', 2: '2', 4: '4'}, m.quante, v => cambia({quante: v})),
      (m.modo === 'video' || storia) && segmenti(storia ? 'Durata di ogni scena' : 'Durata', {3: '3 secondi', 5: '5 secondi'}, m.secondi, v => cambia({secondi: v})),
      (m.modo === 'video' || storia) && motori(),
      storia && tutto.pronti.ritocco && levetta('Stesso personaggio', 'Tiene il protagonista della prima scena in tutte le altre.', m.stesso, v => cambia({stesso: v})),
      storia && levetta('Dissolvenza', 'Una scena sfuma nella successiva.', m.dissolvenza, v => cambia({dissolvenza: v})),
      (m.modo === 'video' || storia) && finiture(),
      h('div', {class: 'vai'}, h('button', {class: 'primo', onclick: invia})))));
  aggiornaBottone();
}
