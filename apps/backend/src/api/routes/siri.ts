import { API, type ErrorCode, type Locale } from '@jarvis/types';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { Container } from '../../container';
import { say } from '../../core/language';
import { storableText } from '../../core/storable';
import { notLinked, type SiriAnswer } from '../../orchestrator/siri-questions';
import { knownError } from '../errors';
import type { Router } from '../router';

const CREATE_LIMIT = { limit: 20, windowSeconds: 3_600 };
const MOST_BYTES = 32 * 1024;

/** The shortcut of Siri as the app sees it. Its questions come from `siriDoor`. */
export function siriRoutes(router: Router, { siriCommands, siriQuestions }: Container): void {
  router.on(API.getSiri, async ({ user }) => ({ command: await siriCommands.get(user.id) }));
  router.on(
    API.createSiri,
    async ({ user, sessionId, ip }) => {
      const created = await siriCommands.create(user, sessionId, ip);
      // Whoever makes another one may not trust what has been asked with the one of before.
      await siriQuestions.stopAll(user.id);
      return created;
    },
    { limit: CREATE_LIMIT },
  );
  router.on(API.updateSiri, async ({ user, body, ip }) => ({
    command: await siriCommands.update(user.id, body.tellsAll, ip),
  }));
  router.on(API.removeSiri, async ({ user, ip }) => {
    await siriCommands.remove(user.id, ip);
    await siriQuestions.stopAll(user.id);
  });
}

/** Whoever has put the key among the words, or has sent the clipboard, has said nothing. */
const HOLDS_KEY = /jvs_[\w-]{20,}/;

/** The words, whatever the shortcut calls them and however it sends them: a file, a form or a JSON. */
function wordsIn(body: Buffer, type: string): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    return '';
  }
  const boundary = /^multipart\/.*boundary="?([^";]+)/i.exec(type)?.[1];
  if (boundary) {
    const parts = text.split(`--${boundary}`).map((part) => part.split('\r\n\r\n').slice(1));
    text = parts.map((part) => part.join('\r\n\r\n')).find((part) => part.trim()) ?? '';
  } else if (/x-www-form-urlencoded/i.test(type)) {
    text = [...new URLSearchParams(text).values()].find((value) => value.trim()) ?? '';
  } else if (/^\s*[[{"]/.test(text)) {
    try {
      text = firstText(JSON.parse(text));
    } catch {
      // Words that only look like a JSON.
    }
  }
  const words = storableText(text).trim();
  return HOLDS_KEY.test(words) ? '' : words;
}

function firstText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value !== 'object' || value === null) return '';
  return (
    Object.values(value)
      .map(firstText)
      .find((text) => text.trim()) ?? ''
  );
}

/** Before knowing who is asking: the language of the phone. */
const languageOf = ({ headers }: FastifyRequest): Locale =>
  /^en\b/i.test(headers['accept-language'] ?? '') ? 'en' : 'it';

/** What went wrong before knowing who is asking, and how JARVIS speaks to them. */
function describe(locale: Locale, code: ErrorCode): string {
  switch (code) {
    case 'rate_limited':
      return say(
        locale,
        'Troppe domande in poco tempo: si può riprovare tra un minuto.',
        'Too many questions in a short time: they can start again in a minute.',
      );
    case 'payload_too_large':
      return say(locale, 'È troppo lunga per me.', 'That is too long for me.');
    default:
      return say(
        locale,
        'Qualcosa in JARVIS non ha funzionato: si può riprovare tra poco.',
        'Something in JARVIS did not work: it can be tried again shortly.',
      );
  }
}

/**
 * Where the shortcut of an iPhone brings the questions asked through Siri. It says aloud whatever it is
 * given, and may stop at any status but one: every answer is a sentence, and a success.
 */
export function siriDoor(container: Container): FastifyPluginAsync {
  const { config, limiter, siriCommands, siriQuestions } = container;
  const general = { limit: config.rateLimitPerMinute, windowSeconds: 60 };
  const tell = (request: FastifyRequest, reply: FastifyReply, answer: SiriAnswer) => {
    request.log.info({ outcome: answer.outcome }, 'siri');
    return reply.code(200).type('text/plain; charset=utf-8').send(answer.words);
  };

  return async (door) => {
    door.removeAllContentTypeParsers();
    door.addContentTypeParser(
      '*',
      { parseAs: 'buffer', bodyLimit: MOST_BYTES },
      (_request, body, done) => done(null, body),
    );
    door.setErrorHandler((error, request, reply) => {
      const words = describe(languageOf(request), knownError(error, request).code);
      void tell(request, reply, { outcome: 'failed', words });
    });
    door.route<{ Params: { '*': string } }>({
      method: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      url: '/v1/ask/*',
      handler: async (request, reply) => {
        const left = new AbortController();
        reply.raw.once('close', () => {
          if (!reply.raw.writableFinished) left.abort();
        });
        await limiter.consume('address', request.ip, general);
        const isBrowser = (request.headers.accept ?? '').includes('text/html');
        const caller = await siriCommands.find(request.params['*']);
        if (!caller) {
          const words = notLinked(languageOf(request), isBrowser);
          return tell(request, reply, { outcome: 'refused', words });
        }
        if (!caller.isAlone) {
          return tell(request, reply, await siriQuestions.unfinished(caller, 'address'));
        }
        // Never a question: a link is also opened by who only wants to look at it.
        if (request.method === 'GET' || request.method === 'HEAD') {
          const problem = isBrowser ? 'action' : 'method';
          return tell(request, reply, await siriQuestions.unfinished(caller, problem));
        }
        const body = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
        const words = wordsIn(body, request.headers['content-type'] ?? '');
        return tell(request, reply, await siriQuestions.ask(caller, words, left.signal));
      },
    });
  };
}
