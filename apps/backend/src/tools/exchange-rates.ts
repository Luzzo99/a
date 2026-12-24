import { AppError, type Clock } from '@jarvis/shared';

/** Reference rates published every working day by the European Central Bank. */
export const ECB_URL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
const CACHE_MS = 60 * 60_000;

interface Rates {
  date: string;
  /** Units of each currency for one euro. */
  perEuro: Map<string, number>;
  readAt: number;
}

export class ExchangeRates {
  private cached: Rates | null = null;

  constructor(
    private readonly clock: Clock,
    private readonly url = ECB_URL,
  ) {}

  private async load(signal: AbortSignal): Promise<Rates> {
    const now = this.clock().getTime();
    if (this.cached && now - this.cached.readAt < CACHE_MS) return this.cached;
    let xml: string;
    try {
      const response = await fetch(this.url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      xml = await response.text();
    } catch (error) {
      signal.throwIfAborted();
      throw new AppError(
        'integration_error',
        'I cambi della Banca Centrale Europea non sono raggiungibili in questo momento',
        { cause: error },
      );
    }
    const date = /time=['"](\d{4}-\d{2}-\d{2})['"]/.exec(xml)?.[1];
    const perEuro = new Map([['EUR', 1]]);
    for (const [, currency, rate] of xml.matchAll(
      /currency=['"]([A-Z]{3})['"]\s+rate=['"]([\d.]+)['"]/g,
    )) {
      perEuro.set(currency as string, Number(rate));
    }
    if (!date || perEuro.size < 2) {
      throw new AppError('integration_error', 'I cambi ricevuti non sono leggibili', {
        retryable: false,
      });
    }
    this.cached = { date, perEuro, readAt: now };
    return this.cached;
  }

  async convert(
    amount: number,
    from: string,
    to: string,
    signal: AbortSignal,
  ): Promise<{ amount: number; rate: number; date: string }> {
    const { date, perEuro } = await this.load(signal);
    const source = perEuro.get(from);
    const target = perEuro.get(to);
    if (!source || !target) {
      throw new AppError(
        'validation_error',
        `La BCE non pubblica il cambio di ${source ? to : from}. Disponibili: ${[...perEuro.keys()].sort().join(', ')}`,
      );
    }
    const rate = target / source;
    return { amount: Math.round(amount * rate * 100) / 100, rate, date };
  }
}
