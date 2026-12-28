/** What a site is, from who answers for what it says to who writes there without answering for it. */
export const SITE_KINDS = [
  'official',
  'science',
  'reference',
  'documentation',
  'news',
  'shop',
  'community',
  'other',
] as const;
export type SiteKind = (typeof SITE_KINDS)[number];

/**
 * Domains, with everything under them. The longest one that matches wins. The first two kinds are
 * words of praise: they hold only what a stranger cannot register.
 */
const DOMAINS: Partial<Record<SiteKind, string>> = {
  official: `
    gov mil int europa.eu
    gov.it gov.uk gov.au gov.br gov.in gov.pl gov.ie gov.pt gov.gr gov.cy gov.mt gov.il gov.sg
    gov.za gov.tr gov.cn gov.hk gov.tw gov.ar gov.co gov.ua gov.rs gov.al gov.si gov.sk gov.lv
    gouv.fr gob.es gob.mx gob.ar gob.cl gob.pe go.jp go.kr govt.nz admin.ch bund.de gv.at gc.ca
    canada.ca belgium.be
    governo.it camera.it senato.it quirinale.it cortecostituzionale.it gazzettaufficiale.it
    normattiva.it giustizia.it esteri.it interno.it inps.it inail.it istat.it iss.it cnel.it
    poliziadistato.it carabinieri.it vigilfuoco.it bancaditalia.it consob.it ivass.it arera.it
    agcm.it agcom.it garanteprivacy.it protezionecivile.it ispraambiente.it agenas.it aci.it
    regione.abruzzo.it regione.basilicata.it regione.calabria.it regione.campania.it
    regione.emilia-romagna.it regione.fvg.it regione.lazio.it regione.liguria.it
    regione.lombardia.it regione.marche.it regione.molise.it regione.piemonte.it regione.puglia.it
    regione.sardegna.it regione.sicilia.it regione.toscana.it regione.umbria.it regione.vda.it
    regione.veneto.it provincia.bz.it provincia.tn.it
    comune.ancona.it comune.aosta.it comune.bari.it comune.bergamo.it comune.bologna.it
    comune.brescia.it comune.cagliari.it comune.campobasso.it comune.catania.it comune.fi.it
    comune.genova.it comune.messina.it comune.milano.it comune.modena.it comune.napoli.it
    comune.padova.it comune.palermo.it comune.parma.it comune.perugia.it comune.pisa.it
    comune.potenza.it comune.prato.it comune.roma.it comune.taranto.it comune.torino.it
    comune.trento.it comune.trieste.it comune.venezia.it comune.verona.it comune.vicenza.it
    un.org oecd.org imf.org worldbank.org wto.org icrc.org`,
  science: `
    edu edu.au edu.cn edu.sg edu.hk edu.tw edu.pl edu.tr edu.br edu.mx edu.ar edu.co
    ac.uk ac.jp ac.nz ac.za ac.in ac.kr ac.il ac.at ac.be ac.cn
    ncbi.nlm.nih.gov cnr.it infn.it enea.it inaf.it ingv.it cern.ch esa.int
    unimi.it unimib.it unibo.it unipd.it uniroma1.it uniroma2.it uniroma3.it unina.it unito.it
    unipi.it unifi.it unive.it unige.it unipv.it unitn.it unibz.it univr.it units.it uniud.it
    unimore.it unipr.it unife.it unisi.it unipg.it univpm.it unicam.it uniurb.it unimc.it unich.it
    univaq.it unite.it unimol.it unisannio.it unisa.it unicampania.it unior.it uniparthenope.it
    uniba.it unisalento.it unifg.it unibas.it unical.it unicz.it unirc.it unipa.it unict.it
    unime.it unica.it uniss.it uninsubria.it uniupo.it unibg.it unibs.it unicatt.it unibocconi.it
    luiss.it polimi.it polito.it poliba.it sns.it santannapisa.it sissa.it ethz.ch epfl.ch
    doi.org nature.com science.org sciencedirect.com springer.com wiley.com cell.com thelancet.com
    nejm.org bmj.com jamanetwork.com plos.org pnas.org cochranelibrary.com arxiv.org biorxiv.org
    medrxiv.org ieee.org acm.org jstor.org semanticscholar.org scholar.google.com`,
  reference: `
    wikipedia.org wikimedia.org wikidata.org wiktionary.org wikisource.org treccani.it
    britannica.com merriam-webster.com dictionary.cambridge.org oed.com collinsdictionary.com
    accademiadellacrusca.it larousse.fr dizionari.corriere.it dizionari.repubblica.it
    msdmanuals.com openstreetmap.org`,
  documentation: `
    github.com gitlab.com bitbucket.org npmjs.com pypi.org crates.io readthedocs.io pkg.go.dev
    w3.org ietf.org rfc-editor.org whatwg.org python.org nodejs.org typescriptlang.org react.dev
    reactnative.dev postgresql.org kubernetes.io php.net openjdk.org rust-lang.org go.dev
    postman.com w3schools.com`,
  news: `
    ansa.it agi.it adnkronos.com askanews.it corriere.it repubblica.it lastampa.it ilsole24ore.com
    ilpost.it ilfattoquotidiano.it ilmessaggero.it ilgiornale.it ilmattino.it ilgazzettino.it
    ilfoglio.it ilmanifesto.it iltempo.it liberoquotidiano.it avvenire.it quotidiano.net rainews.it
    tg24.sky.it tgcom24.mediaset.it open.online internazionale.it fanpage.it linkiesta.it today.it
    wired.it lavoce.info pagellapolitica.it facta.news gazzetta.it corrieredellosport.it
    tuttosport.com milanofinanza.it ilsecoloxix.it unionesarda.it swissinfo.ch rsi.ch
    reuters.com apnews.com afp.com bbc.com bbc.co.uk theguardian.com nytimes.com washingtonpost.com
    wsj.com ft.com economist.com bloomberg.com cnn.com cnbc.com npr.org pbs.org time.com politico.eu
    politico.com aljazeera.com euronews.com independent.co.uk telegraph.co.uk thetimes.com
    lemonde.fr lefigaro.fr liberation.fr france24.com spiegel.de zeit.de faz.net dw.com elpais.com
    elmundo.es lavanguardia.com theverge.com arstechnica.com techcrunch.com wired.com`,
  shop: `
    mediaworld.it unieuro.it euronics.it trony.it comet.it monclick.it eprice.it ibs.it
    lafeltrinelli.it mondadoristore.it libreriauniversitaria.it subito.it trovaprezzi.it
    esselunga.it conad.it coop.it bricoman.it obi-italia.it bestbuy.com walmart.com target.com
    newegg.com etsy.com aliexpress.com temu.com shein.com alibaba.com swappie.com refurbed.it
    booking.com airbnb.it airbnb.com expedia.it expedia.com ticketone.it pcpartpicker.com`,
  community: `
    reddit.com quora.com stackoverflow.com stackexchange.com superuser.com serverfault.com
    askubuntu.com facebook.com instagram.com x.com twitter.com threads.net threads.com tiktok.com
    youtube.com youtu.be linkedin.com medium.com substack.com tumblr.com wordpress.com blogspot.com
    blogger.com discord.com telegram.org t.me twitch.tv trustpilot.com tripadvisor.it
    tripadvisor.com fandom.com wikihow.com docs.google.com sites.google.com steamcommunity.com
    mastodon.social bsky.app news.ycombinator.com`,
};

