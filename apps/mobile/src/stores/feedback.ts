import { isAppError } from '@jarvis/shared';
import { router } from 'expo-router';
import { create } from 'zustand';
import { describeError } from '@/services/errors';

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'success' | 'error';
  onPress?: () => void;
  /** It stays at least up to then: while it is being said, for example. */
  until?: Promise<void>;
  /** JARVIS says it himself: a screen reader has nothing to add. */
  isSaid?: boolean;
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
      /** A code of the app that makes them, which the phone may know how to write by itself. */
      oneTimeCode: boolean;
      inputMode: 'text' | 'url';
      /** An empty text is an answer too. */
      optional: boolean;
      placeholder: string;
      onSubmit: (text: string) => void;
    }
);

interface FeedbackState {
  /** The oldest first. A new one must not hide what nobody has had the time to read. */
  toasts: Toast[];
  dialog: DialogRequest | null;
}
export const useFeedback = create<FeedbackState>(() => ({ toasts: [], dialog: null }));

const MAX_TOASTS = 3;
let nextId = 0;

export function showToast(text: string, options: Partial<Omit<Toast, 'id' | 'text'>> = {}): void {
  useFeedback.setState(({ toasts }) => {
    // The same words again only make it stay longer.
    const same = toasts.find((toast) => toast.text === text);
    const id = same?.id ?? (nextId += 1);
    const toast: Toast = { tone: 'info', ...options, id, text };
    return { toasts: [...toasts.filter((other) => other !== same), toast].slice(-MAX_TOASTS) };
  });
}

export function closeToast(id: number): void {
  useFeedback.setState(({ toasts }) => ({ toasts: toasts.filter((toast) => toast.id !== id) }));
}

export function showError(error: unknown): void {
  // Here the answer is a choice to make, not something that went wrong.
  if (isAppError(error) && error.code === 'consent_required') router.push('/consent');
  else showToast(describeError(error), { tone: 'error' });
}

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
  oneTimeCode?: boolean;
  inputMode?: 'text' | 'url';
  optional?: boolean;
  placeholder?: string;
}): Promise<string | null> =>
  open<string | null>(null, (answer) => ({
    kind: 'prompt',
    initial: '',
    secure: false,
    oneTimeCode: false,
    inputMode: 'text',
    optional: false,
    placeholder: '',
    ...options,
    onSubmit: (text) => answer(text),
    onClose: () => undefined,
  }));
