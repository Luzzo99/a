import { describe, expect, it, vi } from 'vitest';
import {
  AppError,
  backoffDelay,
  canonicalJson,
  collapseWhitespace,
  containsSecret,
  estimateTokens,
  extractUrls,
  mapLimit,
  normalizeUrl,
  plainText,
  redactCredentials,
  redactSecrets,
  retry,
  Semaphore,
  sleep,
  toAppError,
  truncate,
  withTimeout,
} from '../src';

describe('errors', () => {
  it('maps codes to HTTP status and retryability', () => {
    expect(new AppError('not_found', 'x').status).toBe(404);
    expect(new AppError('ai_unavailable', 'x').retryable).toBe(true);
    expect(new AppError('forbidden', 'x').retryable).toBe(false);
  });

  it('hides the message of unknown errors but keeps the cause', () => {
    const original = new Error('password=segreta at db:5432');
    const wrapped = toAppError(original);
    expect(wrapped.code).toBe('internal_error');
    expect(wrapped.message).not.toContain('segreta');
    expect(wrapped.cause).toBe(original);
  });

  it('recognises an aborted operation', () => {
    const aborted = Object.assign(new Error('aborted'), { name: 'AbortError' });
    expect(toAppError(aborted).code).toBe('cancelled');
  });
});

describe('async helpers', () => {
  it('retries retryable errors and then succeeds', async () => {
    const task = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new AppError('ai_unavailable', 'giù'))
      .mockResolvedValue('ok');
    await expect(retry(task, { attempts: 3, baseDelayMs: 1 })).resolves.toBe('ok');
    expect(task).toHaveBeenCalledTimes(2);
  });

  it('does not retry permanent errors', async () => {
    const task = vi.fn().mockRejectedValue(new AppError('forbidden', 'no'));
    await expect(retry(task, { attempts: 5, baseDelayMs: 1 })).rejects.toThrow('no');
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('gives up after the last attempt', async () => {
    const task = vi.fn().mockRejectedValue(new AppError('timeout', 'lento'));
    await expect(retry(task, { attempts: 3, baseDelayMs: 1 })).rejects.toThrow('lento');
    expect(task).toHaveBeenCalledTimes(3);
  });

  it('keeps the backoff between half and the whole ceiling', () => {
    expect(backoffDelay(1, 100, 1_000, () => 0)).toBe(50);
    expect(backoffDelay(3, 100, 1_000, () => 1)).toBe(400);
    expect(backoffDelay(10, 100, 1_000, () => 1)).toBe(1_000);
  });

  it('aborts the task when the timeout expires', async () => {
    let seen: AbortSignal | undefined;
    const pending = withTimeout(10, (signal) => {
      seen = signal;
      return new Promise<never>(() => undefined);
    });
    await expect(pending).rejects.toMatchObject({ code: 'timeout' });
    expect(seen?.aborted).toBe(true);
  });

  it('propagates the cancellation of the parent signal', async () => {
    const controller = new AbortController();
    const pending = withTimeout(5_000, (signal) => sleep(5_000, signal), controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow();
  });

  it('limits concurrency and preserves order', async () => {
    let active = 0;
    let peak = 0;
    const results = await mapLimit([5, 1, 3, 2], 2, async (value) => {
      active += 1;
      peak = Math.max(peak, active);
      await sleep(value);
      active -= 1;
      return value * 10;
    });
    expect(results).toEqual([50, 10, 30, 20]);
    expect(peak).toBe(2);
  });

  it('releases a semaphore permit also when the task fails', async () => {
    const semaphore = new Semaphore(1);
    await expect(semaphore.run(() => Promise.reject(new Error('ko')))).rejects.toThrow('ko');
    await expect(semaphore.run(() => Promise.resolve('ok'))).resolves.toBe('ok');
  });
});

describe('text helpers', () => {
  it('truncates with an ellipsis within the limit', () => {
    expect(truncate('abcdef', 4)).toBe('abc…');
    expect(truncate('abc', 4)).toBe('abc');
  });

  it('serialises equal objects to the same string', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: 3 } })).toBe(
      canonicalJson({ a: { c: 3, d: [2, { y: 2, z: 1 }] }, b: 1 }),
    );
    expect(canonicalJson({ a: [1, 2] })).not.toBe(canonicalJson({ a: [2, 1] }));
  });

  it('extracts and normalises URLs', () => {
    expect(extractUrls('Vedi https://example.com/a?b=1. E (http://test.it/x), ok')).toEqual([
      'https://example.com/a?b=1',
      'http://test.it/x',
    ]);
    expect(normalizeUrl('HTTPS://Example.com:443/a#frag')).toBe('https://example.com/a');
    expect(normalizeUrl('non un url')).toBeNull();
  });

  it('estimates more tokens for longer texts', () => {
    expect(estimateTokens('a'.repeat(350))).toBe(100);
  });
});

