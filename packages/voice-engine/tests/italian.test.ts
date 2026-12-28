import { expect, it } from 'vitest';
import { cardinal } from '../src/words/italian.ts';
import { inWords } from '../src/words/index.ts';

const said = (text: string) => inWords(text, 'it');

it.each([
  ['0', 'zero'],
  ['21', 'ventuno'],
  ['23', 'ventitré'],
  ['28', 'ventotto'],
  ['100', 'cento'],
  ['101', 'centouno'],
  ['103', 'centotré'],
  ['108', 'centootto'],
  ['180', 'centottanta'],
  ['333', 'trecentotrentatré'],
  ['1000', 'mille'],
  ['1998', 'millenovecentonovantotto'],
  ['2027', 'duemilaventisette'],
  ['23000', 'ventitremila'],
  ['1234567', 'un milione duecentotrentaquattromilacinquecentosessantasette'],
  ['2000000', 'due milioni'],
  ['1000000000', 'un miliardo'],
  ['007', 'zero zero sette'],
])('counts to %s', (digits, words) => {
  expect(cardinal(digits)).toBe(words);
});

it.each([
  // Hours and days
  ['Il treno parte alle 9:30.', 'Il treno parte alle nove e trenta.'],
  [
    'L’appuntamento è alle 15.45 di giovedì.',
    'L’appuntamento è alle quindici e quarantacinque di giovedì.',
  ],
  ['Dalle 9:00 alle 13:05.', 'Dalle nove alle tredici e cinque.'],
  ['Riunione 9:30-10:30 in sala.', 'Riunione dalle nove e trenta alle dieci e trenta in sala.'],
  ['Dorma prima delle 0:00.', 'Dorma prima delle ventiquattro.'],
  ['È all’1:30, alle h 14.', 'È all’una e trenta, alle ore quattordici.'],
  ['Il 12/01/2027 scade la patente.', 'Il dodici gennaio duemilaventisette scade la patente.'],
  ['Scade il 1/3/27.', 'Scade il primo marzo duemilaventisette.'],
  ['Dal 2027-02-15 in poi.', 'Dal quindici febbraio duemilaventisette in poi.'],
  [
    'Arriva il 24/12, lunedì 28/12 riparte.',
    'Arriva il ventiquattro dicembre, lunedì ventotto dicembre riparte.',
  ],
  [
    'Il 1° gennaio, il 1 maggio e il 7 giugno.',
    'Il primo gennaio, il primo maggio e il sette giugno.',
  ],
  // Prices
  ['Il conto è di 12,50 €.', 'Il conto è di dodici euro e cinquanta.'],
  [
    'Costa € 1.299,00 invece di € 1.499.',
    'Costa milleduecentonovantanove euro invece di millequattrocentonovantanove euro.',
  ],
  [
    'Il caffè costa 1 €, la caramella 0,05€.',
    'Il caffè costa un euro, la caramella cinque centesimi.',
  ],
  ['Sono 9,99 €/mese, cioè $10.', 'Sono nove euro e novantanove al mese, cioè dieci dollari.'],
  ['Ha 3 euro e 2 biglietti.', 'Ha tre euro e due biglietti.'],
  [
    'Vale € 3,5 mln, ma ne chiede 4 milioni di euro.',
    'Vale tre virgola cinque milioni di euro, ma ne chiede quattro milioni di euro.',
  ],
  ['Ha perso -120,00 €.', 'Ha perso meno centoventi euro.'],
  // Measures
  ['Domani la massima sarà di 25 °C.', 'Domani la massima sarà di venticinque gradi.'],
  [
    'Sono 25° all’ombra e 1° in montagna.',
    'Sono venticinque gradi all’ombra e un grado in montagna.',
  ],
  ['Fuori ci sono -3 °C.', 'Fuori ci sono meno tre gradi.'],
  ['La distanza è di 3,5 km.', 'La distanza è di tre virgola cinque chilometri.'],
  ['Va a 130 km/h.', 'Va a centotrenta chilometri all’ora.'],
  [
    'Pesa 750 g, cioè 0,75 kg.',
    'Pesa settecentocinquanta grammi, cioè zero virgola settantacinque chili.',
  ],
  [
    'È una casa di 85 m² con 1 kW in più.',
    'È una casa di ottantacinque metri quadri con un chilowatt in più.',
  ],
  ['Il file è di 145 MB.', 'Il file è di centoquarantacinque mega.'],
  [
    'Il 48% degli utenti, il 3,5 % degli altri.',
    'Il quarantotto per cento degli utenti, il tre virgola cinque per cento degli altri.',
  ],
  ['È salito del +2,05%.', 'È salito del più due virgola zero cinque per cento.'],
  // Other numbers
  ['Ci sono 3 riunioni e 21 messaggi.', 'Ci sono tre riunioni e ventuno messaggi.'],
  ['Il totale è 1.234 abitanti.', 'Il totale è milleduecentotrentaquattro abitanti.'],
  ['Hai 1 riunione, 1 messaggio e 1 attività.', 'Hai una riunione, un messaggio e un’attività.'],
  ['Il binario 1 è vuoto.', 'Il binario uno è vuoto.'],
  [
    'Siamo al 2° posto, e la 3ª prova è finita.',
    'Siamo al secondo posto, e la terza prova è finita.',
  ],
  ['Il 23º piano.', 'Il ventitreesimo piano.'],
  ['Vedi il punto 4.2 a pag. 17.', 'Vedi il punto quattro punto due a pagina diciassette.'],
  ['Restano 10-15 minuti.', 'Restano dieci quindici minuti.'],
  ['Servono 2 × 4 = 8 pezzi.', 'Servono due per quattro uguale otto pezzi.'],
  [
    'Aperto 24/7, con 3/4 del serbatoio e 1/2 litro.',
    'Aperto ventiquattro su sette, con tre quarti del serbatoio e mezzo litro.',
  ],
  ['Il numero è 333 1234567.', 'Il numero è tre tre tre, uno due tre, quattro cinque sei sette.'],
  [
    'Chiami lo +39 011 1234567.',
    'Chiami lo più tre nove, zero uno uno, uno due tre, quattro cinque sei sette.',
  ],
  [
    'Metta 1 1/2 tazze d’acqua e ½ di farina.',
    'Metta uno e mezzo tazze d’acqua e mezzo di farina.',
  ],
  ['Il codice è 00421.', 'Il codice è zero zero quattro due uno.'],
  ['Offerta n. 3 e articolo #7.', 'Offerta numero tre e articolo numero sette.'],
  // Words
  [
    'Ha chiamato il dott. Rossi con la sig.ra Bianchi.',
    'Ha chiamato il dottor Rossi con la signora Bianchi.',
  ],
  ['Pane, latte, ecc. e altro.', 'Pane, latte, eccetera e altro.'],
  ['L’email è mario.verdi@rossi.it.', 'L’email è mario punto verdi chiocciola rossi punto it.'],
  [
    'Fonte: repubblica.it e https://www.ansa.it/sito/notizie.',
    'Fonte: repubblica punto it e ansa punto it.',
  ],
  ['Ho letto relazione-finale.pdf.', 'Ho letto relazione finale punto pi di effe.'],
  ['Il PC ha 16 GB di RAM e Windows 11.', 'Il pi ci ha sedici giga di RAM e Windows undici.'],
  [
    'Gate B12, foglio A4, rete 5G, in MP3.',
    'Gate bi dodici, foglio a quattro, rete cinque gi, in emme pi tre.',
  ],
  ['Lui e/o lei, sì/no, bar & cucina.', 'Lui e o lei, sì o no, bar e cucina.'],
  ['L’AI della NATO in TV.', 'L’a i della NATO in ti vu.'],
  // Lines
  ['Da comprare:\nlatte\n\npane, burro\nuova', 'Da comprare: latte. pane, burro. uova'],
  // Nothing to change
  ['Buongiorno, signore. Mi dica pure!', 'Buongiorno, signore. Mi dica pure!'],
])('says %s', (text, words) => {
  expect(said(text)).toBe(words);
});
