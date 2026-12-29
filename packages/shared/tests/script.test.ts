import { describe, expect, it } from 'vitest';
import { nextLine, spokenText } from '../src';

/** What is said of an answer that arrives a few characters at a time, and when it can be said. */
function follow(answer: string, step = 7) {
  const lines: { text: string; after: number }[] = [];
  let from = 0;
  for (let length = step; ; length += step) {
    const whole = length >= answer.length;
    for (;;) {
      const line = nextLine(answer.slice(0, length), from, whole);
      if (!line) break;
      lines.push({ text: line.text, after: Math.min(length, answer.length) });
      from = line.next;
    }
    if (whole) return lines;
  }
}
const words = (answer: string, step?: number) => follow(answer, step).map(({ text }) => text);

describe('what is said of an answer', () => {
  it('leaves out the signs that nobody would read', () => {
    expect(
      spokenText(
        '## Domani\n\nHai **due impegni**, uno alle _9:30_ e uno alle `15`.\n\n> Porta il ~~libro~~ quaderno\n\n1. Prima il medico\n2. [x] Poi la spesa 🛒\n   - pane → *latte*',
      ).split('\n'),
    ).toEqual([
      'Domani',
      'Hai due impegni, uno alle 9:30 e uno alle 15.',
      'Porta il libro quaderno',
      'Prima il medico',
      'Poi la spesa',
      'pane, latte',
    ]);
  });

  it('says the words of a link, and only the site of an address', () => {
    expect(
      spokenText(
        'Lo scrive il [Corriere](https://www.corriere.it/a_(b)?c=1 "titolo"). Vedi https://www.ansa.it/sito/x.html, <https://inps.it/a> e ![una foto](https://a.it/b.png).',
      ),
    ).toBe('Lo scrive il Corriere. Vedi ansa.it, inps.it e una foto.');
  });

  it('leaves to the eyes the tables, the drawings and the code', () => {
    const answer = `Ecco il confronto.

| Modello | Prezzo |
|---|---:|
| A | 10 |
| B | 20 |

Conviene il primo.
\`\`\`chart
{"type":"bar"}
\`\`\`
~~~js
// Non finisce qui.
\`\`\`
~~~
---
Vuoi il resto?`;
    const said = ['Ecco il confronto.', 'Conviene il primo.', 'Vuoi il resto?'];
    expect(words(answer)).toEqual(said);
    expect(words(answer, 1)).toEqual(said);
    expect(spokenText('Nome | Età\n--- | ---\nAnna | 30\nFine')).toBe('Fine');
    // A sign between two words is not a table.
    expect(words('Uscita A | Uscita B\nVai')).toEqual(['Uscita A, Uscita B', 'Vai']);
    expect(spokenText('```js\nlet a;')).toBe('');
  });

  it('keeps what only looks like formatting', () => {
    expect(
      spokenText('Il file nome_del_file.txt, 3 * 4, a &amp; b, \\*così\\*, [nota] <b>sì</b>.'),
    ).toBe('Il file nome_del_file.txt, 3 * 4, a & b, *così*, nota sì .');
  });
});

describe('the sentences of an answer being written', () => {
  it('can be said as soon as the next one begins', () => {
    const answer = 'Buongiorno a te. Oggi piove! Vuoi uscire? Porta l’ombrello';
    expect(follow(answer, 1)).toEqual([
      { text: 'Buongiorno a te.', after: 18 },
      { text: 'Oggi piove!', after: 30 },
      { text: 'Vuoi uscire?', after: 43 },
      { text: 'Porta l’ombrello', after: answer.length },
    ]);
    // Those that are there already are said together: between two of them the voice stops for longer.
    expect(words(answer, 1_000)).toEqual([answer]);
  });

  it('do not end where a full stop means something else', () => {
    for (const sentence of [
      'Costa 3.50 euro da S. Marco, dal dott. Rossi della Alfa S.p.A. Milano.',
      'Vedi l’art. 5, pag. 12, n. 3 e il cap. 4 (es. Torino).',
      'Ha detto: «Vieni!» e se n’è andato... forse.',
      'Mr. Smith arrives at 9 a.m. Eastern.',
    ]) {
      expect(words(`${sentence} Poi basta.`, 1)).toEqual([sentence, 'Poi basta.']);
    }
    expect(words('Ha detto di no. Peccato, ecc. Fine', 1)).toEqual([
      'Ha detto di no.',
      'Peccato, ecc.',
      'Fine',
    ]);
  });

  it('wait for what is not finished', () => {
    expect(nextLine('Leggi il [Corriere. Oggi](https://corr', 0, false)).toBeNull();
    expect(nextLine('Vedi https://www.corriere.it/abc', 0, false)).toBeNull();
    expect(nextLine('Prima riga | seconda', 0, false)).toBeNull();
    expect(nextLine('**', 0, false)).toBeNull();
    expect(nextLine('``', 0, false)).toBeNull();
    expect(nextLine('Tutto qui.', 0, false)).toBeNull();
    expect(nextLine('Tutto qui.', 0, true)?.text).toBe('Tutto qui.');
    expect(nextLine('', 0, true)).toBeNull();
    expect(nextLine('🎉 — …', 0, true)).toBeNull();
  });

  it('are divided where one would take breath when they are too long', () => {
    const long = `${'una parola dopo l’altra, '.repeat(12)}e poi basta.`;
    const lines = words(long, 5);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(220);
    for (const line of lines.slice(0, -1)) expect(line).toMatch(/,$/);
    expect(lines.join(' ')).toBe(long);
    // Without a comma, before one of the words that join what is said.
    const winding =
      'Ho guardato tutti i voli di domani mattina per Londra e ho trovato quello che costa meno';
    expect(nextLine(winding, 0, true, 80)?.text).toBe(
      'Ho guardato tutti i voli di domani mattina per Londra e ho trovato quello',
    );
    expect(nextLine(winding, 0, true, 60)?.text).toBe(
      'Ho guardato tutti i voli di domani mattina per Londra',
    );
    const unbroken = 'a'.repeat(500);
    expect(words(unbroken).join('')).toBe(unbroken);
  });

  it('are the same however the answer arrives', () => {
    const answer = `# Titolo

Ciao **Anna**. Ti ho trovato [due voli](https://a.it/x_(y)). Il primo parte alle 9.30!

- Andata: 80 €
- Ritorno: _90 €_

| a | b |
| - | - |
| 1 | 2 |

Che ne dici?`;
    const pieces = (step: number) => words(answer, step).join(' ');
    for (const step of [1, 2, 3, 5, 11, 40]) expect(pieces(step)).toBe(pieces(1_000));
    expect(pieces(1)).toBe(
      'Titolo Ciao Anna. Ti ho trovato due voli. Il primo parte alle 9.30! Andata: 80 € Ritorno: 90 € Che ne dici?',
    );
  });

  it('know where they are in the answer', () => {
    const answer = 'Ciao **Anna**, [guarda](https://a.it) qui. Fine.';
    const line = nextLine(answer, 0, true, 25)!;
    expect(line.text).toBe('Ciao Anna, guarda qui.');
    expect(line.at).toHaveLength(line.text.length);
    for (const word of ['Ciao', 'Anna', 'guarda', 'qui']) {
      expect(line.at[line.text.indexOf(word)]).toBe(answer.indexOf(word));
    }
    expect(answer.slice(line.next)).toBe('Fine.');
  });
});
