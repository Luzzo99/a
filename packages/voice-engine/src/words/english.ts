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

const SMALL = `zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen
  fifteen sixteen seventeen eighteen nineteen`.split(/\s+/);
const TENS = `_ _ twenty thirty forty fifty sixty seventy eighty ninety`.split(' ');
const digit = (figure: string) => (figure === '0' ? 'oh' : (SMALL[Number(figure)] as string));

function belowThousand(value: number): string {
  if (value < 20) return SMALL[value] as string;
  if (value < 100) {
    const unit = value % 10;
    return `${TENS[Math.floor(value / 10)]}${unit ? `-${SMALL[unit]}` : ''}`;
  }
  const rest = value % 100;
  return `${SMALL[Math.floor(value / 100)]} hundred${rest ? ` and ${belowThousand(rest)}` : ''}`;
}

export function cardinal(digits: string): string {
  if (isSpelled(digits)) return [...digits].map(digit).join(' ');
  let rest = Number(digits);
  const parts: string[] = [];
  for (const [size, name] of [
    [1e9, 'billion'],
    [1e6, 'million'],
    [1e3, 'thousand'],
  ] as const) {
    const count = Math.floor(rest / size);
    if (count > 0) parts.push(`${cardinal(String(count))} ${name}`);
    rest %= size;
  }
  if (rest > 0 || parts.length === 0) {
    parts.push(`${parts.length > 0 && rest < 100 ? 'and ' : ''}${belowThousand(rest)}`);
  }
  return parts.join(' ');
}

const NUMBER = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
const split = (value: string) => value.replace(/,/g, '').split('.');
function number(value: string): string {
  const [whole = '', part] = split(value);
  if (!part) return cardinal(whole);
  return `${cardinal(whole)} point ${[...part].map(digit).join(' ')}`;
}

/** "Nineteen ninety-eight": two numbers, as people say the years. */
function year(value: number): string {
  const [first, last] = [Math.floor(value / 100), value % 100];
  if (last === 0)
    return first % 10 === 0 ? cardinal(String(value)) : `${belowThousand(first)} hundred`;
  if (first === 20 && last < 10) return cardinal(String(value));
  return `${belowThousand(first)} ${last < 10 ? `oh ${SMALL[last]}` : belowThousand(last)}`;
}

