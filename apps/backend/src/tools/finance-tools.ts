import { AppError } from '@jarvis/shared';
import { DateSchema } from '@jarvis/types';
import { z } from 'zod';
import { dayOf } from '../core/time';
import { say, tool } from './define';

const Currency = z
  .string()
  .regex(/^[A-Z]{3}$/)
  .describe('Codice ISO della valuta, per esempio EUR');

function money(amount: number, currency: string): string {
  return `${amount.toFixed(2)} ${currency}`;
}

const euros = (cents: number) => Math.round(cents) / 100;

/** Monthly payment of a loan with constant instalments. */
export function loanPayment(principal: number, yearlyRate: number, months: number): number {
  const rate = yearlyRate / 100 / 12;
  return rate === 0 ? principal / months : (principal * rate) / (1 - (1 + rate) ** -months);
}

/** Value of an initial sum plus a deposit at the end of every month. */
export function futureValue(
  initial: number,
  monthly: number,
  yearlyRate: number,
  months: number,
): number {
  const rate = yearlyRate / 100 / 12;
  const growth = (1 + rate) ** months;
  return initial * growth + monthly * (rate === 0 ? months : (growth - 1) / rate);
}

/** Monthly deposit needed to reach a target. */
export function depositFor(
  target: number,
  initial: number,
  yearlyRate: number,
  months: number,
): number {
  const missing = target - futureValue(initial, 0, yearlyRate, months);
  return Math.max(0, missing / futureValue(0, 1, yearlyRate, months));
}

