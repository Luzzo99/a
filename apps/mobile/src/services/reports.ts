import { API, ReportReasonSchema, type ReportRequest } from '@jarvis/types';
import { t } from '@/i18n';
import { choose, prompt, showError, showToast } from '@/stores/feedback';
import { api } from './session';

/** Tells whoever runs the server that JARVIS should not have written something. */
export async function reportAnswer(kind: ReportRequest['kind'], id: string): Promise<void> {
  const reason = await choose({
    title: t('report.title'),
    message: t('report.text'),
    choices: ReportReasonSchema.options.map((value) => ({
      value,
      label: t(`report.reasons.${value}`),
    })),
  });
  if (!reason) return;
  const note = await prompt({
    title: t(`report.reasons.${reason}`),
    placeholder: t('report.note'),
    action: t('report.send'),
    optional: true,
  });
  if (note === null) return;
  try {
    await api.call(API.createReport, { body: { kind, id, reason, note } });
    showToast(t('report.sent'), { tone: 'success' });
  } catch (error) {
    showError(error);
  }
}
