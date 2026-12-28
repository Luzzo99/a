import {
  anyOf,
  apply,
  EMAIL,
  END,
  FILE,
  inGroups,
  isSpelled,
  PHONE,
  SITE,
  type Rule,
} from './rules.ts';

const SMALL = `zero uno due tre quattro cinque sei sette otto nove dieci undici dodici tredici
  quattordici quindici sedici diciassette diciotto diciannove`.split(/\s+/);
const TENS = `_ _ venti trenta quaranta cinquanta sessanta settanta ottanta novanta`.split(' ');

function belowHundred(value: number): string {
  if (value < 20) return SMALL[value] as string;
  const tens = TENS[Math.floor(value / 10)] as string;
  const unit = value % 10;
  if (unit === 0) return tens;
  if (unit === 1 || unit === 8) return tens.slice(0, -1) + (SMALL[unit] as string);
  return tens + (unit === 3 ? 'tré' : (SMALL[unit] as string));
}

function belowThousand(value: number): string {
  const hundreds = Math.floor(value / 100);
  if (hundreds === 0) return belowHundred(value);
  const rest = value % 100;
  const start = `${hundreds === 1 ? '' : (SMALL[hundreds] as string)}cent`;
  if (rest === 0) return `${start}o`;
  if (rest === 3) return `${start}otré`;
  return start + (rest >= 80 && rest < 90 ? '' : 'o') + belowHundred(rest);
}

function belowMillion(value: number): string {
  const thousands = Math.floor(value / 1000);
  if (thousands === 0) return belowThousand(value);
  const rest = value % 1000;
  const start = thousands === 1 ? 'mille' : `${belowThousand(thousands).replace(/é$/, 'e')}mila`;
  if (rest === 0) return start;
  return start + (rest === 3 ? 'tré' : belowThousand(rest));
}

export function cardinal(digits: string): string {
  if (isSpelled(digits)) return [...digits].map((digit) => SMALL[Number(digit)]).join(' ');
  let rest = Number(digits);
  const parts: string[] = [];
  for (const [size, one, many] of [
    [1e9, 'un miliardo', 'miliardi'],
    [1e6, 'un milione', 'milioni'],
  ] as const) {
    const count = Math.floor(rest / size);
    if (count > 0) parts.push(count === 1 ? one : `${belowMillion(count)} ${many}`);
    rest %= size;
  }
  if (rest > 0 || parts.length === 0) parts.push(belowMillion(rest));
  return parts.join(' ');
}

/** What follows the comma: "05" is "zero cinque". */
function decimals(digits: string): string {
  if (digits.length > 3) return [...digits].map((digit) => SMALL[Number(digit)]).join(' ');
  const zeros = /^0*/.exec(digits)?.[0].length ?? 0;
  const rest = digits.slice(zeros);
  return [...Array<string>(zeros).fill('zero'), ...(rest ? [cardinal(rest)] : [])].join(' ');
}

const NUMBER = String.raw`\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?`;
const split = (value: string) => value.replace(/\./g, '').split(',');
function number(value: string): string {
  const [whole = '', part] = split(value);
  return part ? `${cardinal(whole)} virgola ${decimals(part)}` : cardinal(whole);
}

const ORDINALS = `_ prim second terz quart quint sest settim ottav non decim`.split(' ');
function ordinal(value: number, ending: 'o' | 'a'): string {
  const known = value > 0 && ORDINALS[value];
  if (known) return known + ending;
  const word = cardinal(String(value));
  const root = /tré$/.test(word)
    ? word.replace(/é$/, 'e')
    : /sei$/.test(word)
      ? word
      : word.slice(0, -1);
  return `${root}esim${ending}`;
}

const MONTHS = `gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre novembre
  dicembre`.split(/\s+/);