export const financeTools = [
  tool({
    name: 'finance_add',
    title: { it: 'Registra un movimento', en: 'Record a transaction' },
    description:
      "Registra un'entrata o un'uscita nel registro personale dell'utente. Non muove denaro.",
    input: z.object({
      kind: z.enum(['income', 'expense']),
      amount: z.number().positive().max(100_000_000).describe('Importo con decimali, senza segno'),
      currency: Currency.default('EUR'),
      category: z.string().min(1).max(60).describe('Una parola, per esempio "spesa" o "stipendio"'),
      description: z.string().max(300).default(''),
      date: DateSchema.optional().describe('AAAA-MM-GG. Se manca, oggi'),
    }),
    risk: 'write_internal',
    forAnyone: true,
    summarize: ({ kind, amount, currency, category }, locale) =>
      say(
        locale,
        `Registrare ${kind === 'income' ? "un'entrata" : "un'uscita"} di ${money(amount, currency)} (${category})`,
        `Record ${kind === 'income' ? 'an income' : 'an expense'} of ${money(amount, currency)} (${category})`,
      ),
    execute: async (input, context) => {
      const { services, userId, now, timezone } = context;
      const cents = Math.round(input.amount * 100);
      if (cents < 1) throw new AppError('validation_error', "L'importo è troppo piccolo");
      const transaction = await services.finance.create(userId, {
        kind: input.kind,
        amountCents: cents,
        currency: input.currency,
        category: input.category,
        description: input.description,
        occurredOn: input.date ?? dayOf(now, timezone),
      });
      await services.provenance.mark(transaction.id, context);
      return {
        content: {
          id: transaction.id,
          recorded: money(euros(cents), input.currency),
          date: transaction.occurredOn,
        },
      };
    },
  }),

  tool({
    name: 'finance_list',
    title: { it: 'Leggi i movimenti', en: 'Read transactions' },
    description: "Elenca entrate e uscite registrate dall'utente, dalla più recente.",
    input: z.object({
      from: DateSchema.optional(),
      to: DateSchema.optional(),
      category: z.string().max(60).optional(),
    }),
    risk: 'read_internal',
    summarize: (_input, locale) => say(locale, 'Leggo i movimenti', 'Reading transactions'),
    execute: async (input, context) => {
      const { services, userId } = context;
      const { items, nextCursor } = await services.finance.list(userId, { ...input, limit: 100 });
      return {
        content: {
          transactions: items.map((item) => ({
            date: item.occurredOn,
            kind: item.kind,
            amount: money(euros(item.amountCents), item.currency),
            category: item.category,
            description: item.description || undefined,
          })),
          note: nextCursor
            ? 'Ci sono altri movimenti: restringi il periodo oppure usa finance_summary per i totali.'
            : undefined,
        },
        source: 'movimenti creati da contenuti esterni',
        untrusted: await services.provenance.anyUntrusted(context, items),
      };
    },
  }),

  tool({
    name: 'finance_summary',
    title: { it: 'Riepilogo finanziario', en: 'Financial summary' },
    description:
      'Totali di entrate e uscite in un periodo, per categoria e per valuta, con il saldo.',
    input: z.object({ from: DateSchema, to: DateSchema }),
    risk: 'read_internal',
    summarize: ({ from, to }, locale) =>
      say(locale, `Calcolo i totali dal ${from} al ${to}`, `Totals from ${from} to ${to}`),
    execute: async ({ from, to }, { services, userId }) => ({
      content: (await services.finance.summaries(userId, from, to)).map((summary) => ({
        currency: summary.currency,
        income: euros(summary.incomeCents),
        expense: euros(summary.expenseCents),
        balance: euros(summary.incomeCents - summary.expenseCents),
        byCategory: summary.byCategory.map(({ category, kind, totalCents }) => ({
          category,
          kind,
          total: euros(totalCents),
        })),
      })),
    }),
  }),

  tool({
    name: 'finance_calculate',
    title: { it: 'Calcolo finanziario', en: 'Financial calculation' },
    description:
      'Calcoli esatti con capitalizzazione mensile. loan: rata e interessi di un prestito; savings: quanto diventa un risparmio; deposit: quanto versare ogni mese per raggiungere una cifra.',
    input: z.object({
      operation: z.enum(['loan', 'savings', 'deposit']),
      amount: z
        .number()
        .min(0)
        .max(1e9)
        .describe('loan: capitale; savings: somma iniziale; deposit: cifra da raggiungere'),
      yearlyRate: z.number().min(0).max(100).describe('Tasso annuo in percentuale'),
      months: z.number().int().min(1).max(600),
      monthly: z.number().min(0).max(1e8).default(0).describe('savings: versamento mensile'),
      initial: z.number().min(0).max(1e9).default(0).describe('deposit: somma già disponibile'),
    }),
    risk: 'read_internal',
    forAnyone: true,
    summarize: (_input, locale) => say(locale, 'Eseguo un calcolo', 'Running a calculation'),
    execute: async ({ operation, amount, yearlyRate, months, monthly, initial }) => {
      const round = (value: number) => Math.round(value * 100) / 100;
      if (operation === 'loan') {
        const payment = loanPayment(amount, yearlyRate, months);
        return {
          content: {
            monthlyPayment: round(payment),
            totalPaid: round(payment * months),
            totalInterest: round(payment * months - amount),
          },
        };
      }
      if (operation === 'savings') {
        const final = futureValue(amount, monthly, yearlyRate, months);
        const paid = amount + monthly * months;
        return {
          content: { finalValue: round(final), paid: round(paid), interest: round(final - paid) },
        };
      }
      return {
        content: { monthlyDeposit: round(depositFor(amount, initial, yearlyRate, months)) },
      };
    },
  }),

  tool({
    name: 'exchange_rate',
    title: { it: 'Cambio valuta', en: 'Exchange rate' },
    description:
      'Converte un importo con i cambi di riferimento della Banca Centrale Europea, aggiornati nei giorni lavorativi.',
    input: z.object({
      amount: z.number().positive().max(1e12).default(1),
      from: Currency,
      to: Currency,
    }),
    risk: 'read_external',
    forAnyone: true,
    scopes: ['web:read'],
    summarize: ({ amount, from, to }, locale) =>
      say(
        locale,
        `Convertire ${amount} ${from} in ${to} con i cambi della BCE`,
        `Convert ${amount} ${from} to ${to} with ECB rates`,
      ),
    execute: async ({ amount, from, to }, { services, signal }) => {
      const result = await services.rates.convert(amount, from, to, signal);
      return {
        content: {
          result: money(result.amount, to),
          rate: `1 ${from} = ${Number(result.rate.toPrecision(6))} ${to}`,
          date: result.date,
          source: 'Banca Centrale Europea',
        },
      };
    },
  }),
];