describe('plain text', () => {
  it('leaves only the words of a formatted answer', () => {
    expect(
      plainText(
        [
          '## Ecco il **piano**',
          '',
          '1. Prenota [il volo](https://esempio.it/a_(b)?c=1 "x"), poi *riposa*',
          '- [x] ~~Hotel~~ __confermato__',
          '> usa `npm start`',
          '```bash',
          'npm start',
          '```',
          '| Voce | Euro |',
          '| --- | ---: |',
        ].join('\n'),
      ),
    ).toBe(
      'Ecco il piano Prenota il volo, poi riposa Hotel confermato usa npm start npm start | Voce | Euro |',
    );
  });

  it('leaves out charts and prices, which the app draws', () => {
    const text = [
      'Hai speso di più per la casa.',
      '```chart',
      '{"type":"bar","labels":["Casa"],"series":[{"values":[800]}]}',
      '```',
      'Meno per l’auto.',
      '```offers',
      '{"product":"Auto","currency":"EUR","offers":[{"shop":"Uno","price":9000}]}',
      '```',
      '~~~js',
      'a',
      '~~~',
      '```chart',
      '{"type":',
    ];
    expect(plainText(text.join('\n'))).toBe('Hai speso di più per la casa. Meno per l’auto. a');
  });

  it('does not touch what only looks like formatting', () => {
    for (const text of ['2 * 3 * 4 = 24', 'il file mio_file_nuovo.txt', 'costa 5* o 6*', 'C# e F#'])
      expect(plainText(text)).toBe(text);
  });

  it('is quick on hostile texts', () => {
    const started = performance.now();
    for (const piece of ['**a', '[', '![a](', '|---', '_a ', '`', '- - ', '# '])
      plainText(piece.repeat(2_000));
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('hostile texts', () => {
  // The server prepares texts of this length between a request and the next: a slow one stops everybody.
  const pieces = [
    '```chart\n',
    '-',
    '|',
    ' ',
    '`',
    '*a',
    '[a](',
    'http://a.',
    'http://a)',
    '>',
    'password ',
    'eyJ',
  ];
  const endings = ['', 'x', '!', '\n', ')'];
  it.each([
    ['plainText', plainText, 5_000],
    ['collapseWhitespace', collapseWhitespace, 50_000],
    ['extractUrls', extractUrls, 50_000],
    ['redactSecrets', redactSecrets, 50_000],
    ['redactCredentials', redactCredentials, 50_000],
  ])('are read quickly by %s', (_name, read, length) => {
    for (const piece of pieces) {
      for (const ending of endings) {
        const text = piece.repeat(length / piece.length) + ending;
        const started = performance.now();
        read(text);
        const took = performance.now() - started;
        expect(took, `${piece} … ${JSON.stringify(ending)}`).toBeLessThan(400);
      }
    }
  });
});

describe('secret redaction', () => {
  it.each([
    ['chiave OpenAI', 'usa sk-proj-abcDEF1234567890abcDEF1234567890'], // secret-scan: allow
    ['JWT', 'token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJlMTIz'],
    ['carta di credito', 'la mia carta è 4111 1111 1111 1111'],
    ['password in italiano', 'la password è Gatto!2024'],
    ['password di un servizio', 'La password della banca è Cavallo!2024'],
    ['password fatta di lettere', 'La password di Netflix è gattino.'],
    ['PIN', 'Il PIN del bancomat è 4821'],
    ['CVV', 'cvv 123'],
    ['header', 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz'],
  ])('removes %s', (_label, text) => {
    expect(containsSecret(text)).toBe(true);
    expect(redactSecrets(text)).toContain('RIMOSS');
  });

  it.each([
    'Il mio numero di telefono è +39 333 123 4567',
    'Codice ordine 1234567890123',
    'Preferisco il caffè senza zucchero',
    'Ho dimenticato la password del computer',
    'La password del wifi è scritta sul frigorifero',
    'Ha messo un pin sulla mappa vicino a via Roma 12',
  ])('leaves ordinary text alone: %s', (text) => {
    expect(redactSecrets(text)).toBe(text);
  });

  it('takes only the keys out of a program, which must stay as it is', () => {
    const code =
      "const user = { password: 'prova1234', pin: 4821 };\nconst card = '4111111111111111';";
    expect(redactCredentials(code)).toBe(code);
    const key = `ghp_${'aB3dE6gH9j'.repeat(4)}`;
    expect(redactCredentials(`git push https://${key}@example.com\n${code}`)).toMatch(
      /^git push https:\/\/\[.*RIMOSS.*\]@example\.com\nconst user/,
    );
  });
});
