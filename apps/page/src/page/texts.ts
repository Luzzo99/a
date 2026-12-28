/** The few words of the page before the app, which has its own. */
const it = {
  preparing: 'Preparo tutto in questo browser. La prima volta può servire un minuto.',
  progress: 'Preparazione',
  elsewhere: 'JARVIS è aperto in un’altra finestra.',
  here: 'Usa qui',
  closeOther: 'JARVIS è aperto in un’altra finestra. Chiudi quella, e questa continuerà da sola.',
  forgetful:
    'Questo browser non permette di conservare i dati: quando chiudi la pagina, quello che hai fatto si perde.',
  unsaved:
    'Questo browser non riesce più a salvare: forse lo spazio è finito. Puoi continuare, ma quello che fai da adesso si perde quando chiudi la pagina.',
  goOn: 'Continua',
  failed:
    'JARVIS non è riuscito ad aprirsi. Controlla la connessione e riprova. Se succede ancora, puoi ricominciare da capo.',
  retry: 'Riprova',
  restart: 'Ricomincia da capo',
  restartSure:
    'Verrà cancellato per sempre tutto quello che hai fatto qui: conversazioni, ricordi, documenti, obiettivi e promemoria.',
  restartNow: 'Cancella e ricomincia',
  cancel: 'Annulla',
};

const en: typeof it = {
  preparing: 'Getting everything ready in this browser. The first time it can take a minute.',
  progress: 'Preparation',
  elsewhere: 'JARVIS is open in another window.',
  here: 'Use it here',
  closeOther:
    'JARVIS is open in another window. Close that one, and this one will go on by itself.',
  forgetful:
    'This browser does not allow the page to keep its data: when you close it, what you did is lost.',
  unsaved:
    'This browser can no longer save: it may have run out of space. You can go on, but what you do from now on is lost when you close the page.',
  goOn: 'Continue',
  failed:
    'JARVIS could not open. Check the connection and try again. If it happens again, you can start over.',
  retry: 'Try again',
  restart: 'Start over',
  restartSure:
    'Everything you did here will be deleted forever: conversations, memories, documents, goals and reminders.',
  restartNow: 'Delete and start over',
  cancel: 'Cancel',
};

export const texts = navigator.language.toLowerCase().startsWith('it') ? it : en;