const IRREGULAR: Record<string, string> = {
  one: 'first',
  two: 'second',
  three: 'third',
  five: 'fifth',
  eight: 'eighth',
  nine: 'ninth',
  twelve: 'twelfth',
};
function ordinal(value: number): string {
  const word = cardinal(String(value));
  const [last = ''] = /[a-z]+$/.exec(word) ?? [];
  const known = IRREGULAR[last] ?? (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`);
  return word.slice(0, -last.length) + known;
}

const MONTHS = `January February March April May June July August September October November
  December`.split(/\s+/);
const date = (day: string, month: string, years?: string) =>
  `${MONTHS[Number(month) - 1]} ${ordinal(Number(day))}${years ? `, ${year(Number(years))}` : ''}`;

function time(hours: string, minutes: string): string {
  const [hour, minute] = [Number(hours), Number(minutes)];
  if (minute === 0) return hour === 0 ? 'midnight' : cardinal(String(hour));
  return `${cardinal(String(hour))} ${minute < 10 ? `oh ${SMALL[minute]}` : belowThousand(minute)}`;
}

const COINS: Record<string, readonly [one: string, many: string, cents: string]> = {
  $: ['one dollar', 'dollars', 'cents'],
  USD: ['one dollar', 'dollars', 'cents'],
  '€': ['one euro', 'euros', 'cents'],
  EUR: ['one euro', 'euros', 'cents'],
  '£': ['one pound', 'pounds', 'pence'],
  GBP: ['one pound', 'pounds', 'pence'],
};
const SIZES: Record<string, string> = {
  k: 'thousand',
  K: 'thousand',
  m: 'million',
  M: 'million',
  bn: 'billion',
  B: 'billion',
  million: 'million',
  billion: 'billion',
};
function money(value: string, coin: string, size?: string): string {
  const [one, many, small] = COINS[coin] ?? [coin, coin, ''];
  const [whole = '', part = ''] = split(value);
  if (size) return `${number(value)} ${SIZES[size] ?? size} ${many}`;
  if (part.length > 2) return `${number(value)} ${many}`;
  const cents = Number(part.padEnd(2, '0'));
  if (Number(whole) === 0 && cents > 0) return `${cardinal(String(cents))} ${small}`;
  const all = Number(whole) === 1 ? one : `${cardinal(whole)} ${many}`;
  return cents > 0 ? `${all} ${cardinal(String(cents))}` : all;
}

const UNITS: Record<string, readonly [one: string, many: string]> = {
  km: ['one kilometre', 'kilometres'],
  m: ['one metre', 'metres'],
  cm: ['one centimetre', 'centimetres'],
  mm: ['one millimetre', 'millimetres'],
  mi: ['one mile', 'miles'],
  ft: ['one foot', 'feet'],
  'km/h': ['one kilometre per hour', 'kilometres per hour'],
  mph: ['one mile per hour', 'miles per hour'],
  'm²': ['one square metre', 'square metres'],
  kg: ['one kilo', 'kilos'],
  g: ['one gram', 'grams'],
  mg: ['one milligram', 'milligrams'],
  lb: ['one pound', 'pounds'],
  oz: ['one ounce', 'ounces'],
  l: ['one litre', 'litres'],
  L: ['one litre', 'litres'],
  ml: ['one millilitre', 'millilitres'],
  '°C': ['one degree', 'degrees'],
  '° C': ['one degree', 'degrees'],
  '°F': ['one degree Fahrenheit', 'degrees Fahrenheit'],
  '°': ['one degree', 'degrees'],
  h: ['one hour', 'hours'],
  hrs: ['one hour', 'hours'],
  min: ['one minute', 'minutes'],
  s: ['one second', 'seconds'],
  sec: ['one second', 'seconds'],
  ms: ['one millisecond', 'milliseconds'],
  W: ['one watt', 'watts'],
  kW: ['one kilowatt', 'kilowatts'],
  kWh: ['one kilowatt hour', 'kilowatt hours'],
  V: ['one volt', 'volts'],
  mAh: ['one milliamp hour', 'milliamp hours'],
  Hz: ['one hertz', 'hertz'],
  kHz: ['one kilohertz', 'kilohertz'],
  MHz: ['one megahertz', 'megahertz'],
  GHz: ['one gigahertz', 'gigahertz'],
  dB: ['one decibel', 'decibels'],
  kcal: ['one kilocalorie', 'kilocalories'],
  KB: ['one kilobyte', 'kilobytes'],
  kB: ['one kilobyte', 'kilobytes'],
  MB: ['one megabyte', 'megabytes'],
  GB: ['one gigabyte', 'gigabytes'],
  TB: ['one terabyte', 'terabytes'],
  Mbps: ['one megabit per second', 'megabits per second'],
  Gbps: ['one gigabit per second', 'gigabits per second'],
};
const measure = (value: string, unit: string) => {
  const [one, many] = UNITS[unit] ?? [unit, unit];
  return value === '1' ? one : `${number(value)} ${many}`;
};

const PARTS: Record<string, string> = {
  '2': 'half',
  '3': 'third',
  '4': 'quarter',
  '5': 'fifth',
  '8': 'eighth',
  '10': 'tenth',
};
function fraction(above: string, below: string): string {
  const known = PARTS[below];
  if (!known || Number(above) >= Number(below)) return `${cardinal(above)} ${cardinal(below)}`;
  return above === '1' ? `one ${known}` : `${cardinal(above)} ${known}s`;
}

/** With a full stop the voice stops: apart, each letter is called by its name. */
const spell = (letters: string) => [...letters.toUpperCase()].join(' ');
const INITIALS = new Set([
  'AI',
  'IP',
  'ID',
  'UK',
  'EU',
  'US',
  'USA',
  'USB',
  'URL',
  'API',
  'UI',
  'IT',
]);

const SHORTENED: Record<string, string> = {
  'Mr.': 'Mister',
  'Mrs.': 'Missus',
  'Ms.': 'Miz',
  'Dr.': 'Doctor',
  'Prof.': 'Professor',
  'St.': 'Saint',
  'e.g.': 'for example',
  'i.e.': 'that is',
  'etc.': 'et cetera',
  'vs.': 'versus',
  'approx.': 'approximately',
  'dept.': 'department',
  'min.': 'minimum',
  'max.': 'maximum',
  'p.': 'page',
  'pp.': 'pages',
};

const HOURS = String.raw`([01]?\d|2[0-4]):([0-5]\d)(?::[0-5]\d)?`;
const COIN = anyOf(Object.keys(COINS));
const SIZE = anyOf(Object.keys(SIZES));
const EACH = 'month|day|week|year|hour|minute|person|night|kg|km';
const words = (pattern: string, flags = 'g') => new RegExp(pattern, `${flags}u`);

export const ENGLISH: readonly Rule[] = [
  // Addresses -----------------------------------------------------------------------------------------
  [
    EMAIL,
    (_, name = '', site = '') =>
      `${name.replace(/\./g, ' dot ')} at ${site.replace(/\./g, ' dot ')}`,
  ],
  [SITE, (_, site = '') => site.replace(/\./g, ' dot ')],
  [
    FILE,
    (_, name = '', kind = '') =>
      `${name.replace(/[-_]+/g, ' ')} dot ${/^(?:zip|exe|log|doc)$/i.test(kind) ? kind.toLowerCase() : spell(kind)}`,
  ],

  // Days and hours ------------------------------------------------------------------------------------
  // Which comes first, the day or the month, changes from a country to another: only this one is sure.
  [
    /\b((?:19|20)\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/g,
    (_, years, month = '', day = '') => date(day, month, years),
  ],
  [
    words(String.raw`\b(\d{1,2})(\s+(?:${MONTHS.join('|')}))\b`),
    (_, day = '', month = '') => ordinal(Number(day)) + month,
  ],
  [
    words(String.raw`\b((?:${MONTHS.join('|')})\s+)(\d{1,2})\b(?!\d|:)`),
    (_, month = '', day = '') => month + ordinal(Number(day)),
  ],
  [
    words(
      String.raw`(?<!\p{L})((?:in|since|until|by|of|from|to|${MONTHS.join('|')}),?\s+(?:\p{L}+,\s+)?)((?:19|20)\d{2})\b(?![,.]\d|\s?[%€$£])`,
    ),
    (_, before = '', years) => before + year(Number(years)),
  ],
  [
    words(String.raw`\b${HOURS}\s?[-–]\s?${HOURS}${END}`),
    (_, from = '', minutes = '', to = '', others = '') =>
      `${time(from, minutes)} to ${time(to, others)}`,
  ],
  [
    words(String.raw`\b${HOURS}\s?([ap])(?:\.m\.|m\b)`, 'gi'),
    (_, hours = '', minutes = '', half = '') => `${time(hours, minutes)} ${half.toUpperCase()} M`,
  ],
  [
    /\b(1[0-2]|[1-9])\s?([ap])(?:\.m\.|m\b)/gi,
    (_, hour = '', half = '') => `${cardinal(hour)} ${half.toUpperCase()} M`,
  ],
  [words(String.raw`\b${HOURS}${END}`), (_, hours = '', minutes = '') => time(hours, minutes)],

  // Phones ---------------------------------------------------------------------------------------------
  [
    PHONE,
    (found, plus, country, digits = '') => {
      const plain = digits.replace(/\D/g, '');
      if (plain.length < 8 || plain.length > 11) return found;
      return `${plus ? `plus ${[...(country ?? '')].map(digit).join(' ')}, ` : ''}${inGroups(plain, digit)}`;
    },
  ],

  // Prices and measures --------------------------------------------------------------------------------
  [/(^|[\s(])[-−–](?=[€$£]?\s?\d)/g, '$1minus '],
  [/(^|[\s(])\+(?=[€$£]?\s?\d)/g, '$1plus '],
  [
    words(String.raw`(?<!\p{L}|\d\s?)(${COIN})\s?(${NUMBER})(?:\s?(${SIZE})${END})?`),
    (_, coin = '', value = '', size) => money(value, coin, size),
  ],
  [
    words(String.raw`(${NUMBER})\s?(${COIN})${END}`),
    (_, value = '', coin = '') => money(value, coin),
  ],
  [words(String.raw`(\p{L})\s?/\s?(${EACH})${END}`), '$1 per $2'],
  [/\b(\d{1,3})(?:st|nd|rd|th)\b/g, (_, value = '') => ordinal(Number(value))],
  [
    words(String.raw`(${NUMBER})\s?(${anyOf(Object.keys(UNITS))})${END}`),
    (_, value = '', unit = '') => measure(value, unit),
  ],
  [words(String.raw`(${NUMBER})\s?%`), (_, value = '') => `${number(value)} percent`],
  [words(String.raw`\b(\d{1,3})\s?[kK]${END}`), (_, value = '') => cardinal(`${value}000`)],

  // Other numbers -------------------------------------------------------------------------------------
  [/(\d)\s?(?:½|\b1\/2\b(?!\/))/g, '$1 and a half'],
  [/½/g, 'half'],
  [/¼/g, 'a quarter'],
  [/¾/g, 'three quarters'],
  [/\b(\d{1,3})\/(\d{1,3})\b(?!\/)/g, (_, above = '', below = '') => fraction(above, below)],
  [/(\d)\s?[×x*]\s?(?=\d)/g, '$1 times '],
  [/(\d)\s?÷\s?(?=\d)/g, '$1 divided by '],
  [/(\d)\s\+\s?(?=\d)/g, '$1 plus '],
  [/(\d)\s[-−–]\s(?=\d)/g, '$1 minus '],
  [/(\d)[-–](?=\d)/g, '$1 to '],
  [/\s?=\s?/g, ' equals '],
  [/[≈~]\s?(?=\d)/g, 'about '],
  [/≤\s?/g, 'at most '],
  [/≥\s?/g, 'at least '],
  [/<\s?(?=\d)/g, 'less than '],
  [/>\s?(?=\d)/g, 'more than '],
  [/\b[nN]o\.\s?(?=\d)/g, 'number '],
  [/#\s?(?=\d)/g, 'number '],
  [
    /\b\d+(?:\.\d+){2,}\b/g,
    (found) =>
      found
        .split('.')
        .map((part) => cardinal(part))
        .join(' point '),
  ],
  [/\b([A-Z]{1,3})-?(\d{1,4})\b/g, (_, letters = '', value) => `${spell(letters)} ${value}`],
  [/\b(\d{1,4})([A-Z]{1,2})\b/g, (_, value, letters = '') => `${value} ${spell(letters)}`],
  [words(NUMBER), number],

  // Words ---------------------------------------------------------------------------------------------
  [
    words(String.raw`(?<![\p{L}\d.])(?:${anyOf(Object.keys(SHORTENED))})(?!\p{L})`),
    (found) => SHORTENED[found] ?? found,
  ],
  [/\band\/or\b/g, 'and or'],
  [words(String.raw`(\p{Ll})\s?/\s?(?=\p{Ll})`), '$1 or '],
  [words(String.raw`(\p{L})\s?/\s?(?=\p{L})`), '$1 '],
  [/\s?&\s?/g, ' and '],
  [
    words(String.raw`(?<![\p{L}\d.])(?:[A-Z]{2,5})(?![\p{L}\d]|\.\p{L})`),
    (found) => (/[AEIOU]/.test(found) && !INITIALS.has(found) ? found : spell(found)),
  ],
];

export const inEnglish = (text: string): string => apply(text, ENGLISH);
