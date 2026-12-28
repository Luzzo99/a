import { drawingsAsTables } from '@jarvis/shared';
import { API, type AnswerReference, type Locale } from '@jarvis/types';
import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { i18n, t } from '@/i18n';
import { showError, showToast } from '@/stores/feedback';
import { call, refresh } from './query';

/** Copies an answer. Where it is going nobody draws charts and prices, so they become tables. */
export async function copyAnswer(text: string): Promise<void> {
  const words = {
    label: t('chart.label'),
    value: t('chart.value'),
    shop: t('offers.shop'),
    price: t('offers.price'),
    shipping: t('offers.shipping'),
    total: t('offers.total'),
    notes: t('offers.notes'),
    free: t('offers.free'),
    unknown: t('offers.unknown'),
  };
  await Clipboard.setStringAsync(drawingsAsTables(text, words, i18n.language as Locale));
  showToast(t('common.copied'));
}

/** Keeps an answer among the documents, with its sources. */
export async function saveAnswer(reference: AnswerReference): Promise<void> {
  try {
    const { id } = await call(API.saveAnswer, { body: reference });
    refresh(API.listDocuments, API.searchDocuments);
    showToast(t('documents.savedAnswer'), {
      tone: 'success',
      onPress: () => router.push({ pathname: '/documents/[id]', params: { id } }),
    });
  } catch (error) {
    showError(error);
  }
}
