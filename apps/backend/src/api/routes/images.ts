import { API, MAX_IMAGE_BYTES } from '@jarvis/types';
import type { Container } from '../../container';
import type { Router } from '../router';

export function imageRoutes(router: Router, { images, usage }: Container): void {
  router.on(
    API.uploadImage,
    async ({ user, query: { name }, file }) => {
      // It is chosen to be shown to the AI, and to nobody else.
      usage.assertConsent(user);
      return images.upload(user.id, {
        ...(await file(MAX_IMAGE_BYTES)),
        ...(name ? { name } : {}),
      });
    },
    { limit: { limit: 120, windowSeconds: 3_600 } },
  );
  router.on(API.getImage, async ({ user, params, reply }) => {
    const { data, mimeType } = await images.read(user.id, params.id);
    reply.type(mimeType).header('cache-control', 'private, max-age=31536000, immutable');
    return Buffer.from(data);
  });
  router.on(API.deleteImage, ({ user, params }) => images.discard(user.id, params.id));
}
