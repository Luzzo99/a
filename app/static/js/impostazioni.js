// Impostazioni, primo avvio e avanzamento dell'installazione.
import {$, h, icona, api, avviso, azione, conferma, durata, gb, tutto} from './base.js';
import {levetta} from './crea.js';

let pc = null, scelti = null;
const aggiorna = () => document.dispatchEvent(new Event('aggiorna'));

export async function leggiPc(ora = false) {
  pc = await api('computer' + (ora ? '?ora' : ''));
  if (!scelti) scelti = new Set(pc.pacchetti.filter(p => p.serve || p.installato || tutto.installazione.scelti?.includes(p.id) || (!tutto.installazione.scelti?.length && p.consigliato && !p.no)).map(p => p.id));
  return pc;
}

// ------------------------------------------------------------ controllo del PC

function controlli() {
  const r = (esito, titolo, testo) => h('li', {class: esito}, icona(esito === '' ? 'spunta' : 'attento'), h('span', {}, titolo, testo && h('small', {}, testo)));
  const s = pc.scheda, serve = daScaricare() + (pc.componenti_gb || 0);
  return h('ul', {class: 'controlli'},
    s ? r(s.gb < 5.5 ? 'avvisa' : '', `${s.nome}, ${gb(s.gb)}`, s.gb < 5.5 ? 'Ha meno di 6 GB: funziona, ma più lenta e con video più piccoli.' : 'La scheda video va bene.')
      : r('male', 'Non trovo la scheda NVIDIA', 'Installa il driver dal sito NVIDIA, riavvia il PC e tocca «Ricontrolla».'),
    s && (pc.driver_vecchio ? r('male', 'Il driver NVIDIA è vecchio', `Hai il ${s.driver}: serve il 580 o uno più recente. Aggiornalo con l'app NVIDIA e riavvia.`) : r('', 'Driver NVIDIA aggiornato')),
    pc.ram < 13.5 ? r('avvisa', `${gb(Math.round(pc.ram))} di memoria`, 'È poca: chiudi gli altri programmi mentre crei.') : r('', `${gb(Math.round(pc.ram))} di memoria`),
    serve ? r(pc.disco < serve + pc.margine_gb ? 'male' : '', `${gb(Math.round(pc.disco))} liberi sul disco`, `Ne servono circa ${Math.ceil(serve + pc.margine_gb)}: ${Math.ceil(serve)} per il programma e un po’ di margine per Windows.`)
      : r(pc.disco < 10 ? 'avvisa' : '', `${gb(Math.round(pc.disco))} liberi sul disco`),
    pc.ssd === false && r('avvisa', 'Il disco è di quelli lenti', 'Funziona, ma aprire i motori richiede più tempo. Su un SSD va molto meglio.'),
    pc.batteria && r('avvisa', 'Il PC va a batteria', 'Attacca la corrente: a batteria la scheda video rallenta molto.'),
    pc.blocco_app && r('avvisa', '«Smart App Control» è acceso', 'Windows potrebbe bloccare alcuni file. Se vedi un avviso di Windows, fai una foto e mandamela prima di cambiare qualcosa.'));
}

const daScaricare = () => pc.pacchetti.filter(p => scelti.has(p.id) && !p.installato).reduce((t, p) => t + Math.min(p.manca, p.gb), 0);

// ------------------------------------------------------------ pacchetti

function pacco(p, ridisegna) {
  const fermo = p.serve || !!p.no && !p.installato;
  const tocca = () => {
    if (scelti.has(p.id)) {
      scelti.delete(p.id);
      pc.pacchetti.filter(x => x.vuole === p.id).forEach(x => scelti.delete(x.id));
    } else {
      scelti.add(p.id);
      if (p.vuole) scelti.add(p.vuole);
    }
    ridisegna();
  };
  if (p.installato) {
    return h('div', {class: 'pacco'}, h('b', {}, p.nome), h('small', {}, p.info), h('span', {class: 'peso'}, 'Installato', !p.serve && h('button', {class: 'testo', onclick: () => conferma(`Tolgo «${p.nome}»?`,
      `Liberi ${gb(p.gb)}. Le tue creazioni restano, e puoi riscaricarlo quando vuoi.`, 'Togli', async () => { await api('installa/togli', {pacchetto: p.id}); scelti = null; await leggiPc(true); aggiorna(); disegna(); })}, 'Togli')));
  }
  return h('button', {class: 'pacco', role: 'checkbox', 'aria-checked': String(scelti.has(p.id)), disabled: fermo, onclick: tocca},
    h('b', {}, p.nome), h('small', {}, p.no || p.info), h('span', {class: 'peso'}, h('span', {class: 'casella'}, icona('spunta')), gb(p.gb)));
}

const installa = azione(async () => {
  await api('installa/avvia', {pacchetti: [...scelti]});
  avviso('Comincio a scaricare');
  aggiorna();
  window.scrollTo({top: 0});
});

