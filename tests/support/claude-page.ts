import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserContext } from 'playwright';
import { voiceFiles } from '../../apps/page/scripts/voice-files';
import type { PageCall } from '../../apps/page/src/messages';

const DIST = fileURLToPath(new URL('../../apps/page/dist', import.meta.url));

/** The addresses of claude.ai are long, and the page must not depend on them. */
const FOLDER = '/_f/v1/';

const TYPES: Record<string, string> = {
  '.bin': 'application/octet-stream',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

/** What claude.ai lets a page do: no other site, no downloads and no windows that block it. */
const POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "connect-src 'self' blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  'sandbox allow-scripts allow-same-origin allow-forms allow-pointer-lock allow-popups',
].join('; ');

/** Gives out the files of the page the way claude.ai does. */
export class PageHost {
  /** Files that do not arrive, to see what happens. */
  readonly missing = new Set<string>();
  /** What has been asked for, since somebody last emptied it. */
  readonly asked: string[] = [];
  /** The natural voice that the page offers. Nobody has prepared one here, unless a test says so. */
  voice = voiceFiles('none', []);

  private constructor(private readonly server: Server) {}

  static async start(): Promise<PageHost> {
    if (!existsSync(join(DIST, 'index.html'))) {
      throw new Error('The page is missing: pnpm --filter @jarvis/page build');
    }
    const server = createServer();
    const host = new PageHost(server);
    server.on('request', ({ url = '' }, response) => {
      const { pathname } = new URL(url, 'http://localhost');
      const name = pathname === FOLDER ? 'index.html' : pathname.slice(FOLDER.length);
      const type = TYPES[extname(name)];
      if (!pathname.startsWith(FOLDER) || !type || host.missing.has(name)) {
        response.writeHead(404).end();
        return;
      }
      host.asked.push(name);
      const ofVoice = name.startsWith('voice/') ? host.voice.get(name.slice(6)) : undefined;
      (ofVoice ? Promise.resolve(ofVoice) : readFile(join(DIST, normalize(name)))).then(
        (data) => {
          response.writeHead(200, { 'content-type': type, 'content-security-policy': POLICY });
          response.end(data);
        },
        () => response.writeHead(404).end(),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return host;
  }

  /** `localhost` is trusted like a site with a certificate: without that, a page can do less. */
  get url(): string {
    return `http://localhost:${(this.server.address() as AddressInfo).port}${FOLDER}?token=1`;
  }

  async close(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }
}

/** What can be told of a photo that Claude receives. */
interface SeenPhoto {
  type: string;
  width: number;
  height: number;
  /** Whether it says how, and perhaps where, it was taken. */
  exif: boolean;
}
interface Asked {
  turns: PageCall['turns'];
  photos: SeenPhoto[];
  /** As claude.ai receives it: missing when the choice is left to it. */
  tier?: string;
  webSearch: boolean;
}
interface Tool {
  name: string;
  input: object;
}
interface Found {
  text: string;
  sources: { url: string; title: string }[];
}
type Said = string | Tool | Tool[] | { error: string; reason?: string };
type Reply = Said | ((asked: Asked) => Said);

/** Asks for a tool in the words that Claude is taught in every call. */
function toolCall({ name, input }: Tool, { turns }: Asked): string {
  const marker = /<call-(\w+) name=/.exec(turns[0]?.content ?? '')?.[1];
  if (!marker) throw new Error('No tools were offered');
  return `<call-${marker} name="${name}">\n${JSON.stringify(input)}\n</call-${marker}>`;
}

/**
 * The Claude that claude.ai gives to a page, with answers decided by the test. Background work gets a
 * valid answer that changes nothing, unless `json` says otherwise.
 */
export class FakeClaude {
  readonly asked: Asked[] = [];
  readonly saved: { filename: string; text: string }[] = [];
  /** What it finds on the web, and in which pages. */
  found: Found = { text: 'Non ho trovato nulla.', sources: [] };
  private readonly replies: Reply[] = [];
  /** Those kept for the agents that are asked something else at the same time. */
  private readonly asides: { about: RegExp; replies: Reply[] }[] = [];
  /** What is answered to who wants an object with this property. */
  private readonly objects = new Map<string, () => unknown>([
    ['title', () => ({ title: 'Una prova' })],
    ['operations', () => ({ operations: [] })],
  ]);

  reply(...replies: Reply[]): void {
    this.replies.push(...replies);
  }

  /** Answers a conversation that begins with these words, in whatever order it arrives. */
  replyTo(about: RegExp, ...replies: Reply[]): void {
    this.asides.push({ about, replies });
  }

  json(property: string, answer: () => unknown): void {
    // The newest first: a plan has steps, and those have a title.
    const others = [...this.objects];
    this.objects.clear();
    this.objects.set(property, answer);
    for (const [name, value] of others) if (name !== property) this.objects.set(name, value);
  }

  /** The last words given to Claude, instructions apart. */
  get last(): string {
    return this.asked.at(-1)?.turns.at(-1)?.content ?? '';
  }

  private answer(asked: Asked): { text: string } | Found | { error: string; reason?: string } {
    this.asked.push(asked);
    if (asked.webSearch) return this.found;
    const instructions = asked.turns[0]?.content ?? '';
    if (instructions.includes('Rispondi soltanto con un oggetto JSON')) {
      const [, value] =
        [...this.objects].find(([name]) => instructions.includes(`"${name}":`)) ?? [];
      return { text: `\`\`\`json\n${JSON.stringify(value?.())}\n\`\`\`` };
    }
    const beginning = asked.turns[1]?.content ?? '';
    const aside = this.asides.find(({ about }) => about.test(beginning));
    const reply = (aside?.replies ?? this.replies).shift() ?? 'Va bene.';
    const said = typeof reply === 'function' ? reply(asked) : reply;
    if (typeof said === 'string') return { text: said };
    if ('error' in said) return said;
    const tools = Array.isArray(said) ? said : [said];
    return { text: tools.map((tool) => toolCall(tool, asked)).join('\n') };
  }

  /** Puts this Claude in every page of a browser. */
  async enter(context: BrowserContext): Promise<void> {
    await context.exposeFunction('answerOfClaude', (asked: Asked) => this.answer(asked));
    await context.exposeFunction('savedFile', (filename: string, text: string) => {
      this.saved.push({ filename, text });
    });
    await context.addInitScript(() => {
      interface Told {
        text?: string;
        sources?: object[];
        error?: string;
        reason?: string;
      }
      const { answerOfClaude, savedFile } = window as unknown as {
        answerOfClaude: (asked: object) => Promise<Told>;
        savedFile: (filename: string, text: string) => Promise<void>;
      };
      const sample = async (
        turns: object,
        options: {
          onText: (progress: { text: string }) => void;
          modelTier?: string;
          webSearch: boolean;
          images?: Blob[];
        },
      ) => {
        const { onText, modelTier: tier, webSearch, images = [] } = options;
        const photos = await Promise.all(
          images.map(async (image) => {
            const { width, height } = await createImageBitmap(image);
            return { type: image.type, width, height, exif: (await image.text()).includes('Exif') };
          }),
        );
        const said = await answerOfClaude({ turns, photos, tier, webSearch });
        const { text = '', sources, error, reason } = said;
        if (error) throw Object.assign(new Error(error), { code: error, reason });
        for (let end = 0; end < text.length; end += 7) {
          onText({ text: text.slice(0, end + 7) });
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        return { text, truncated: false, ...(sources ? { sources } : {}) };
      };
      sample.limits = () =>
        Promise.resolve({
          maxPromptBytes: 262_144,
          webSearch: {},
          images: { maxCount: 4 },
          modelTiers: ['default', 'complex', 'quick', 'inherit'],
        });
      const downloads = {
        save: async ({ filename, data }: { filename: string; data: Blob }) =>
          savedFile(filename, await data.text()),
      };
      Object.assign(window, {
        claude: {
          use: (name: string) =>
            Promise.resolve(name === 'sample' ? sample : name === 'downloads' ? downloads : null),
        },
      });
    });
  }
}
