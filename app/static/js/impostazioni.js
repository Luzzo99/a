// Impostazioni, primo avvio e avanzamento dell'installazione.
import {$, h, icona, api, avviso, azione, conferma, sulPosto, durata, gb, tutto, PERSO} from './base.js';
import {levetta} from './crea.js';

let pc = null, scelti = null, visto = null; // visto: l'elenco del programma com'era l'ultima volta
const nuovi = new Set(); // spuntati qui e non ancora chiesti al programma
const elenco = () => tutto.installazione.scelti || [];
const aggiorna = () => document.dispatchEvent(new Event('aggiorna'));

export async function leggiPc(ora = false) {
  pc = await api('computer' + (ora ? '?ora' : ''));
  if (visto === null && !elenco().length) pc.pacchetti.filter(p => p.consigliato && !p.no).forEach(p => nuovi.add(p.id));
  visto ??= String(elenco());
  allinea();
  scelti = new Set([...pc.pacchetti.filter(p => p.serve || p.installato).map(p => p.id), ...elenco(), ...nuovi]);
  return pc;
}

/** L'installazione e' partita o cambiata, magari da un altro telefono o computer: quello che si era spuntato qui non vale piu'. */
function allinea() {
  if (visto === null || !tutto.installazione.attiva && visto === String(elenco())) return;
  nuovi.clear();
  visto = String(elenco());
}

/** Manda al programma una scelta fatta qui: la risposta dice gia' l'elenco nuovo, e le altre spunte restano. */
async function manda(cosa, d) {
  tutto.installazione = await api('installa/' + cosa, d);
  visto = String(elenco());
}

// ------------------------------------------------------------ controllo del PC

function controlli() {
  const r = (esito, titolo, ...testo) => h('li', {class: esito}, icona(esito === '' ? 'spunta' : 'attento'), h('span', {}, titolo, testo.map(t => typeof t === 'string' ? h('small', {}, t) : t)));
  const driver = () => [h('small', {}, 'Il driver è il programma che fa funzionare la scheda video. Nella pagina di NVIDIA scegli la tua scheda, scarica il file, aprilo e vai sempre avanti. Alla fine riavvia il PC, apri Studio Video e tocca «Ricontrolla».'),
    h('button', {class: 'secondo', onclick: azione(async () => { await api('driver', {}); avviso('La pagina si apre sul PC'); })}, 'Apri la pagina del driver sul PC')];
  const s = pc.scheda, serve = daScaricare() + (pc.componenti_gb || 0);
  return h('ul', {class: 'controlli'},
    s ? r(s.gb < 5.5 ? 'avvisa' : '', `${s.nome}, ${gb(s.gb)}`, s.gb < 5.5 ? 'Ha meno di 6 GB: funziona, ma più lenta e con video più piccoli.' : 'La scheda video va bene.')
      : r('male', 'Non trovo la scheda NVIDIA', 'Se è un portatile attacca la corrente e, nel programma della marca (per esempio Armoury Crate, Lenovo Vantage o MSI Center), togli la modalità «Eco» o «solo scheda integrata». Poi tocca «Ricontrolla». Se non basta, installa il driver NVIDIA.', ...driver()),
    s && (pc.driver_vecchio ? r('male', 'Il driver NVIDIA è vecchio', `Hai il ${s.driver}: serve il 580 o uno più recente.`, ...driver()) : r('', 'Driver NVIDIA aggiornato')),
    pc.ram < 13.5 ? r('avvisa', `${gb(Math.round(pc.ram))} di memoria`, 'È poca: chiudi gli altri programmi mentre crei.') : r('', `${gb(Math.round(pc.ram))} di memoria`),
    serve ? r(pc.disco < serve + margine() ? 'male' : '', `${gb(Math.round(pc.disco))} liberi sul disco`, `Ne servono circa ${Math.ceil(serve + margine())}` + (margine() ? `: ${Math.ceil(serve)} per il programma e un po’ di margine per Windows.` : ' per il programma.'),
      pc.disco < serve + margine() && 'Libera spazio, poi tocca «Ricontrolla».')
      : r(pc.disco < 10 ? 'avvisa' : '', `${gb(Math.round(pc.disco))} liberi sul disco`),
    pc.ssd === false && r('avvisa', 'Il disco è di quelli lenti', 'Funziona, ma aprire i motori richiede più tempo. Su un SSD va molto meglio.'),
    pc.batteria && r('avvisa', 'Il PC va a batteria', 'Attacca la corrente: a batteria la scheda video rallenta molto.'),
    pc.blocco_app && r('avvisa', 'È acceso il «Controllo intelligente delle app»', 'Windows potrebbe bloccare alcuni file. Se vedi un avviso di Windows, fai una foto e mandala nella chat prima di cambiare qualcosa.'));
}