function bottoneInstalla(primo) {
  const n = daScaricare() + (pc.componenti_gb || 0);
  const male = !pc.scheda && tutto.opzioni.windows || pc.driver_vecchio || pc.disco < n + pc.margine_gb;
  if (tutto.installazione.attiva || !n && !primo) return null;
  return h('button', {class: primo ? 'primo' : 'secondo', disabled: male, onclick: installa}, 'Scarica e installa', primo ? h('small', {}, `${gb(Math.round(n))} in tutto, con pausa quando vuoi`) : ` (${gb(n)})`);
}

// ------------------------------------------------------------ primo avvio

export function benvenuto() {
  const dove = $('#crea'), ridisegna = () => dove.replaceChildren(benvenuto());
  if (!pc) {
    leggiPc().then(ridisegna).catch(e => avviso(e.message, true));
    return h('div', {class: 'benvenuto'}, h('h2', {}, 'Guardo com’è fatto il tuo PC…'));
  }
  return h('div', {class: 'benvenuto'},
    h('div', {class: 'righe'}, h('h2', {}, 'Video e immagini dal tuo PC, senza abbonamenti'),
      h('p', {class: 'nota'}, 'Prima devo scaricare i motori. Le immagini si possono usare subito dopo il primo pacchetto, mentre il resto continua ad arrivare.')),
    h('div', {class: 'righe'}, h('h3', {}, 'Il tuo PC'), controlli(), h('p', {}, h('button', {class: 'testo', onclick: azione(async () => { await leggiPc(true); ridisegna(); })}, 'Ricontrolla'))),
    h('div', {class: 'righe'}, h('h3', {}, 'Che cosa vuoi installare'), h('div', {class: 'pacchi'}, pc.pacchetti.map(p => pacco(p, ridisegna))),
      h('p', {class: 'nota'}, 'Quello che non prendi adesso lo aggiungi quando vuoi. Ti consiglio di provare prima il resto e poi, se il PC regge bene, la «Massima qualità».')),
    h('div', {class: 'vai'}, bottoneInstalla(true)));
}

// ------------------------------------------------------------ avanzamento

export function scarico() {
  const s = tutto.installazione, dove = $('#scarico');
  dove.hidden = !(s.attiva || s.errore || s.da_riprendere);
  if (dove.hidden) return dove.replaceChildren();
  if (!s.attiva) {
    return dove.replaceChildren(h('div', {class: 'riga'}, h('b', {}, s.errore ? 'L’installazione si è fermata' : 'Installazione in pausa'),
      h('button', {class: 'secondo', onclick: azione(async () => { await api('installa/avvia', {}); aggiorna(); })}, s.errore ? 'Riprova' : 'Riprendi')),
    h('p', {class: s.errore ? 'errore' : 'nota'}, s.errore || 'Riparte da dove era arrivata.'));
  }
  const q = s.totale ? s.fatti / s.totale : null;
  dove.replaceChildren(h('div', {class: 'riga'}, h('b', {}, s.fase || 'Un momento'),
    h('button', {class: 'secondo', onclick: azione(async () => { await api('installa/pausa', {}); aggiorna(); })}, icona('pausa'), 'Pausa')),
  q != null && h('div', {class: 'avanza', role: 'progressbar', 'aria-label': 'Installazione', 'aria-valuenow': Math.round(q * 100), stile: {'--q': `${q * 100}%`}}, h('i')),
  h('p', {class: 'nota'}, s.avviso || (q != null ? [`${gb(s.fatti / 1e9)} di ${gb(s.totale / 1e9)}`, s.velocita && `${Math.round(s.velocita / 1e5) / 10} MB al secondo`.replace('.', ','), s.restano && `ancora ${durata(s.restano)}`].filter(Boolean).join(' · ')
    : 'Lascia acceso il PC: puoi usare altro nel frattempo.'),
  tutto.pronti.immagini && !tutto.pronti.video ? '. Le immagini funzionano già: provale mentre aspetti.' : ''));
}

// ------------------------------------------------------------ impostazioni

function telefono() {
  const o = tutto.opzioni;
  if (!o.indirizzi.length) return h('p', {class: 'nota'}, 'Collega il PC al Wi-Fi di casa, poi riapri questa pagina.');
  const ip = o.indirizzi[0].match(/\/\/(.+):/)[1];
  return h('div', {class: 'righe pieno'},
    h('div', {class: 'telefono'}, o.dal_pc && h('img', {src: `/api/qr?i=${ip}`, alt: 'Codice QR da inquadrare con l’iPhone', width: 190, height: 190}),
      h('ol', {}, h('li', {}, 'iPhone e PC sulla stessa rete Wi-Fi.'), o.dal_pc && o.windows && h('li', {}, 'Tocca «Permetti all’iPhone» qui sotto e rispondi Sì a Windows. Basta una volta.'),
        o.dal_pc ? h('li', {}, 'Inquadra il codice con la fotocamera.') : h('li', {}, 'Sei già collegato.'),
        h('li', {}, 'In Safari: Condividi, poi «Aggiungi alla schermata Home». Così diventa un’app.'))),
    o.dal_pc && o.windows && h('p', {}, h('button', {class: 'secondo', onclick: azione(async () => { avviso('Guarda se Windows chiede il permesso'); await api('telefono', {}); avviso('Fatto: ora inquadra il codice'); })}, icona('telefono'), 'Permetti all’iPhone')),
    h('p', {class: 'nota'}, 'Oppure scrivi in Safari ', o.indirizzi.map((x, i) => [i ? ' oppure ' : '', h('span', {class: 'link'}, x)]), ' e poi il PIN'),
    h('p', {class: 'codice'}, o.pin.replace(/(...)(...)/, '$1 $2')));
}