function date(day: string, month: string, year?: string): string {
  const parts = [Number(day) === 1 ? 'primo' : cardinal(String(Number(day)))];
  parts.push(MONTHS[Number(month) - 1] as string);
  if (year) {
    const value = Number(year);
    parts.push(cardinal(String(year.length > 2 ? value : value + (value < 70 ? 2000 : 1900))));
  }
  return parts.join(' ');
}

function time(hours: string, minutes: string): string {
  const [hour, minute] = [Number(hours), Number(minutes)];
  if (minute === 0)
    return hour === 0 ? 'ventiquattro' : hour === 1 ? 'una' : cardinal(String(hour));
  return `${hour === 1 ? 'una' : cardinal(String(hour))} e ${cardinal(String(minute))}`;
}

/** One of it, and more than one. The first word is the article: "un euro", "una tonnellata". */
const COINS: Record<string, readonly [one: string, many: string]> = {
  '€': ['un euro', 'euro'],
  EUR: ['un euro', 'euro'],
  euro: ['un euro', 'euro'],
  $: ['un dollaro', 'dollari'],
  USD: ['un dollaro', 'dollari'],
  '£': ['una sterlina', 'sterline'],
  GBP: ['una sterlina', 'sterline'],
  CHF: ['un franco svizzero', 'franchi svizzeri'],
  '¥': ['uno yen', 'yen'],
};
const SIZES: Record<string, string> = {
  mln: 'milioni',
  mld: 'miliardi',
  mila: 'mila',
  milione: 'milione',
  milioni: 'milioni',
  miliardo: 'miliardo',
  miliardi: 'miliardi',
};
function money(value: string, coin: string, size?: string): string {
  const [one, many] = COINS[coin] ?? [coin, coin];
  const [whole = '', part = ''] = split(value);
  if (size) return `${number(value)} ${SIZES[size] ?? size}${size === 'mila' ? '' : ' di'} ${many}`;
  if (part.length > 2) return `${number(value)} ${many}`;
  const cents = Number(part.padEnd(2, '0'));
  const small = cents === 1 ? 'un centesimo' : `${cardinal(String(cents))} centesimi`;
  const amount = Number(whole);
  if (amount === 0 && cents > 0) return small;
  const all = amount === 1 ? one : `${cardinal(whole)} ${many}`;
  return cents > 0 ? `${all} e ${cardinal(String(cents))}` : all;
}