const daScaricare = () => pc.pacchetti.filter(p => scelti.has(p.id)).reduce((t, p) => t + p.manca, 0);
const margine = () => daScaricare() ? pc.margine_gb : 0; // come fa il programma: per il solo motore non lo chiede

// ------------------------------------------------------------ pacchetti

function pacco(p, ridisegna) {
  const fermo = p.serve || !!p.no && !p.installato || tutto.installazione.attiva;
  const lascia = () => {
    for (const x of pc.pacchetti.filter(x => [x.id, x.vuole].includes(p.id))) for (const s of [scelti, nuovi]) s.delete(x.id);
    ridisegna();
  };
  const togli = async () => {
    await manda('togli', {pacchetto: p.id});
    await leggiPc(true);
    lascia();
    aggiorna();
  };
  const tocca = () => {
    if (scelti.has(p.id)) {
      if (!elenco().includes(p.id)) return lascia();
      // gia' chiesto ma non ancora arrivato: va detto al programma, se no lo cerca di nuovo a ogni accensione
      return conferma(`Rinuncio a «${p.nome}»?`, 'La parte già scaricata si cancella e libera spazio. Puoi riprenderlo quando vuoi.', 'Rinuncia',
        togli);
    }
    for (const id of [p.id, p.vuole].filter(Boolean)) for (const s of [scelti, nuovi]) s.add(id);
    ridisegna();
  };
  if (p.installato) {
    return h('div', {class: 'pacco'}, h('b', {}, p.nome), h('small', {}, p.info), h('span', {class: 'peso'}, 'Installato', !p.serve && h('button', {class: 'testo', onclick: () => conferma(`Tolgo «${p.nome}»?`,
      `Liberi ${gb(p.gb)}. Le tue creazioni restano, e puoi riscaricarlo quando vuoi.`, 'Togli', togli)}, 'Togli')));
  }
  return h('button', {class: 'pacco', role: 'checkbox', 'aria-checked': String(scelti.has(p.id)), disabled: fermo, onclick: tocca},
    h('b', {}, p.nome), h('small', {}, p.no || p.info), h('span', {class: 'peso'}, h('span', {class: 'casella'}, icona('spunta')), gb(p.gb)));
}

const installa = azione(async () => {
  await manda('avvia', {pacchetti: [...scelti]});
  nuovi.clear();
  avviso('Comincio a scaricare');
  aggiorna();
  window.scrollTo({top: 0});
});

/** «Riprendi» e «Riprova»: quello che c'era gia', piu' quello che si e' spuntato durante la pausa. */
const riprendi = azione(async () => {
  await manda('avvia', nuovi.size ? {pacchetti: [...elenco(), ...nuovi]} : {});
  nuovi.clear();
  aggiorna();
});

function bottoneInstalla(primo) {
  const n = daScaricare() + (pc.componenti_gb || 0);
  const male = !pc.scheda && tutto.opzioni.windows || pc.driver_vecchio || pc.disco < n + margine();
  if (tutto.installazione.attiva || !n && !primo) return null;
  return h('button', {class: primo ? 'primo' : 'secondo', disabled: male, onclick: installa}, 'Scarica e installa', primo ? h('small', {}, `${gb(Math.round(n))} in tutto, con pausa quando vuoi`) : ` (${gb(n)})`);
}

// ------------------------------------------------------------ primo avvio

export function benvenuto() {
  const dove = $('#crea'), ridisegna = () => sulPosto(dove, () => dove.replaceChildren(benvenuto()));
  if (!pc) {
    leggiPc().then(ridisegna).catch(e => { avviso(e.message, true); $('.benvenuto')?.remove(); }); // tolta: al prossimo giro si riprova
    return h('div', {class: 'benvenuto'}, h('h2', {}, 'Guardo com’è fatto il tuo PC…'));
  }
  return h('div', {class: 'benvenuto'},
    h('div', {class: 'righe'}, h('h2', {}, 'Video e immagini dal tuo PC, senza abbonamenti'),
      h('p', {class: 'nota'}, 'Prima devo scaricare i motori. Le immagini si possono usare subito dopo il primo pacchetto, mentre il resto continua ad arrivare.')),
    h('div', {class: 'righe'}, h('h3', {}, 'Il tuo PC'), controlli(), h('p', {}, h('button', {class: 'testo', onclick: azione(async () => { await leggiPc(true); ridisegna(); })}, 'Ricontrolla'))),
    h('div', {class: 'righe'}, h('h3', {}, 'Che cosa vuoi installare'), h('div', {class: 'pacchi'}, pc.pacchetti.map(p => pacco(p, ridisegna))),
      h('p', {class: 'nota'}, 'Quello che non prendi adesso lo aggiungi quando vuoi. Ti consiglio di provare prima il resto e poi, se il PC regge bene, il «Motore grande».')),
    h('div', {class: 'vai'}, bottoneInstalla(true)));
}

