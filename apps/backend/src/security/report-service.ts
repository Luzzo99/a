import { truncate, type Logger } from '@jarvis/shared';
import type { ReportReason, ReportRequestSchema } from '@jarvis/types';
import type { z } from 'zod';
import type { Database } from '../database/client';
import type { Mailer } from '../notifications/mailer';
import type { AnswerService } from '../orchestrator/answer-service';

const REASON_TEXT: Record<ReportReason, string> = {
  offensive: 'offensiva',
  dangerous: 'pericolosa',
  wrong: 'sbagliata',
  other: 'altro motivo',
};

/** The reports are always kept in the database: the mail only tells that there is a new one. */
const MAX_MAIL_CHARS = 20_000;

/** Answers that somebody says JARVIS should not have given. */
export class ReportService {
  constructor(
    private readonly options: {
      db: Database;
      answers: AnswerService;
      mailer: Mailer;
      supportEmail: string | null;
      logger: Logger;
    },
  ) {}

  async create(userId: string, input: z.output<typeof ReportRequestSchema>): Promise<void> {
    const { db, answers, logger } = this.options;
    const { content } = await answers.get(userId, input);
    const { rows } = await db.query<{ id: string }>(
      `insert into reports (user_id, kind, target_id, reason, note, content)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [userId, input.kind, input.id, input.reason, input.note, content],
    );
    const { id } = rows[0] as { id: string };
    logger.warn({ reportId: id, reason: input.reason }, 'an answer was reported');
    this.tell(id, input, content);
  }

  /** In the background: who reports an answer does not have to wait for the mail server. */
  private tell(id: string, input: { reason: ReportReason; note: string }, content: string): void {
    const { mailer, supportEmail, logger } = this.options;
    if (!supportEmail || !mailer.available) return;
    mailer
      .send({
        to: supportEmail,
        subject: `JARVIS: risposta segnalata (${REASON_TEXT[input.reason]})`,
        text: [
          `Un utente ha segnalato una risposta di JARVIS. Motivo: ${REASON_TEXT[input.reason]}.`,
          input.note && `Commento:\n${input.note}`,
          `Risposta:\n${truncate(content, MAX_MAIL_CHARS)}`,
          `Segnalazione ${id}, conservata nella tabella "reports".`,
        ]
          .filter(Boolean)
          .join('\n\n'),
      })
      .catch((error: unknown) => logger.error({ err: error, reportId: id }, 'report not sent'));
  }
}