const UNITS: Record<string, readonly [one: string, many: string]> = {
  km: ['un chilometro', 'chilometri'],
  m: ['un metro', 'metri'],
  mt: ['un metro', 'metri'],
  cm: ['un centimetro', 'centimetri'],
  mm: ['un millimetro', 'millimetri'],
  'km/h': ['un chilometro orario', 'chilometri orari'],
  kmh: ['un chilometro orario', 'chilometri orari'],
  'm/s': ['un metro al secondo', 'metri al secondo'],
  'km²': ['un chilometro quadrato', 'chilometri quadrati'],
  kmq: ['un chilometro quadrato', 'chilometri quadrati'],
  'm²': ['un metro quadro', 'metri quadri'],
  mq: ['un metro quadro', 'metri quadri'],
  'm³': ['un metro cubo', 'metri cubi'],
  mc: ['un metro cubo', 'metri cubi'],
  'cm²': ['un centimetro quadrato', 'centimetri quadrati'],
  ha: ['un ettaro', 'ettari'],
  kg: ['un chilo', 'chili'],
  g: ['un grammo', 'grammi'],
  gr: ['un grammo', 'grammi'],
  mg: ['un milligrammo', 'milligrammi'],
  t: ['una tonnellata', 'tonnellate'],
  l: ['un litro', 'litri'],
  L: ['un litro', 'litri'],
  cl: ['un centilitro', 'centilitri'],
  dl: ['un decilitro', 'decilitri'],
  ml: ['un millilitro', 'millilitri'],
  '°C': ['un grado', 'gradi'],
  '° C': ['un grado', 'gradi'],
  '℃': ['un grado', 'gradi'],
  '°F': ['un grado Fahrenheit', 'gradi Fahrenheit'],
  '°': ['un grado', 'gradi'],
  h: ['un’ora', 'ore'],
  min: ['un minuto', 'minuti'],
  s: ['un secondo', 'secondi'],
  sec: ['un secondo', 'secondi'],
  ms: ['un millisecondo', 'millisecondi'],
  W: ['un watt', 'watt'],
  kW: ['un chilowatt', 'chilowatt'],
  kWh: ['un chilowattora', 'chilowattora'],
  Wh: ['un wattora', 'wattora'],
  V: ['un volt', 'volt'],
  A: ['un ampere', 'ampere'],
  mAh: ['un milliampere ora', 'milliampere ora'],
  Hz: ['un hertz', 'hertz'],
  kHz: ['un chilohertz', 'chilohertz'],
  MHz: ['un megahertz', 'megahertz'],
  GHz: ['un gigahertz', 'gigahertz'],
  dB: ['un decibel', 'decibel'],
  hPa: ['un ettopascal', 'ettopascal'],
  kcal: ['una chilocaloria', 'chilocalorie'],
  CV: ['un cavallo', 'cavalli'],
  KB: ['un chilobait', 'chilobait'],
  kB: ['un chilobait', 'chilobait'],
  MB: ['un mega', 'mega'],
  GB: ['un giga', 'giga'],
  TB: ['un tera', 'tera'],
  'MB/s': ['un mega al secondo', 'mega al secondo'],
  'GB/s': ['un giga al secondo', 'giga al secondo'],
  'Mb/s': ['un megabit al secondo', 'megabit al secondo'],
  Mbps: ['un megabit al secondo', 'megabit al secondo'],
  Gbps: ['un gigabit al secondo', 'gigabit al secondo'],
  px: ['un pixel', 'pixel'],
};
const measure = (value: string, unit: string) => {
  const [one, many] = UNITS[unit] ?? [unit, unit];
  return value === '1' ? one : `${number(value)} ${many}`;
};

const EACH: Record<string, string> = {
  mese: 'al mese',
  giorno: 'al giorno',
  settimana: 'alla settimana',
  anno: 'all’anno',
  ora: 'all’ora',
  h: 'all’ora',
  minuto: 'al minuto',
  persona: 'a persona',
  notte: 'a notte',
  kg: 'al chilo',
  l: 'al litro',
  mq: 'al metro quadro',
  'm²': 'al metro quadro',
  km: 'al chilometro',
};

const PARTS: Record<string, readonly [one: string, many: string]> = {
  '2': ['un mezzo', 'mezzi'],
  '3': ['un terzo', 'terzi'],
  '4': ['un quarto', 'quarti'],
  '5': ['un quinto', 'quinti'],
  '8': ['un ottavo', 'ottavi'],
  '10': ['un decimo', 'decimi'],
};
function fraction(above: string, below: string): string {
  const known = PARTS[below];
  if (!known || Number(above) >= Number(below)) return `${cardinal(above)} su ${cardinal(below)}`;
  return above === '1' ? known[0] : `${cardinal(above)} ${known[1]}`;
}

const LETTERS: Record<string, string> = Object.fromEntries(
  `a bi ci di e effe gi acca i gei kappa elle emme enne o pi cu erre esse ti u vu vu ics ipsilon zeta`
    .split(' ')
    .map((name, index) => [String.fromCharCode(65 + index), name]),
);
const spell = (letters: string) =>
  [...letters.toUpperCase()]
    .map((letter) => LETTERS[letter] ?? (/\d/.test(letter) ? SMALL[Number(letter)] : ''))
    .join(' ');

/** Read letter by letter, although they could be read as a word. */
const INITIALS = new Set(['AI', 'IA', 'IP', 'ID', 'UE', 'UK', 'EU', 'USB', 'URL', 'ECG', 'RSA']);