// ------------------------------------------------------------ avanzamento

/** Il programma non risponde piu': al posto dell'avanzamento, che sarebbe fermo a prima, si dice che cosa fare. */
export function perso() {
  const dove = $('#scarico');
  if (dove.dataset.tipo === 'perso') return;
  dove.hidden = false;
  dove.dataset.tipo = 'perso';
  dove.replaceChildren(h('b', {role: 'status'}, PERSO[0]), h('p', {class: 'nota'}, PERSO[1]));
}

export function scarico() {
  const s = tutto.installazione, dove = $('#scarico');
  allinea();
  dove.hidden = !(s.attiva || s.errore || s.da_riprendere);
  const tipo = dove.hidden ? '' : s.attiva ? 'attiva' : s.errore ? 'errore' : 'pausa';
  if (dove.dataset.tipo !== tipo) { // il tasto non si rifa' ogni secondo: si perderebbero i tocchi e il segno di chi usa la tastiera
    dove.dataset.tipo = tipo;
    dove.replaceChildren(...(tipo ? [h('div', {class: 'riga'}, h('b', {role: 'status'}),
      h('button', {class: 'secondo', onclick: tipo === 'attiva' ? azione(() => api('installa/pausa', {}).then(aggiorna)) : riprendi},
        tipo === 'attiva' && icona('pausa'), {attiva: 'Pausa', errore: 'Riprova', pausa: 'Riprendi'}[tipo])),
    h('div', {class: 'avanza', role: 'progressbar', 'aria-label': 'Installazione'}, h('i')),
    h('p', {class: tipo === 'errore' ? 'errore' : 'nota', role: tipo === 'errore' && 'alert'}), h('p', {class: 'nota'}, 'Le immagini funzionano già: provale mentre aspetti.')] : []));
  }
  if (!tipo) return;
  const scrivi = (e, testo) => { if (e.textContent !== testo) e.textContent = testo; };
  const [riga, barra, dice, intanto] = dove.children, q = s.attiva && s.totale ? s.fatti / s.totale : null;
  scrivi($('b', riga), {attiva: s.fase || 'Un momento', errore: 'L’installazione si è fermata', pausa: 'Installazione in pausa'}[tipo]);
  barra.hidden = q == null;
  barra.style.setProperty('--q', `${(q || 0) * 100}%`);
  barra.setAttribute('aria-valuenow', Math.round((q || 0) * 100));
  scrivi(dice, tipo === 'errore' ? s.errore : tipo === 'pausa' ? 'Riparte da dove era arrivata.' : s.avviso || (q != null
    ? [`${gb(s.fatti / 1e9)} di ${gb(s.totale / 1e9)}`, s.velocita && `${Math.round(s.velocita / 1e5) / 10} MB al secondo`.replace('.', ','), s.restano && `ancora ${durata(s.restano)}`].filter(Boolean).join(' · ')
    : 'Lascia acceso il PC: puoi usare altro nel frattempo.'));
  intanto.hidden = !(s.attiva && tutto.pronti.immagini && !tutto.pronti.video);
}

// ------------------------------------------------------------ impostazioni

