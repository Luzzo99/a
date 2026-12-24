import { API } from '@jarvis/types';
import type { Container } from '../../container';
import type { Router } from '../router';

const MAX_RECORDING_BYTES = 10 * 1024 * 1024;

export function voiceRoutes(router: Router, { voice }: Container): void {
  router.on(API.createVoiceSession, ({ user, body }) => voice.createSession(user, body), {
    limit: { limit: 20, windowSeconds: 600 },
  });
  router.on(API.connectVoiceSession, async ({ user, params, body, signal }) => ({
    answer: await voice.connect(user.id, params.id, body, signal),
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
    { limit: { limit: 30, windowSeconds: 60 } },
  );
}