/** With their full stop, as they are written. */
const SHORTENED: Record<string, string> = {
  'dott.ssa': 'dottoressa',
  'dott.': 'dottor',
  'sig.ra': 'signora',
  'sig.na': 'signorina',
  'sigg.': 'signori',
  'sig.': 'signor',
  'prof.ssa': 'professoressa',
  'prof.': 'professor',
  'ing.': 'ingegner',
  'avv.': 'avvocato',
  'arch.': 'architetto',
  'geom.': 'geometra',
  'rag.': 'ragionier',
  'ecc.': 'eccetera',
  'etc.': 'eccetera',
  'p.es.': 'per esempio',
  'es.': 'esempio',
  'pagg.': 'pagine',
  'pag.': 'pagina',
  'cap.': 'capitolo',
  'fig.': 'figura',
  'tab.': 'tabella',
  'art.': 'articolo',
  'tel.': 'telefono',
  'cell.': 'cellulare',
  'ca.': 'circa',
  'max.': 'massimo',
  'min.': 'minimo',
  'a.C.': 'avanti Cristo',
  'd.C.': 'dopo Cristo',
  'S.p.A.': 'S.P.A.',
  'S.r.l.': 'S.R.L.',
  'vs.': 'contro',
  'tot.': 'totale',
};
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
const shortened = new Map(
  Object.entries(SHORTENED).flatMap(([short, whole]) => [
    [short, whole] as const,
    [capital(short), capital(whole)] as const,
  ]),
);

/** Before a noun one is an article. After these words it is one, and not the name of something. */
const COUNTED = anyOf(
  `ha hai ho c’è c'è ci è di da per con e o ed solo ogni in tra fra circa almeno massimo più resta manca
   serve aggiunto trovato creato fatto letto ancora appena altro`.split(/\s+/),
);
const NOT_NOUNS = new Set(
  `di del della dello dei delle degli e o a al alla da dal in nel nella con su sul per tra fra non è ha ho
   che si ma se più virgola punto`.split(/\s+/),
);
const oneOf = (noun: string) => {
  if (NOT_NOUNS.has(noun)) return `uno ${noun}`;
  if (/(?:a|ione|tà|tù|ice|rie|mail|app)$/.test(noun) && !/(?:ema|oma|amma)$/.test(noun)) {
    return /^[aeiou]/.test(noun) ? `un’${noun}` : `una ${noun}`;
  }
  return /^(?:s[^aeiouh]|z|gn|ps|x|y)/.test(noun) ? `uno ${noun}` : `un ${noun}`;
};

const HOURS = String.raw`([01]?\d|2[0-4]):([0-5]\d)(?::[0-5]\d)?`;
const COIN = anyOf(Object.keys(COINS));
/** Those that can be written before the number too. */
const SIGN = anyOf(Object.keys(COINS).filter((coin) => coin !== 'euro'));
const SIZE = anyOf(Object.keys(SIZES));
const words = (pattern: string, flags = 'g') => new RegExp(pattern, `${flags}u`);

