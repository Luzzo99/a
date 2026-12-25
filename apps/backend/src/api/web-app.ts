import { sep } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

const POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  // The styles of the interface and the fonts are written in the page by the app itself.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  'media-src blob:',
  // Recordings and chosen files are read from the memory of the page, whose addresses are blobs.
  "connect-src 'self' blob:",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** The page that receives the answer of Google must be able to reach the one that opened it. */
export const allowOpener = (reply: FastifyReply): FastifyReply =>
  reply.header('cross-origin-opener-policy', 'unsafe-none');

/** Serves the version of the app for browsers, so that one server is all that JARVIS needs. */
export async function serveWebApp(app: FastifyInstance, directory: string): Promise<void> {
  await app.register(fastifyStatic, {
    root: directory,
    // One route for each file that exists now: nothing else in the disk can be reached.
    wildcard: false,
    index: false,
    preCompressed: true,
    cacheControl: false,
    setHeaders: (reply, path) => {
      const hashed = [`${sep}_expo${sep}static${sep}`, `${sep}assets${sep}`].some((folder) =>
        path.includes(folder),
      );
      reply.header(
        'cache-control',
        hashed ? 'public, max-age=31536000, immutable' : 'public, no-cache',
      );
      // It runs apart from the page, by its own rules: its notifications have a picture.
      if (path.includes(`${sep}sw.js`)) reply.header('content-security-policy', POLICY);
    },
  });
  app.get('/', (_request, reply) => sendPage(reply));
}

function sendPage(reply: FastifyReply): FastifyReply {
  return reply
    .header('content-security-policy', POLICY)
    .header('permissions-policy', 'microphone=(self), camera=(), geolocation=()')
    .sendFile('index.html');
}

/** The addresses of the screens exist only inside the app: all of them open the same page. */
export function sendScreen(request: FastifyRequest, reply: FastifyReply): FastifyReply | null {
  const isPage =
    (request.method === 'GET' || request.method === 'HEAD') &&
    request.headers.accept?.includes('text/html') &&
    !/^\/(v1|_expo|assets)\//.test(request.url);
  if (!isPage) return null;
  if (request.url.startsWith('/oauth/')) allowOpener(reply);
  return sendPage(reply);
}
