import { AppError } from '@jarvis/shared';
import {
  DateSchema,
  type CreateTransactionRequestSchema,
  type FinanceSummary,
  type Page,
  type PageQuery,
  type Transaction,
} from '@jarvis/types';
import { z } from 'zod';
import type { Database } from './client';

interface TransactionRow {
  id: string;
  kind: Transaction['kind'];
  amount_cents: number;
  currency: string;
  category: string;
  description: string;
  occurred_on: string;
  created_at: Date;
}

const DayCursorSchema = z.tuple([DateSchema, z.uuid()]);

function decodeDayCursor(value: string | undefined): [string, string] | null {
  if (!value) return null;
  try {
    return DayCursorSchema.parse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')));
  } catch {
    throw new AppError('validation_error', 'Cursore non valido');
  }
}

function toTransaction(row: TransactionRow): Transaction {
  return {
    id: row.id,
    kind: row.kind,
    amountCents: row.amount_cents,
    currency: row.currency,
    category: row.category,
    description: row.description,
    occurredOn: row.occurred_on,
    createdAt: row.created_at.toISOString(),
  };
}

/** Income and expenses written down by the user. Amounts are integers in cents. */
export class FinanceRepository {
  constructor(private readonly db: Database) {}

  async list(
    userId: string,
    query: PageQuery & { from?: string; to?: string; category?: string },
  ): Promise<Page<Transaction>> {
    const cursor = decodeDayCursor(query.cursor);
    const { rows } = await this.db.query<TransactionRow>(
      `select * from transactions
       where user_id = $1 and ($2::date is null or occurred_on >= $2)
         and ($3::date is null or occurred_on <= $3) and ($4::text is null or category = lower($4))
         and ($5::date is null or (occurred_on, id) < ($5, $6::uuid))
       order by occurred_on desc, id desc limit $7`,
      [
        userId,
        query.from ?? null,
        query.to ?? null,
        query.category ?? null,
        cursor?.[0] ?? null,
        cursor?.[1] ?? null,
        query.limit + 1,
      ],
    );
    const visible = rows.slice(0, query.limit);
    const last = visible.at(-1);
    return {
      items: visible.map(toTransaction),
      nextCursor:
        rows.length > query.limit && last
          ? Buffer.from(JSON.stringify([last.occurred_on, last.id])).toString('base64url')
          : null,
    };
  }

  async create(
    userId: string,
    input: z.output<typeof CreateTransactionRequestSchema>,
  ): Promise<Transaction> {
    const { rows } = await this.db.query<TransactionRow>(
      `insert into transactions (user_id, kind, amount_cents, currency, category, description, occurred_on)
       values ($1, $2, $3, $4, lower($5), $6, $7) returning *`,
      [
        userId,
        input.kind,
        input.amountCents,
        input.currency,
        input.category,
        input.description,
        input.occurredOn,
      ],
    );
    return toTransaction(rows[0] as TransactionRow);
  }

  async delete(userId: string, id: string): Promise<void> {
    const { rowCount } = await this.db.query(
      'delete from transactions where user_id = $1 and id = $2',
      [userId, id],
    );
    if (rowCount === 0) throw new AppError('not_found', 'Movimento non trovato');
  }

  /** Totals of a period, one entry for each currency: amounts are never summed across them. */
  async summaries(userId: string, from: string, to: string): Promise<FinanceSummary[]> {
    const { rows } = await this.db.query<{
      currency: string;
      category: string;
      kind: Transaction['kind'];
      total: number;
    }>(
      `select currency, category, kind, sum(amount_cents)::bigint as total from transactions
       where user_id = $1 and occurred_on between $2 and $3
       group by currency, category, kind order by total desc`,
      [userId, from, to],
    );
    const byCurrency = new Map<string, FinanceSummary>();
    for (const row of rows) {
      const summary = byCurrency.get(row.currency) ?? {
        currency: row.currency,
        from,
        to,
        incomeCents: 0,
        expenseCents: 0,
        byCategory: [],
      };
      summary[row.kind === 'income' ? 'incomeCents' : 'expenseCents'] += row.total;
      summary.byCategory.push({ category: row.category, kind: row.kind, totalCents: row.total });
      byCurrency.set(row.currency, summary);
    }
    return [...byCurrency.values()].sort(
      (a, b) => b.incomeCents + b.expenseCents - (a.incomeCents + a.expenseCents),
    );
  }
}
