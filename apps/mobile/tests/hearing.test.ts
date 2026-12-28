import {
  asksForSilence,
  endingWithName,
  interrupts,
  isCalling,
  restAfter,
  saysNothing,
  withoutEcho,
} from '@/services/voice/hearing';

const SAID =
  'Domani a Torino piove tutto il giorno. Ti conviene prendere l’ombrello, perché la sera farà anche freddo.';

describe('what a microphone hears while JARVIS speaks', () => {
  it('is taken away when it is JARVIS', () => {
    for (const heard of [
      'domani a Torino piove tutto il giorno',
      'Piove',
      'a Torino piove tutto il giorno ti conviene prendere lombrello perche la sera',
      'domani a Torino piove tutto giorno ti conviene',
      'domani a Turino piove molto tutto il giorno',
      '',
    ]) {
      expect(withoutEcho(heard, SAID)).toBe('');
      expect(interrupts(heard, SAID)).toBe(false);
    }
  });

  it('stays when it is somebody who talks over him', () => {
    expect(withoutEcho('piove tutto il giorno. Aspetta, e dopodomani?', SAID)).toBe(
      'Aspetta, e dopodomani?',
    );
    expect(withoutEcho('Aspetta domani a Torino piove tutto il giorno e a Roma', SAID)).toBe(
      'Aspetta e a Roma',
    );
    expect(interrupts('piove tutto il giorno e a Roma', SAID)).toBe(true);
    expect(interrupts('tutto il giorno basta', SAID)).toBe(true);
    // A cough, or a word misheard.
    expect(interrupts('piove tutto il giorno boh', SAID)).toBe(false);
  });

  it('does not take away words that are only alike', () => {
    expect(withoutEcho('E domani la sera posso uscire?', SAID)).toBe(
      'E domani la sera posso uscire?',
    );
    expect(withoutEcho('Che tempo fa a Torino', '')).toBe('Che tempo fa a Torino');
  });

  it('takes a time that nobody notices, even after a long answer', () => {
    const long = `${SAID} `.repeat(40);
    const start = performance.now();
    withoutEcho(`${long} e poi?`, long);
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});

describe('a sentence that ends with the name of JARVIS', () => {
  it('is ready to be sent', () => {
    expect(endingWithName('Che tempo fa domani, Jarvis?')).toBe('Che tempo fa domani');
    expect(endingWithName('che tempo fa domani Jarvis')).toBe('che tempo fa domani');
    expect(endingWithName('Ricordami il pane. Grazie Giarvis.')).toBe('Ricordami il pane. Grazie');
    expect(endingWithName('ciao jervis')).toBe('ciao');
    expect(endingWithName('dimmi l’ora gervis')).toBe('dimmi l’ora');
  });

  it('is not when the name only calls him, or is in the middle', () => {
    for (const heard of ['Jarvis', 'Ehi Jarvis', 'ok Jarvis', 'Senti, Jarvis,', '', '…'])
      expect(endingWithName(heard)).toBeNull();
    expect(endingWithName('Jarvis che tempo fa')).toBeNull();
    expect(endingWithName('Ho visto un nuovo servizio')).toBeNull();
  });

  it('is not when it talks about him', () => {
    for (const heard of [
      'Parlami di Jarvis',
      'Come si chiama il Jarvis',
      'Io e Jarvis',
      'Tell me about Jarvis',
    ]) {
      expect(endingWithName(heard)).toBeNull();
    }
    // With a sign between them, he is being called.
    expect(endingWithName('Ripeti da, Jarvis')).toBe('Ripeti da');
  });
});

describe('whose turn it is', () => {
  it('is not of JARVIS while a sentence misses something', () => {
    for (const heard of [
      'ricordami domani alle',
      'chiama il',
      'vorrei prenotare per',
      'alle nove e',
      'andiamo a Roma,',
      'pensavo ehm',
      'cioè',
      'e poi',
      'remind me to',
      'dimmi se',
    ]) {
      expect(restAfter(heard, false)).toBe(2_800);
      expect(restAfter(heard, true)).toBe(2_800);
    }
  });

  it('comes soon after a finished one, and sooner when he is called', () => {
    for (const heard of [
      'che ore sono',
      'sì',
      'no',
      'cos’è',
      'e dov’è',
      'perché',
      'vai più in là',
    ]) {
      expect(restAfter(heard, false)).toBe(1_400);
      expect(restAfter(heard, true)).toBe(700);
    }
    expect(restAfter('che ore sono Jarvis', false)).toBe(500);
  });

  it('tells an order to stop, a call and a doubt from a question', () => {
    for (const heard of [
      'basta',
      'Fermati, Jarvis.',
      'ok basta così grazie',
      'aspetta un attimo',
      'si fermi',
      'stop',
    ]) {
      expect(asksForSilence(heard)).toBe(true);
    }
    for (const heard of ['aspetta e a Roma', 'basta la farina per due', 'grazie', 'Jarvis', '']) {
      expect(asksForSilence(heard)).toBe(false);
    }
    for (const heard of ['Jarvis', 'Ehi, Jarvis!', 'ok giarvis'])
      expect(isCalling(heard)).toBe(true);
    for (const heard of ['', 'ehi', 'parlami di Jarvis']) expect(isCalling(heard)).toBe(false);
    for (const heard of ['', '…', 'ehm', 'mmh', 'uhm ehm', 'ah']) {
      expect(saysNothing(heard)).toBe(true);
    }
    for (const heard of ['e', 'no', 'ehm sì', 'hai']) expect(saysNothing(heard)).toBe(false);
  });
});
