import type { Agenda, AgendaItem, Todo } from '@jarvis/types';
import { describe, expect, it } from 'vitest';
import { parseUserTime } from '../../src/core/time';
import { composeBriefing, type BriefingReader } from '../../src/orchestrator/briefing';

const ROME = 'Europe/Rome';
const iso = (text: string) => parseUserTime(text, ROME).toISOString();

const item = (title: string, start: string, end?: string, rest: Partial<AgendaItem> = {}) =>
  ({
    kind: end ? 'appointment' : 'reminder',
    id: title,
    day: start.slice(0, 10),
    title,
    notes: '',
    location: '',
    startsAt: iso(start),
    endsAt: end ? iso(end) : null,
    allDay: false,
    repeats: false,
    often: false,
    priority: null,
    link: null,
    overlaps: false,
    ...rest,
  }) satisfies AgendaItem;
const todo = (title: string) => ({ title }) as Todo;

const agenda = (
  today: AgendaItem[],
  tomorrow: AgendaItem[] = [],
  rest: Partial<Agenda> = {},
): Agenda => ({
  days: [
    { date: '2026-12-28', items: today },
    { date: '2026-12-29', items: tomorrow },
  ],
  late: [],
  missing: [],
  ...rest,
});
const reader = (time: string, rest: Partial<BriefingReader> = {}): BriefingReader => ({
  name: 'Luca',
  formal: false,
  locale: 'it',
  timezone: ROME,
  now: parseUserTime(`2026-12-28T${time}`, ROME),
  ...rest,
});

describe('the summary of the day', () => {
  const dentist = item('Dentista', '2026-12-28T09:30', '2026-12-28T10:30', {
    location: 'Via Roma 1',
  });
  const meeting = item('Riunione', '2026-12-28T11:00', '2026-12-28T12:00');

  it('says in the morning what the day holds, and how tomorrow begins', () => {
    const { date, title, text, short } = composeBriefing(
      agenda(
        [
          dentist,
          meeting,
          item('Chiama il medico', '2026-12-28T13:00'),
          item('Bolletta', '2026-12-28T18:00', undefined, { kind: 'todo' }),
        ],
        [item('Volo per Roma', '2026-12-29T01:00', '2026-12-29T03:00')],
        { late: [todo('Rinnovo patente')] },
      ),
      reader('07:30'),
    );
    expect({ date, title }).toEqual({ date: '2026-12-28', title: 'La tua giornata' });
    expect(text).toBe(
      "Buongiorno, Luca. Oggi è lunedì 28 dicembre. Oggi hai 2 impegni: alle 9:30 Dentista (Via Roma 1); alle 11 Riunione. Promemoria: alle 13 Chiama il medico. Da fare entro oggi: Bolletta. In ritardo: Rinnovo patente. Domani il primo impegno è all'una: Volo per Roma.",
    );
    expect(short).toBe(
      'Oggi: 2 impegni: alle 9:30 Dentista (Via Roma 1) · 1 attività in scadenza · 1 in ritardo',
    );
  });

  it('leaves out what is over, and tells the end of what has begun', () => {
    const { text } = composeBriefing(agenda([dentist, meeting]), reader('11:15'));
    expect(text).toContain('Oggi hai un impegno: fino alle 12 Riunione.');
    expect(text).not.toContain('Dentista');
  });

  it('looks at tomorrow in the evening', () => {
    const { date, title, text, short } = composeBriefing(
      agenda(
        [dentist, item('Cena', '2026-12-28T20:30', '2026-12-28T22:00')],
        [
          item('Ferie', '2026-12-29', '2026-12-30', { allDay: true }),
          item('Palestra', '2026-12-29T18:00', '2026-12-29T19:00'),
        ],
      ),
      reader('19:00'),
    );
    expect({ date, title }).toEqual({ date: '2026-12-29', title: 'La giornata di domani' });
    expect(text).toBe(
      'Buonasera, Luca. Per oggi ti restano: alle 20:30 Cena. Domani, martedì 29 dicembre, hai 2 impegni: tutto il giorno Ferie; alle 18 Palestra.',
    );
    expect(short).toBe('Domani: 2 impegni: tutto il giorno Ferie');
  });

  it('says when a day is free, and does not when something is late', () => {
    expect(composeBriefing(agenda([]), reader('15:00'))).toMatchObject({
      text: 'Buon pomeriggio, Luca. Oggi è lunedì 28 dicembre. Oggi non hai impegni né scadenze: la giornata è libera.',
      short: 'Oggi non hai impegni né scadenze.',
    });
    const busy = composeBriefing(agenda([], [], { late: [todo('Tasse')] }), reader('15:00'));
    expect(busy.text).toContain('Oggi non hai impegni. In ritardo: Tasse.');
  });

  it('points out what overlaps and what could not be read', () => {
    const { text } = composeBriefing(
      agenda(
        [
          { ...dentist, overlaps: true },
          item('Banca', '2026-12-28T10:00', '2026-12-28T10:45', { overlaps: true }),
        ],
        [],
        { missing: ['google'] },
      ),
      reader('08:00'),
    );
    expect(text).toContain('Attenzione, si sovrappongono: Dentista e Banca.');
    expect(text).toContain('Non sono riuscito a leggere Google Calendar');
  });

  it('counts the others when they are too many to be listened to', () => {
    const items = Array.from({ length: 9 }, (_, index) =>
      item(`Visita ${index + 1}`, `2026-12-28T${10 + index}:00`, `2026-12-28T${10 + index}:30`),
    );
    const { text } = composeBriefing(agenda(items), reader('08:00'));
    expect(text).toContain('Oggi hai 9 impegni: alle 10 Visita 1;');
    expect(text).toContain('alle 15 Visita 6; e altri 3.');
  });

  it('is polite with who prefers it', () => {
    const sir = { name: 'signore', formal: true };
    const morning = composeBriefing(agenda([dentist, meeting]), reader('08:00', sir));
    expect(morning.title).toBe('La sua giornata');
    expect(morning.text).toMatch(/^Buongiorno, signore\. .* Oggi ha 2 impegni: /);
    expect(composeBriefing(agenda([]), reader('15:00', sir)).text).toContain(
      'Oggi non ha impegni né scadenze',
    );
    const dinner = item('Cena', '2026-12-28T20:30', '2026-12-28T22:00');
    const gym = item('Palestra', '2026-12-29T18:00', '2026-12-29T19:00');
    const evening = composeBriefing(agenda([dinner], [gym]), reader('19:00', sir));
    expect(evening.text).toMatch(/^Buonasera, signore\. Per oggi le restano: .* ha un impegno/);
  });

  it('speaks English too', () => {
    const { text, title } = composeBriefing(
      agenda([dentist, meeting], [item('Flight', '2026-12-29T13:05', '2026-12-29T15:00')]),
      reader('09:45', { locale: 'en' }),
    );
    expect(title).toBe('Your day');
    expect(text).toBe(
      'Good morning, Luca. Today is Monday 28 December. Today you have 2 engagements: until 10:30 am Dentista (Via Roma 1); at 11 am Riunione. Tomorrow the first engagement is at 1:05 pm: Flight.',
    );
  });
});
