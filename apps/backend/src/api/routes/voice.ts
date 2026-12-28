import { AppError } from '@jarvis/shared';
import { API, type OwnModelName } from '@jarvis/types';
import type { Container } from '../../container';
import type { Router } from '../router';

const MAX_RECORDING_BYTES = 10 * 1024 * 1024;
const ACTIONS: Record<OwnModelName, string> = { voice: 'voice.', ears: 'voice.ears_' };

export function voiceRoutes(
  router: Router,
  { voice, naturalVoice, ears, audit, events }: Container,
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
    // Who talks without holding a button sends something at every pause, and even while they speak.
    { limit: { limit: 240, windowSeconds: 60 } },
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

  const models = { voice: naturalVoice, ears };
  const own = (name: OwnModelName) => {
    const model = models[name];
    if (model) return model;
    throw new AppError('not_found', 'Questo server non lo offre');
  };
  const tell = (userId: string, model: OwnModelName) =>
    events.publish(userId, { type: 'voice.changed', model });
  router.on(API.getOwnModel, async ({ user, params: { model } }) => own(model).status(user.locale));
  router.on(
    API.fetchOwnModel,
    async ({ user, params: { model } }) => {
      if (own(model).fetch(() => tell(user.id, model))) {
        tell(user.id, model);
        const action = `${ACTIONS[model]}fetched`;
        await audit.record({ userId: user.id, actor: 'user', action });
      }
      return own(model).status(user.locale);
    },
    { limit: { limit: 20, windowSeconds: 600 } },
  );
  router.on(API.removeOwnModel, async ({ user, params: { model } }) => {
    await own(model).remove();
    tell(user.id, model);
    const action = `${ACTIONS[model]}removed`;
    await audit.record({ userId: user.id, actor: 'user', action });
    return own(model).status(user.locale);
  });
  router.on(API.wakeOwnModel, async ({ params: { model } }) => {
    own(model).wake();
  });
}