export const ITALIAN: readonly Rule[] = [
  // Addresses -----------------------------------------------------------------------------------------
  [
    EMAIL,
    (_, name = '', site = '') =>
      `${name.replace(/\./g, ' punto ')} chiocciola ${site.replace(/\./g, ' punto ')}`,
  ],
  [SITE, (_, site = '') => site.replace(/\./g, ' punto ')],
  [
    FILE,
    (_, name = '', kind = '') =>
      `${name.replace(/[-_]+/g, ' ')} punto ${/^(?:zip|exe|log)$/i.test(kind) ? kind.toLowerCase() : spell(kind)}`,
  ],

  // Days and hours ------------------------------------------------------------------------------------
  [
    /\b(0?[1-9]|[12]\d|3[01])([/.-])(0?[1-9]|1[0-2])\2((?:19|20)?\d{2})\b/g,
    (_, day = '', _sign, month = '', year) => date(day, month, year),
  ],
  [
    /\b((?:19|20)\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/g,
    (_, year, month = '', day = '') => date(day, month, year),
  ],
  [
    /\b(il|al|dal|del|nel|sul|entro|luned[iì]|marted[iì]|mercoled[iì]|gioved[iì]|venerd[iì]|sabato|domenica|oggi|domani)(\s+)(0?[1-9]|[12]\d|3[01])\/(0?[1-9]|1[0-2])\b(?!\/)/gi,
    (_, before = '', space = '', day = '', month = '') => before + space + date(day, month),
  ],
  [words(String.raw`\b1\s?[°º]?(?=\s+(?:${MONTHS.join('|')})${END})`, 'gi'), 'primo'],
  [
    words(String.raw`\b${HOURS}\s?[-–]\s?${HOURS}${END}`),
    (_, from = '', minutes = '', to = '', others = '') =>
      `dalle ${time(from, minutes)} alle ${time(to, others)}`,
  ],
  [/\bdalle dalle\b/g, 'dalle'],
  [words(String.raw`\b${HOURS}${END}`), (_, hours = '', minutes = '') => time(hours, minutes)],
  [
    words(
      String.raw`\b(alle|dalle|delle|ore|verso le|entro le|fino alle|h)(\.?\s)([01]?\d|2[0-4])\.([0-5]\d)(?![\d.,]|\s?[€%])`,
      'gi',
    ),
    (_, before = '', space = '', hours = '', minutes = '') =>
      `${before}${space}${time(hours, minutes)}`,
  ],
  [/\b[hH]\.? ?(?=\d|una\b)/g, 'ore '],

  // Phones ---------------------------------------------------------------------------------------------
  [
    PHONE,
    (found, plus, country, digits = '') => {
      const plain = digits.replace(/\D/g, '');
      if (plain.length < 8 || plain.length > 11) return found;
      const name = (digit: string) => SMALL[Number(digit)] as string;
      return `${plus ? `più ${[...(country ?? '')].map(name).join(' ')}, ` : ''}${inGroups(plain, name)}`;
    },
  ],

  // Prices and measures --------------------------------------------------------------------------------
  [/(^|[\s(])[-−–](?=[€$£]?\s?\d)/g, '$1meno '],
  [/(^|[\s(])\+(?=[€$£]?\s?\d)/g, '$1più '],
  [
    words(String.raw`(?<!\p{L}|\d\s?)(${SIGN})\s?(${NUMBER})(?:\s?(${SIZE})${END})?`),
    (_, coin = '', value = '', size) => money(value, coin, size),
  ],
  [
    words(String.raw`(${NUMBER})\s?(${SIZE})(?:\s(?:di\s)?|\s?)(${COIN})${END}`),
    (_, value = '', size, coin = '') => money(value, coin, size),
  ],
  [
    words(String.raw`(${NUMBER})\s?(${COIN})${END}`),
    (_, value = '', coin = '') => money(value, coin),
  ],
  [
    words(String.raw`(\p{L}|[²³])\s?/\s?(${anyOf(Object.keys(EACH))})${END}`),
    (_, before = '', each = '') => `${before} ${EACH[each] ?? each}`,
  ],
  [
    words(String.raw`\b(\d{1,3})\s?([ºª])`),
    (_, value = '', sign) => ordinal(Number(value), sign === 'ª' ? 'a' : 'o'),
  ],
  [
    words(
      String.raw`\b(\d{1,2})°(?=\s+(?!(?:di|a|e|o|in|all|alle|nel|nella|sotto|sopra|con|ma|per|come|oggi|domani|stasera|stanotte|mentre|C|F|centigradi|massimi|minimi|massima|minima)${END})\p{Ll})`,
    ),
    (_, value = '') => ordinal(Number(value), 'o'),
  ],
  [
    words(String.raw`(${NUMBER})\s?(${anyOf(Object.keys(UNITS))})${END}`),
    (_, value = '', unit = '') => measure(value, unit),
  ],
  [words(String.raw`(${NUMBER})\s?%`), (_, value = '') => `${number(value)} per cento`],
  [words(String.raw`(${NUMBER})\s?‰`), (_, value = '') => `${number(value)} per mille`],
  [
    words(String.raw`(${NUMBER})\s?(mln|mld)${END}\.?`),
    (_, value = '', size = '') => `${number(value)} ${SIZES[size] ?? ''}`,
  ],
  [words(String.raw`\b(\d{1,3})\s?[kK]${END}`), (_, value = '') => cardinal(`${value}000`)],

  // Other numbers -------------------------------------------------------------------------------------
  [/(\d)\s?(?:½|\b1\/2\b(?!\/))/g, '$1 e mezzo'],
  [words(String.raw`(?:½|\b1/2\b(?!/))(?=\s\p{Ll})`), 'mezzo'],
  [/½/g, 'un mezzo'],
  [/¼/g, ' un quarto '],
  [/¾/g, ' tre quarti '],
  [/\b(\d{1,3})\/(\d{1,3})\b(?!\/)/g, (_, above = '', below = '') => fraction(above, below)],
  [/(\d)\s?[×x*]\s?(?=\d)/g, '$1 per '],
  [/(\d)\s?[÷:]\s(?=\d)/g, '$1 diviso '],
  [/(\d)\s\+\s?(?=\d)/g, '$1 più '],
  [/(\d)\s[-−–]\s(?=\d)/g, '$1 meno '],
  [/(\d)[-–](?=\d)/g, '$1 '],
  [/\s?=\s?/g, ' uguale '],
  [/\s?±\s?/g, ' più o meno '],
  [/[≈~]\s?(?=\d)/g, 'circa '],
  [/≤\s?/g, 'al massimo '],
  [/≥\s?/g, 'almeno '],
  [/<\s?(?=\d)/g, 'meno di '],
  [/>\s?(?=\d)/g, 'più di '],
  [/\b[nN](?:\.|[°º]|r\.)\s?(?=\d)/g, 'numero '],
  [/#\s?(?=\d)/g, 'numero '],
  [/§\s?/g, 'paragrafo '],
  [
    /\b\d+(?:\.\d+)+\b(?!,\d)/g,
    (found) =>
      /^\d{1,3}(?:\.\d{3})+$/.test(found)
        ? found
        : found
            .split('.')
            .map((part) => cardinal(part))
            .join(' punto '),
  ],
  // The letters next to a number: "B12", "5G", "A4".
  [/\b([A-Z]{1,3})-?(\d{1,4})\b/g, (_, letters = '', value) => `${spell(letters)} ${value}`],
  [/\b(\d{1,4})([A-Z]{1,2})\b/g, (_, value, letters = '') => `${value} ${spell(letters)}`],
  [
    words(String.raw`(^|[.!?:;,(]\s*|(?<!\p{L})(?:${COUNTED})\s+)1(\s+)(\p{Ll}+)`, 'gi'),
    (_, before = '', _space, noun = '') => before + oneOf(noun),
  ],
  [words(NUMBER), number],

  // Words ---------------------------------------------------------------------------------------------
  [
    words(String.raw`(?<![\p{L}\d.])(?:${anyOf(shortened.keys())})(?!\p{L})`),
    (found) => shortened.get(found) ?? found,
  ],
  [/\be\/o\b/g, 'e o'],
  [words(String.raw`(\p{Ll})\s?/\s?(?=\p{Ll})`), '$1 o '],
  [words(String.raw`(\p{L})\s?/\s?(?=\p{L})`), '$1 '],
  [/\s?&\s?/g, ' e '],
  [/\s?°/g, ' gradi'],
  [
    words(String.raw`(?<![\p{L}\d.])(?:[A-Z]{2,5})(?![\p{L}\d]|\.\p{L})`),
    (found) => (/[AEIOU]/.test(found) && !INITIALS.has(found) ? found : spell(found)),
  ],
];

export const inItalian = (text: string): string => apply(text, ITALIAN);
