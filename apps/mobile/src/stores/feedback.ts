import { create } from 'zustand';
import { describeError } from '@/services/errors';

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'success' | 'error';
  onPress?: () => void;
}

export interface Choice<T> {
  value: T;
  label: string;
  description?: string;
  destructive?: boolean;
}

export type DialogRequest = {
  title: string;
  message?: string;
  onClose: () => void;
} & (
  | { kind: 'confirm'; action: string; destructive: boolean; onConfirm: () => void }
  | {
      kind: 'choose';
      choices: Choice<unknown>[];
      selected: unknown;
      onChoose: (value: never) => void;
    }
  | {
      kind: 'prompt';
      action: string;
      initial: string;
      secure: boolean;
      placeholder: string;
      onSubmit: (text: string) => void;
    }
);

interface FeedbackState {
  toast: Toast | null;
  dialog: DialogRequest | null;
}
export const useFeedback = create<FeedbackState>(() => ({ toast: null, dialog: null }));

let nextId = 0;

export function showToast(
  text: string,
  { tone = 'info', onPress }: { tone?: Toast['tone']; onPress?: () => void } = {},
): void {
  nextId += 1;
  useFeedback.setState({ toast: { id: nextId, text, tone, ...(onPress ? { onPress } : {}) } });
}

export const showError = (error: unknown) => showToast(describeError(error), { tone: 'error' });

/** Shows a dialog and waits for its answer. A dialog that takes its place answers for it. */
function open<T>(empty: T, build: (answer: (value: T) => void) => DialogRequest): Promise<T> {
  useFeedback.getState().dialog?.onClose();
  return new Promise((resolve) => {
    const answer = (value: T) => {
      useFeedback.setState({ dialog: null });
      resolve(value);
    };
    useFeedback.setState({ dialog: { ...build(answer), onClose: () => answer(empty) } });
  });
}

export const confirm = (options: {
  title: string;
  message?: string;
  action: string;
  destructive?: boolean;
}): Promise<boolean> =>
  open(false, (answer) => ({
    kind: 'confirm',
    destructive: false,
    ...options,
    onConfirm: () => answer(true),
    onClose: () => undefined,
  }));

export const choose = <T>(options: {
  title: string;
  message?: string;
  choices: Choice<T>[];
  selected?: T;
}): Promise<T | undefined> =>
  open<T | undefined>(undefined, (answer) => ({
    kind: 'choose',
    title: options.title,
    ...(options.message ? { message: options.message } : {}),
    choices: options.choices,
    selected: options.selected,
    onChoose: (value: T) => answer(value),
    onClose: () => undefined,
  }));

export const prompt = (options: {
  title: string;
  message?: string;
  action: string;
  initial?: string;
  secure?: boolean;
  placeholder?: string;
}): Promise<string | null> =>
  open<string | null>(null, (answer) => ({
    kind: 'prompt',
    initial: '',
    secure: false,
    placeholder: '',
    ...options,
    onSubmit: (text) => answer(text),
    onClose: () => undefined,
  }));
