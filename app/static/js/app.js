// Avvio della pagina e aggiornamento continuo.
import {$, h, api, avviso, conferma, chiudiToccandoFuori, tutto, PERSO} from './base.js';
import * as crea from './crea.js';
import * as galleria from './galleria.js';
import * as impostazioni from './impostazioni.js';

let vista = 'crea', spento = false, timer, chiesto = false, installato, mancate = 0;
let mancata = false; // Impostazioni non si e' aperta: la rete era caduta proprio allora

function vai(dove) {
  vista = dove;
  document.body.dataset.vista = dove;
  for (const b of document.querySelectorAll('.barra button')) {
    const qui = b.dataset.vai === dove || (dove === 'galleria' && b.dataset.vai === 'crea' && matchMedia('(min-width:1040px)').matches);
    qui ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  }
  window.scrollTo({top: 0});
  mancata = false;
  if (dove === 'impostazioni' && !spento) impostazioni.disegna(true).catch(e => { mancata = true; avviso(e.message, true); });
}

const nuovoPc = () => !tutto.pronti.immagini && !tutto.installazione.scelti?.length && !tutto.lavori.length;

function spia() {
  const s = $('#spia'), i = tutto.installazione, n = tutto.lavori.filter(l => ['in coda', 'in corso'].includes(l.stato)).length;
  const [c, testo] = spento ? ['', 'Spento'] : tutto.attivo ? ['lavora', tutto.attivo.passo || 'Sto creando'] : i.attiva ? ['attesa', 'Scarico'] : tutto.accende ? ['attesa', 'Si accende']
    : tutto.pronti.immagini ? ['pronto', 'Pronto'] : ['', 'Da installare'];
  s.dataset.c = c;
  if (s.textContent !== testo) s.textContent = testo;
  $('#contatore').hidden = !n;
  $('#contatore').textContent = n;
}

async function aggiorna() {
  clearTimeout(timer);
  try {
    const s = await api('stato?v=' + tutto.v, undefined, 12000);
    mancate = 0;
    // il programma e' ripartito, magari aggiornato: anche la pagina deve essere quella nuova
    if (tutto.avvio && tutto.avvio !== s.avvio) return location.reload();
    tutto.avvio = s.avvio;
    if (spento) return (timer = setTimeout(aggiorna, 4000));
    const pronti = JSON.stringify(s.pronti), prima = JSON.stringify(tutto.pronti);
    if (!tutto.opzioni || pronti !== prima) tutto.opzioni = await api('opzioni'); // prima di segnare «v»: se non arriva, al prossimo giro si riprende da capo
    Object.assign(tutto, {attivo: s.attivo, pronti: s.pronti, installazione: s.installazione, accende: s.si_accende, v: s.v});
    if (s.lavori) tutto.lavori = s.lavori;
    document.body.classList.toggle('nuovo', nuovoPc());
    if (nuovoPc()) {
      if (!$('.benvenuto')) $('#crea').replaceChildren(impostazioni.benvenuto());
    } else if (pronti !== prima || !$('#crea .modulo')) crea.disegna();
    if (s.lavori || pronti !== prima) galleria.disegna();
    const adesso = `${s.installazione.attiva} ${s.installazione.scelti}`; // cominciata, finita o cambiata, magari da un altro telefono
    if (vista === 'impostazioni' && (mancata || installato && installato !== adesso)) {
      mancata = false;
      impostazioni.leggiPc(true).then(() => impostazioni.disegna()).catch(() => (mancata = true));
    }
    installato = adesso;
    crea.controllaCopione();
    crea.aggiornaBottone();
    galleria.battito();
    impostazioni.scarico();
    spia();
    if (s.domanda_spento && !chiesto) {
      chiesto = true;
      conferma('Il PC si è spento da solo?', 'Stavo creando un video quando il PC si è chiuso. Se è successo da solo, uso un modo più prudente. Se lo hai spento tu, tocca No.', 'Sì, da solo',
        () => api('imposta?da_solo=1', {domanda_spento: 'no'}));
      $('#foglio').addEventListener('close', () => api('imposta', {domanda_spento: 'no'}).catch(() => {}), {once: true});
    }
  } catch (e) {
    $('#spia').dataset.c = '';
    if (!spento) $('#spia').textContent = entra.open ? 'Serve il PIN' : PERSO[0];
    if (e.perso && !spento && ++mancate > 1) impostazioni.perso(); // una risposta mancata puo' capitare
    if (!e.perso && !(e.message || '').startsWith('Scrivi il PIN')) console.error(e);
  }
  const attivo = tutto.attivo || tutto.installazione.attiva || tutto.accende || tutto.lavori.some(l => ['in coda', 'arrivo'].includes(l.stato));
  timer = setTimeout(aggiorna, document.hidden ? 15000 : attivo ? 1000 : 4000);
}

const entra = $('#entra');

for (const b of document.querySelectorAll('.barra button')) b.addEventListener('click', () => vai(b.dataset.vai));
for (const d of document.querySelectorAll('#foglio,#visore')) chiudiToccandoFuori(d);
document.addEventListener('visibilitychange', () => document.hidden || aggiorna());
document.addEventListener('aggiorna', aggiorna);
document.addEventListener('creato', () => { vai('galleria'); aggiorna(); });
document.addEventListener('vai', e => vai(e.detail));
document.addEventListener('spento', () => {
  spento = true;
  $('.barra').hidden = true;
  document.querySelector('main').replaceChildren(h('div', {class: 'vuoto'}, h('h2', {}, 'Programma spento'), h('p', {class: 'nota'}, 'Per riaccenderlo apri Studio Video dal PC: questa pagina torna da sola.')));
  spia();
});

entra.addEventListener('cancel', e => e.preventDefault());
document.addEventListener('serve-pin', () => { if (!entra.open) entra.showModal(); });
$('form', entra).addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await api('entra', {pin: $('#pin').value});
    entra.close();
    aggiorna();
  } catch (x) {
    $('#pin-errore').textContent = x.message;
    $('#pin').select();
  }
});

galleria.prepara();
vai('crea');
aggiorna();
