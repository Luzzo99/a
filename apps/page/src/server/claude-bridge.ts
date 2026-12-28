import {
  CHANGING_PART,
  type AskClaude,
  type AskOptions,
  type ClaudeAnswer,
  type ClaudeCall,
} from '@jarvis/ai-engine';
import { AppError, Semaphore } from '@jarvis/shared';
import type { ErrorCode } from '@jarvis/types';
import type { FromServer, PageCall, ToServer } from '../messages';

/** How many answers are asked together: each one spends the plan of whoever is looking. */
const AT_ONCE = 2;

const FAILURES = new Map<string, [ErrorCode, string]>([
  ['cancelled', ['cancelled', 'Operazione annullata']],
  ['refused', ['ai_refused', 'Claude ha preferito non rispondere a questa richiesta']],
  [
    'usage_limit',
    [
      'ai_rate_limited',
      'Hai raggiunto il limite di utilizzo di Claude previsto dal tuo piano. Riprova più tardi.',
    ],
  ],
  [
    'rate_limited',
    [
      'ai_rate_limited',
      'Claude ha ricevuto troppe richieste in poco tempo. Aspetta un minuto e riprova.',
    ],
  ],
  [
    'not_granted',
    [
      'ai_unavailable',
      'Per rispondere mi serve il tuo permesso di usare Claude. Riprova e scegli di consentirlo.',
    ],
  ],
  [
    'prompt_too_large',
    ['ai_unavailable', 'La conversazione è diventata troppo lunga: iniziane una nuova.'],
  ],
  [
    'session_expired',
    ['ai_unavailable', 'La pagina è aperta da troppo tempo: chiudila e riaprila.'],
  ],
  ['image_rejected', ['unsupported_media_type', 'Claude non riesce ad aprire una delle foto']],
  ['images_unavailable', ['unsupported_media_type', 'Qui Claude non può guardare le foto']],
  ['missing', ['ai_unavailable', 'Qui Claude non può rispondere: apri la pagina da claude.ai.']],
]);

/** Repeating is up to the person: a call that fails is never made again by itself. */
export function failureOf(code: string): AppError {
  const [known, message] = FAILURES.get(code) ?? [
    'ai_unavailable',
    'Claude non ha risposto. Riprova.',
  ];
  return new AppError(known, message, { retryable: false, details: { reason: code } });
}

/** A page has only the conversation to say things with: the instructions are its beginning. */
function pageCall({ instructions, context, turns, photos, tier, webSearch }: ClaudeCall): PageCall {
  const content = `Queste sono le tue istruzioni. I messaggi successivi sono il lavoro da svolgere.\n\n${instructions}${
    context && CHANGING_PART + context
  }`;
  return { turns: [{ role: 'user', content }, ...turns], photos, tier, webSearch };
}

interface Call {
  resolve: (answer: ClaudeAnswer) => void;
  reject: (error: AppError) => void;
  onText: AskOptions['onText'];
}

/** Only the page can ask Claude: here the server gives it the questions and waits for the answers. */
export class ClaudeBridge {
  private readonly calls = new Map<number, Call>();
  private readonly slots = new Semaphore(AT_ONCE);
  private last = 0;

  constructor(private readonly post: (message: FromServer) => void) {}

  readonly ask: AskClaude = (call, options = {}) =>
    this.slots.run(async () => {
      const { signal, onText } = options;
      if (signal?.aborted) throw failureOf('cancelled');
      const id = (this.last += 1);
      const abort = () => {
        this.post({ type: 'claude.abort', id });
        this.calls.get(id)?.reject(failureOf('cancelled'));
      };
      signal?.addEventListener('abort', abort, { once: true });
      try {
        return await new Promise<ClaudeAnswer>((resolve, reject) => {
          this.calls.set(id, { resolve, reject, onText });
          this.post({ type: 'claude.call', id, call: pageCall(call) });
        });
      } finally {
        this.calls.delete(id);
        signal?.removeEventListener('abort', abort);
      }
    });

  receive(message: Extract<ToServer, { type: `claude.${string}` }>): void {
    const call = this.calls.get(message.id);
    if (!call) return;
    if (message.type === 'claude.text') call.onText?.(message.text);
    else if (message.type === 'claude.answer') call.resolve(message.answer);
    else call.reject(failureOf(message.code));
  }
}
