import type { Message } from '@jarvis/types';
import { t } from '@/i18n';
import { useChat } from '@/stores/chat';
import { currentManners } from '../manners';
import { createReader, type Reader } from '../speech';
import { newSpeaker } from './floor';

/** After this long an answer that nobody was waiting for is not news any more. */
const NEWS_MS = 5_000;

/** Tells when an answer of a conversation has arrived in full. Returns how to stop. */
export function onAnswer(conversationId: string, listener: (message: Message) => void): () => void {
  const look = () => {
    const { answered } = useChat.getState();
    if (answered?.message.conversationId !== conversationId) return;
    useChat.setState({ answered: null });
    if (Date.now() - answered.at < NEWS_MS) listener(answered.message);
  };
  look();
  return useChat.subscribe(look);
}

/**
 * Reads the answers of a conversation aloud while JARVIS writes them, and says when he stops because he
 * needs a confirmation. Returns how to stop.
 */
export function readAlong(conversationId: string): () => void {
  let reader: Reader | null = null;
  let runId: string | null = null;
  let waiting = false;
  const isAboutToAnswer = newSpeaker();
  const follow = () => {
    const run = useChat.getState().live[conversationId];
    isAboutToAnswer(run?.phase === 'sending' || run?.phase === 'running');
    if (!run?.runId) return;
    if (run.runId !== runId) {
      runId = run.runId;
      reader = createReader(runId);
    }
    if (run.text) reader?.write(run.text, run.phase !== 'running');
    const asks = run.phase === 'awaiting_approval';
    if (asks && !waiting) reader?.add(t('voice.confirm', currentManners()));
    waiting = asks;
  };
  follow();
  const leave = [
    useChat.subscribe(follow),
    onAnswer(conversationId, ({ id, content }) => {
      // What the user has silenced stays silent.
      reader ??= createReader(id);
      reader.write(content, true, id);
      reader = null;
    }),
    () => isAboutToAnswer(false),
  ];
  return () => leave.forEach((end) => end());
}