const aggiornamenti = azione(async () => {
  const r = await api('aggiorna');
  if (!r.disponibile) return avviso('Hai già l’ultima versione');
  conferma(`C’è la versione ${r.nuova}`, 'Si aggiorna in pochi secondi. Creazioni e motori restano al loro posto.', 'Aggiorna', async () => {
    await api('aggiorna', {});
    avviso('Aggiorno e riavvio: la pagina torna da sola');
  });
});

export async function disegna() {
  const dove = $('#impostazioni');
  if (!pc) {
    dove.replaceChildren(h('p', {class: 'nota'}, 'Un momento…'));
    await leggiPc();
  }
  const o = tutto.opzioni, sezione = (titolo, ...x) => h('section', {class: 'sezione'}, h('h2', {}, titolo), x);
  const attesa = !tutto.installazione.completo && !tutto.installazione.scelti?.length;
  dove.replaceChildren(
    sezione(o.dal_pc ? 'Usalo dall’iPhone' : 'iPhone', telefono()),
    !attesa && sezione('Pacchetti', h('p', {class: 'nota'}, `Sul disco occupano ${gb(pc.modelli_gb)}.`), h('div', {class: 'pacchi'}, pc.pacchetti.map(p => pacco(p, disegna))), bottoneInstalla(false)),
    sezione('Il tuo PC', controlli(), pc.ora && h('p', {class: 'nota'}, `Scheda video adesso: ${pc.ora.gradi} gradi, al lavoro per il ${pc.ora.lavoro}%.`),
      h('button', {class: 'secondo', onclick: azione(async () => { await leggiPc(true); disegna(); })}, 'Ricontrolla')),
    sezione('Come lavora', levetta('Arricchisci le mie idee', 'Il PC traduce in inglese e aggiunge i dettagli che aiutano il motore. Se lo spegni usa le tue parole così come sono.', o.traduci,
      azione2(v => api('imposta', {traduci: v ? 'si' : 'no'}).then(() => { o.traduci = v; disegna(); }))),
    tutto.pronti.quattrok && levetta('4K con dettagli nuovi', 'Più bello ma più lento. Se lo spegni il 4K usa il metodo semplice.', o.metodo_4k !== 'classico',
      azione2(v => api('imposta', {metodo_4k: v ? 'auto' : 'classico'}).then(() => { o.metodo_4k = v ? 'auto' : 'classico'; disegna(); })))),
    sezione('Aiuto', h('p', {class: 'nota'}, 'Se qualcosa non va, scarica il rapporto e mandamelo in chat: contiene solo dati tecnici, senza le tue idee né le tue immagini.'), h('div', {class: 'gruppo'},
      h('a', {class: 'secondo', href: '/api/rapporto?scarica', download: 'rapporto-studio-video.txt'}, icona('scarica'), 'Rapporto per l’assistenza'),
      h('button', {class: 'secondo', onclick: () => conferma('Controllo e riparo?', 'Ricontrolla i componenti e riscarica quello che manca o è rovinato. Le creazioni non si toccano.', 'Ripara', async () => { await api('installa/ripara', {}); aggiorna(); window.scrollTo({top: 0}); })}, 'Controlla e ripara'),
      h('button', {class: 'secondo', onclick: aggiornamenti}, 'Cerca aggiornamenti'))),
    sezione('Programma', h('div', {class: 'gruppo'}, o.dal_pc && o.windows && h('button', {class: 'secondo', onclick: azione(() => api('cartella', {}))}, 'Apri la cartella delle creazioni'),
      h('button', {class: 'secondo', onclick: azione(async () => { await api('riavvia', {}); avviso('Riavvio: la pagina torna da sola'); })}, 'Riavvia il programma'),
      h('button', {class: 'secondo', onclick: () => conferma('Spengo il programma?', 'Per riaccenderlo serve aprire Studio Video dal PC.', 'Spegni', async () => { await api('spegni', {}); document.dispatchEvent(new Event('spento')); })}, 'Spegni il programma')),
    h('p', {class: 'nota'}, `Versione ${o.versione}`)));
}

const azione2 = f => v => azione(() => f(v))();
export const pcLetto = () => pc;
