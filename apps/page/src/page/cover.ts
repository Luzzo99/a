import { texts } from './texts';

/** What is seen in place of the app, while there is none or when it cannot be used. */

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const cover = element('opening');
const text = element('opening-text');
const progress = element<HTMLProgressElement>('opening-progress');
const actions = element('opening-actions');
progress.setAttribute('aria-label', texts.progress);

const FADING_MS = 400;

/** Puts it over the app, which meanwhile nobody can reach with the keyboard or by listening either. */
function show(message: string): void {
  text.textContent = message;
  actions.replaceChildren();
  cover.classList.remove('leaving');
  if (!cover.isConnected) document.body.append(cover);
  element('root').inert = true;
}

/** How much of what is being done is ready, from 0 to 1. Null when nobody can tell. */
export function wait(message: string, done: number | null): void {
  show(message);
  progress.hidden = done === null;
  progress.value = done ?? 0;
}

/** Shows a text and waits for what the person decides. */
export function ask<T extends string>(message: string, choices: Record<T, string>): Promise<T> {
  show(message);
  progress.hidden = true;
  return new Promise((resolve) => {
    actions.replaceChildren(
      ...Object.entries<string>(choices).map(([choice, label]) => {
        const button = document.createElement('button');
        button.textContent = label;
        button.addEventListener('click', () => {
          actions.replaceChildren();
          resolve(choice as T);
        });
        return button;
      }),
    );
  });
}

/** Gives way to the app, unless something waits for an answer. */
export function leave(): void {
  if (actions.hasChildNodes() || !cover.isConnected) return;
  cover.classList.add('leaving');
  element('root').inert = false;
  setTimeout(() => {
    if (cover.classList.contains('leaving')) cover.remove();
  }, FADING_MS);
}

/** Comes back over the app, to say what the app cannot know. */
export async function tell(message: string): Promise<void> {
  await ask(message, { goOn: texts.goOn });
  leave();
}