function telefono() {
  const o = tutto.opzioni;
  if (!o.indirizzi.length) return h('p', {class: 'nota'}, 'Collega il PC al Wi-Fi di casa, poi riapri questa pagina.');
  const ip = o.indirizzi[0].match(/\/\/(.+):/)[1];
  return h('div', {class: 'righe pieno'},
    h('div', {class: 'telefono'}, o.dal_pc && h('img', {src: `/api/qr?i=${ip}`, alt: 'Codice QR da inquadrare con l’iPhone', width: 190, height: 190}),
      h('ol', {}, h('li', {}, 'iPhone e PC sulla stessa rete Wi-Fi, con Studio Video aperto sul PC.'), o.dal_pc && o.windows && h('li', {}, 'Tocca «Permetti all’iPhone» qui sotto e rispondi Sì a Windows. Basta una volta.'),
        o.dal_pc ? h('li', {}, 'Inquadra il codice con la fotocamera.') : h('li', {}, 'Sei già collegato.'),
        h('li', {}, 'In Safari tocca Condividi, poi «Aggiungi alla schermata Home». Così diventa un’app.'))),
    o.dal_pc && o.windows && h('p', {}, h('button', {class: 'secondo', onclick: azione(async () => { avviso('Guarda se Windows chiede il permesso'); await api('telefono', {}); avviso('Fatto: ora inquadra il codice'); })}, icona('telefono'), 'Permetti all’iPhone')),
    h('p', {class: 'nota'}, 'Se un giorno l’icona sull’iPhone non si apre più e sul PC Studio Video è aperto, il PC può aver cambiato indirizzo: inquadra di nuovo il codice, aggiungi la nuova icona e togli quella vecchia.'),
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

/** rileggi: a ogni ingresso, perche' nel frattempo l'installazione puo' essere finita o l'indirizzo del PC cambiato. */
export async function disegna(rileggi = false) {
  const dove = $('#impostazioni');
  if (!pc) dove.replaceChildren(h('p', {class: 'nota'}, 'Un momento…'));
  if (!pc || rileggi === true) [tutto.opzioni] = await Promise.all([api('opzioni'), leggiPc()]);
  const o = tutto.opzioni, sezione = (titolo, ...x) => h('section', {class: 'sezione'}, h('h2', {}, titolo), x);
  const attesa = document.body.classList.contains('nuovo'); // i pacchetti sono gia' nella pagina di benvenuto
  sulPosto(dove, () => dove.replaceChildren(...[
    sezione(o.dal_pc ? 'Usalo dall’iPhone' : 'iPhone', telefono()),
    !attesa && sezione('Pacchetti', h('p', {class: 'nota'}, `Sul disco occupano ${gb(pc.modelli_gb)}.` + (tutto.installazione.attiva ? ' Per cambiare la scelta metti prima in pausa.' : '')), h('div', {class: 'pacchi'}, pc.pacchetti.map(p => pacco(p, () => disegna()))), bottoneInstalla(false)),
    sezione('Il tuo PC', controlli(), pc.ora && h('p', {class: 'nota'}, `Scheda video adesso: ${pc.ora.gradi} gradi, al lavoro per il ${pc.ora.lavoro}%.`),
      h('button', {class: 'secondo', onclick: azione(async () => { await leggiPc(true); disegna(); })}, 'Ricontrolla')),
    sezione('Come lavora', levetta('Arricchisci le mie idee', 'Il PC traduce in inglese e aggiunge i dettagli che aiutano il motore. Se lo spegni usa le tue parole così come sono.', o.traduci,
      azione2(v => api('imposta', {traduci: v ? 'si' : 'no'}).then(() => { tutto.opzioni.traduci = v; disegna(); }))),
    tutto.pronti.quattrok && levetta('4K con dettagli nuovi', 'Più bello ma più lento. Se lo spegni il 4K usa il metodo semplice.', o.metodo_4k !== 'classico',
      azione2(v => api('imposta', {metodo_4k: v ? 'auto' : 'classico'}).then(() => { tutto.opzioni.metodo_4k = v ? 'auto' : 'classico'; disegna(); })))),
    sezione('Aiuto', h('p', {class: 'nota'}, 'Se qualcosa non va, scarica il rapporto e mandamelo in chat: contiene solo dati tecnici, senza le tue idee né le tue immagini.'), h('div', {class: 'gruppo'},
      h('a', {class: 'secondo', href: '/api/rapporto?scarica', download: 'rapporto-studio-video.txt'}, icona('scarica'), 'Rapporto per l’assistenza'),
      h('button', {class: 'secondo', onclick: () => conferma('Controllo e riparo?', 'Serve internet: scarico di nuovo il motore (circa 2 GB) e ricontrollo tutti i file. Può volerci mezz’ora e intanto non puoi creare. Le creazioni non si toccano.', 'Ripara', async () => { await api('installa/ripara', {}); aggiorna(); window.scrollTo({top: 0}); })}, 'Controlla e ripara'),
      h('button', {class: 'secondo', onclick: aggiornamenti}, 'Cerca aggiornamenti'))),
    sezione('Programma', h('div', {class: 'gruppo'}, o.dal_pc && o.windows && h('button', {class: 'secondo', onclick: azione(() => api('cartella', {}))}, 'Apri la cartella delle creazioni'),
      h('button', {class: 'secondo', onclick: azione(async () => { await api('riavvia', {}); avviso('Riavvio: la pagina torna da sola'); })}, 'Riavvia il programma'),
      h('button', {class: 'secondo', onclick: () => conferma('Spengo il programma?', 'Per riaccenderlo serve aprire Studio Video dal PC.', 'Spegni', async () => { await api('spegni', {}); document.dispatchEvent(new Event('spento')); })}, 'Spegni il programma')),
    h('p', {class: 'nota'}, `Versione ${o.versione}`)),
  ].filter(Boolean)));
}

const azione2 = f => v => azione(() => f(v))();
