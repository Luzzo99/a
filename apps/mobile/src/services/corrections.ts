import { CorrectionReasonSchema, type Message } from '@jarvis/types';
import { t } from '@/i18n';
import type { Outgoing } from '@/stores/chat';
import { choose, prompt } from '@/stores/feedback';

/** Asks what is wrong with an answer. It gives what to send, or nothing if the user gives up. */
export async function askCorrection(
  { id }: Message,
  { learns }: { learns: boolean },
): Promise<Outgoing | null> {
  const reason = await choose({
    title: t('correction.title'),
    message: t(learns ? 'correction.text' : 'correction.textForgetful'),
    choices: CorrectionReasonSchema.options.map((value) => ({
      value,
      label: t(`correction.reasons.${value}`),
    })),
  });
  if (!reason) return null;
  const content = await prompt({
    title: t(`correction.reasons.${reason}`),
    placeholder: t(`correction.hints.${reason}`),
    action: t('correction.send'),
    // By itself it does not say what to change.
    optional: reason !== 'other',
  });
  if (content === null) return null;
  return { content, attachments: [], correction: { messageId: id, reason } };
}