/** Shops with a site in every country. */
const EVERYWHERE = new Set(
  `amazon ebay zalando ikea decathlon leroymerlin mediamarkt fnac carrefour lidl idealo vinted
   backmarket manomano kijiji`.split(/\s+/),
);

/** How sites call the part of them that is something else. */
const FIRST_NAMES: Record<string, SiteKind> = {
  docs: 'documentation',
  developer: 'documentation',
  developers: 'documentation',
  support: 'documentation',
  help: 'documentation',
  learn: 'documentation',
  forum: 'community',
  forums: 'community',
  community: 'community',
  discussions: 'community',
  answers: 'community',
  shop: 'shop',
  store: 'shop',
};

const KIND_OF = new Map(
  Object.entries(DOMAINS).flatMap(([kind, names]) =>
    names
      .trim()
      .split(/\s+/)
      .map((name) => [name, kind as SiteKind] as const),
  ),
);

function parse(url: string): URL | null {
  try {
    const parsed = new URL(url);
    return /^https?:$/.test(parsed.protocol) ? parsed : null;
  } catch {
    return null;
  }
}

/** `amazon` for `amazon.it`, but also for `amazon.co.uk`. */
function brandOf(names: readonly string[]): string {
  return names.at(/^(?:com?|org|net)$/.test(names.at(-2) ?? '') ? -3 : -2) ?? '';
}

/** The name of a site as people say it, without `www`. Empty when the address is not of a page. */
export function siteOf(url: string): string {
  return parse(url)?.hostname.replace(/^www\./, '') ?? '';
}

/**
 * What a site is, judged on its address alone. It helps to weigh what a page says, and proves nothing
 * about it: of a site that is not known it only says that.
 */
export function kindOfSite(url: string): SiteKind {
  const names = siteOf(url).split('.');
  for (let start = 0; start < names.length; start += 1) {
    const kind = KIND_OF.get(names.slice(start).join('.'));
    if (kind) return kind;
  }
  const first = names.length > 2 ? FIRST_NAMES[names[0] as string] : undefined;
  return first ?? (EVERYWHERE.has(brandOf(names)) ? 'shop' : 'other');
}

/** What sites add to a link to know where a visit comes from. */
const TRACKING = /^(?:utm_\w+|gclid|gbraid|wbraid|fbclid|msclkid|srsltid|igshid|mc_[ce]id)$/;

/** The same for all the addresses that lead to one page. */
export function addressKey(url: string): string | null {
  const parsed = parse(url);
  if (!parsed) return null;
  const query = [...parsed.searchParams]
    .filter(([name]) => !TRACKING.test(name))
    .map((pair) => pair.map(encodeURIComponent).join('='));
  const path = parsed.pathname.replace(/\/+$/, '');
  return [siteOf(url), parsed.port, path, ...query].join('|');
}

/** That of the first page of the site. */
export const homeKey = (url: string) => addressKey(`https://${siteOf(url)}`);

/** The first page of a site that is known by name: there is no doubt that it exists. */
export function isKnownHome(url: string): boolean {
  const site = siteOf(url);
  const names = site.split('.');
  const isShop = EVERYWHERE.has(names[0] as string) && brandOf(names) === names[0];
  const isKnown = KIND_OF.has(site) || (isShop && /^(?:com|[a-z]{2})$/.test(names.at(-1) ?? ''));
  return isKnown && addressKey(url) === homeKey(url);
}
