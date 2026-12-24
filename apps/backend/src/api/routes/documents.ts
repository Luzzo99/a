import { API } from '@jarvis/types';
import type { Container } from '../../container';
import { MAX_UPLOAD_BYTES } from '../../memory/document-service';
import type { Router } from '../router';

const READ_CHARS = 20_000;

export function documentRoutes(router: Router, { documents }: Container): void {
  router.on(API.listDocuments, ({ user, query }) => documents.list(user.id, query));
  router.on(
    API.uploadDocument,
    async ({ user, query: { projectId, name }, file }) =>
      documents.upload(user.id, {
        ...(await file(MAX_UPLOAD_BYTES)),
        ...(name ? { name } : {}),
        projectId,
      }),
    { limit: { limit: 60, windowSeconds: 3_600 } },
  );
  router.on(
    API.searchDocuments,
    async ({ user, query }) => ({
      items: await documents.search(user.id, query.q, { limit: query.limit }),
    }),
    { limit: { limit: 60, windowSeconds: 60 } },
  );
  router.on(API.readDocument, ({ user, params, query }) =>
    documents.read(user.id, params.id, query.offset, READ_CHARS),
  );
  router.on(API.deleteDocument, ({ user, params }) => documents.delete(user.id, params.id));
}
