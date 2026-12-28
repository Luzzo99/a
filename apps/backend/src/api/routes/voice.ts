import { AppError } from '@jarvis/shared';
import { API } from '@jarvis/types';
import type { Container } from '../../container';
import type { Router } from '../router';

const MAX_RECORDING_BYTES = 10 * 1024 * 1024;

export function voiceRoutes(
  router: Router,
  { voice, naturalVoice, audit, events }: Container,
): void {
  router.on(API.createVoiceSession, ({ user, body }) => voice.createSession(user, body), {
    limit: { limit: 20, windowSeconds: 600 },
  });
  router.on(API.connectVoiceSession, async ({ user, params, body, signal }) => ({
    answer: await voice.connect(user, params.id, body, signal),
  }));
  router.on(API.sendVoiceHeartbeat, async ({ user, params }) => ({
    remainingSeconds: await voice.heartbeat(user.id, params.id),
  }));
  router.on(
    API.callVoiceTool,
    ({ user, params, body, signal }) => voice.callTool(user, params.id, body, signal),
    { limit: { limit: 60, windowSeconds: 60 } },
  );
  router.on(API.addVoiceTranscript, ({ user, params, body }) =>
    voice.addTranscript(user.id, params.id, body),
  );
  router.on(API.endVoiceSession, ({ user, params }) => voice.end(user.id, params.id));

  router.on(
    API.transcribe,
    async ({ user, file, signal }) => ({
      text: await voice.transcribe(user, await file(MAX_RECORDING_BYTES), signal),
    }),
    { limit: { limit: 30, windowSeconds: 60 } },
  );
  router.on(
    API.speak,
    async ({ user, body, signal, reply }) => {
      const { audio, mimeType } = await voice.speak(user, body, signal);
      reply.header('content-type', mimeType);
      return Buffer.from(audio);
    },
    // Of an answer it reads one or two sentences at a time.
    { limit: { limit: 60, windowSeconds: 60 } },
  );

  const own = () => {
    if (naturalVoice) return naturalVoice;
    throw new AppError('not_found', 'Questo server non offre la voce naturale');
  };
  router.on(API.getNaturalVoice, async ({ user }) => own().status(user.locale));
  router.on(
    API.fetchNaturalVoice,
    async ({ user }) => {
      const tell = () => events.publish(user.id, { type: 'voice.changed' });
      if (own().fetch(tell)) {
        tell();
        await audit.record({ userId: user.id, actor: 'user', action: 'voice.fetched' });
      }
      return own().status(user.locale);
    },
    { limit: { limit: 20, windowSeconds: 600 } },
  );
  router.on(API.removeNaturalVoice, async ({ user }) => {
    await own().remove();
    events.publish(user.id, { type: 'voice.changed' });
    await audit.record({ userId: user.id, actor: 'user', action: 'voice.removed' });
    return own().status(user.locale);
  });
}
