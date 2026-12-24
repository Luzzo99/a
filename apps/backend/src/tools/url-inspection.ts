import { isIP } from 'node:net';
import { domainToUnicode } from 'node:url';

/** Names often imitated in phishing, with the domains they really use. */
const BRANDS: Record<string, string[]> = {
  google: ['google.com', 'google.it', 'youtube.com', 'gmail.com', 'goo.gl', 'g.co'],
  apple: ['apple.com', 'icloud.com'],
  microsoft: ['microsoft.com', 'live.com', 'office.com', 'outlook.com', 'microsoftonline.com'],
  amazon: ['amazon.com', 'amazon.it', 'amazonaws.com', 'amazon.co.uk', 'amazon.de', 'amazon.fr'],
  paypal: ['paypal.com', 'paypal.me'],
  facebook: ['facebook.com', 'fb.com'],
  instagram: ['instagram.com'],
  whatsapp: ['whatsapp.com', 'wa.me'],
  netflix: ['netflix.com'],
  poste: ['poste.it', 'posteitaliane.it'],
  postepay: ['poste.it', 'postepay.it'],
  intesasanpaolo: ['intesasanpaolo.com'],
  unicredit: ['unicredit.it', 'unicredit.eu'],
  inps: ['inps.it'],
  agenziaentrate: ['agenziaentrate.gov.it'],
  dhl: ['dhl.com', 'dhl.it', 'dhl.de'],
  brt: ['brt.it'],
};

const SHORTENERS = new Set([
  'bit.ly',
  'tinyurl.com',
  't.co',
  'goo.gl',
  'is.gd',
  'ow.ly',
  'cutt.ly',
  'rebrand.ly',
  'shorturl.at',
  't.ly',
]);
const RISKY_TLDS = new Set([
  'zip',
  'mov',
  'top',
  'xyz',
  'click',
  'icu',
  'cfd',
  'sbs',
  'rest',
  'buzz',
]);
const LOOKALIKES: Record<string, string> = {
  '0': 'o',
  '1': 'l',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '@': 'a',
};

export interface UrlInspection {
  host: string | null;
  verdict: 'sospetto' | 'da verificare' | 'nessun indizio';
  findings: string[];
}

/** Signs that can be read from the address alone. Nothing is contacted. */
export function inspectUrl(input: string): UrlInspection {
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(input) ? input : `http://${input}`);
  } catch {
    return { host: null, verdict: 'sospetto', findings: ['Non è un indirizzo web valido.'] };
  }
  const serious: string[] = [];
  const minor: string[] = [];
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const labels = host.split('.');
  const readable = domainToUnicode(host);

  if (!/^https?:$/.test(url.protocol)) serious.push(`Usa lo schema "${url.protocol}", non il web.`);
  if (url.username || url.password) {
    serious.push(`Il testo prima di "@" inganna: il sito vero è ${host}.`);
  }
  if (isIP(host)) serious.push('Usa un indirizzo IP al posto di un nome.');
  if (host.includes('xn--') && /[^ -~]/.test(readable)) {
    serious.push(`Contiene caratteri speciali che possono imitare lettere comuni: ${readable}.`);
  }
  // "paypa1-login" and "paypal-login" both read as the brand.
  const plain = readable.replace(/[013459@]/g, (character) => LOOKALIKES[character] ?? character);
  const words = new Set(plain.split(/[.-]/));
  for (const [brand, domains] of Object.entries(BRANDS)) {
    const official = domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
    const mentioned = brand.length > 5 ? plain.includes(brand) : words.has(brand);
    if (mentioned && !official) {
      serious.push(`Richiama "${brand}" ma non appartiene ai suoi domini (${domains[0]}).`);
      break;
    }
  }
  if (url.protocol === 'http:' && /^http:/i.test(input)) {
    minor.push('Non usa una connessione cifrata (https).');
  }
  if (SHORTENERS.has(host)) minor.push('È un link abbreviato: nasconde la vera destinazione.');
  if (RISKY_TLDS.has(labels.at(-1) ?? '')) {
    minor.push(`L'estensione .${labels.at(-1)} è usata spesso per siti temporanei.`);
  }
  if (labels.length > 4) minor.push('Ha molti sottodomini, usati a volte per confondere.');
  if (url.port && !['80', '443'].includes(url.port))
    minor.push(`Usa la porta insolita ${url.port}.`);
  if (url.href.length > 300) minor.push('È insolitamente lungo.');

  return {
    host: readable || host,
    verdict:
      serious.length > 0 ? 'sospetto' : minor.length > 0 ? 'da verificare' : 'nessun indizio',
    findings: [...serious, ...minor],
  };
}
