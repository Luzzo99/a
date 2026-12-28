import { describe, expect, it } from 'vitest';
import { addressKey, isKnownHome, kindOfSite, siteOf } from '../src';

describe('the kind of a site', () => {
  it.each([
    ['https://www.inps.it/it/it/pensioni.html', 'official'],
    ['https://www.salute.gov.it/portale', 'official'],
    ['https://comune.milano.it', 'official'],
    ['https://ec.europa.eu/eurostat', 'official'],
    ['https://www.who.int/news', 'official'],
    ['https://pubmed.ncbi.nlm.nih.gov/123', 'science'],
    ['https://www.nih.gov/health', 'official'],
    ['https://www.polimi.it/ricerca', 'science'],
    ['https://cs.stanford.edu/people', 'science'],
    ['https://it.wikipedia.org/wiki/Roma', 'reference'],
    ['https://docs.python.org/3/', 'documentation'],
    ['https://developer.mozilla.org/en-US/docs/Web', 'documentation'],
    ['https://support.apple.com/it-it/109', 'documentation'],
    ['https://www.ansa.it/sito/notizie', 'news'],
    ['https://www.bbc.co.uk/news', 'news'],
    ['https://www.amazon.it/dp/B0', 'shop'],
    ['https://www.amazon.co.uk/dp/B0', 'shop'],
    ['https://www.ebay.com/itm/1', 'shop'],
    ['https://www.unieuro.it/online', 'shop'],
    ['https://store.example.com/p/1', 'shop'],
    ['https://www.reddit.com/r/italy', 'community'],
    ['https://unix.stackexchange.com/questions/1', 'community'],
    ['https://forum.example.org/t/1', 'community'],
    ['https://docs.google.com/document/d/1', 'community'],
    ['https://www.panificiorossi.it', 'other'],
  ])('%s is %s', (url, kind) => {
    expect(kindOfSite(url)).toBe(kind);
  });

  it('does not take the word of who only looks like an institution', () => {
    for (const url of [
      'https://inps.it.pagamenti.com',
      'https://www-inps.it/accesso',
      'https://gov.it.example.net',
      'https://comune.sconosciuto.it',
      'https://unieuros.it',
      'https://edu.example.com',
      'https://example.com/inps.it',
      'https://inps.it@example.com/',
      'ftp://inps.it/file',
      'javascript:alert(1)//inps.it',
      'inps.it',
      '',
    ]) {
      expect(kindOfSite(url), url).toBe('other');
    }
  });

  it('comes with the name that people use', () => {
    expect(siteOf('https://www.ansa.it/a')).toBe('ansa.it');
    expect(siteOf('https://EN.wikipedia.org:443/wiki/Rome')).toBe('en.wikipedia.org');
    expect(siteOf('data:text/html,ciao')).toBe('');
  });
});

describe('addresses', () => {
  it('are the same when they lead to one page', () => {
    const key = addressKey('https://www.ansa.it/a/');
    expect(addressKey('http://ansa.it/a?utm_source=openai#commenti')).toBe(key);
    expect(addressKey('https://ansa.it/a?id=2')).not.toBe(key);
    expect(addressKey('https://ansa.it/b')).not.toBe(key);
    expect(addressKey('https://it.wikipedia.org/wiki/Libertà')).toBe(
      addressKey('https://it.wikipedia.org/wiki/Libert%C3%A0'),
    );
    expect(addressKey('mailto:a@b.it')).toBeNull();
  });

  it('of the first page of a known site need no proof', () => {
    for (const url of [
      'https://www.inps.it',
      'https://inps.it/',
      'https://www.amazon.it',
      'https://amazon.co.uk/',
      'https://wikipedia.org',
    ]) {
      expect(isKnownHome(url), url).toBe(true);
    }
    for (const url of [
      'https://www.inps.it/bonus',
      'https://servizi.inps.it',
      'https://amazon.xyz',
      'https://offerte.amazon.it',
      'https://panificiorossi.it',
      'inps.it',
    ]) {
      expect(isKnownHome(url), url).toBe(false);
    }
  });
});
