import { router } from 'expo-router';
import { stopSpeaking } from './speech';
import { dropNotices } from './voice/notices';

/**
 * Does what the page around the app asks for (`apps/page`): to open where one talks with JARVIS, and to be
 * silent when another window takes the place of this one. Elsewhere nobody asks for anything.
 */
export function followHost(): () => void {
  const talk = (event: Event) => {
    // It knows in this way that somebody has listened.
    event.preventDefault();
    router.push('/voice');
  };
  const quiet = () => {
    dropNotices();
    stopSpeaking();
  };
  window.addEventListener('jarvis:talk', talk);
  window.addEventListener('jarvis:quiet', quiet);
  return () => {
    window.removeEventListener('jarvis:talk', talk);
    window.removeEventListener('jarvis:quiet', quiet);
  };
}

/**
 * What the shortcuts of an iPhone open to talk with JARVIS: in Safari, also when the links of claude.ai belong to its
 * app, where a page has no microphone. Null when the page around the app does not know its own address.
 */
export function talkAddress(): string | null {
  const page = document.querySelector<HTMLMetaElement>('meta[name="jarvis:address"]');
  if (page && !page.content) return null;
  return `x-safari-${page ? `${page.content}#parla` : `${window.location.origin}/voice`}`;
}
