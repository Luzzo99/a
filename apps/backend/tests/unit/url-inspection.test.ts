import { describe, expect, it } from 'vitest';
import { inspectUrl } from '../../src/tools/url-inspection';

describe('inspectUrl', () => {
  it.each([
    ['https://www.paypal.com/it/signin'],
    ['https://mail.google.com/mail/u/0/'],
    ['https://www.poste.it/prodotti'],
    ['https://it.wikipedia.org/wiki/Roma'],
    ['museo-egizio.it'],
  ])('finds nothing wrong with %s', (url) => {
    expect(inspectUrl(url)).toMatchObject({ verdict: 'nessun indizio', findings: [] });
  });

  it.each([
    ['https://paypal.com.verifica-conto.info/login', 'paypal'],
    ['https://paypa1-login.com', 'paypal'],
    ['https://poste-premi.example', 'poste'],
    ['https://google.com@truffa.example/accedi', 'truffa.example'],
    ['http://185.12.4.9/banca', 'indirizzo IP'],
    ['https://xn--80ak6aa92e.com', 'caratteri speciali'],
    ['javascript:alert(1)', 'schema'],
    ['http://', 'valido'],
  ])('is suspicious of %s', (url, reason) => {
    const { verdict, findings } = inspectUrl(url);
    expect(verdict).toBe('sospetto');
    expect(findings.join(' ').toLowerCase()).toContain(reason.toLowerCase());
  });

  it.each([
    ['https://bit.ly/3xYz', 'abbreviato'],
    ['http://negozio.example', 'cifrata'],
    ['https://offerte.xyz', '.xyz'],
    ['https://a.b.c.d.example.com', 'sottodomini'],
    ['https://esempio.it:8444', 'porta'],
  ])('suggests to check %s', (url, reason) => {
    const { verdict, findings } = inspectUrl(url);
    expect(verdict).toBe('da verificare');
    expect(findings.join(' ')).toContain(reason);
  });

  it('does not confuse ordinary words with a brand', () => {
    expect(inspectUrl('https://imposte-e-tasse.it').findings).toEqual([]);
    expect(inspectUrl('https://applefritter.recipes').findings).toEqual([]);
  });
});
