import { readFile } from 'node:fs/promises';
import { AppError } from '@jarvis/shared';
import type { FastifyInstance } from 'fastify';

/** What a PC needs to work for this server: who installs the program, and the program itself. */
const FILES = ['install.ps1', 'jarvis-computer.mjs'];

/** Anybody can read them, as they can read the code of JARVIS: there is nothing of the person inside. */
export function serveComputerFiles(
  app: FastifyInstance,
  // Written there by the build of the server.
  folder = new URL('./computer/', import.meta.url),
): void {
  for (const name of FILES) {
    app.get(`/computer/${name}`, async (_request, reply) => {
      const file = await readFile(new URL(name, folder)).catch(() => null);
      if (!file) {
        throw new AppError(
          'not_found',
          'Il programma per il computer manca: lo prepara "pnpm build", insieme al server',
        );
      }
      return reply.type('text/plain; charset=utf-8').send(file);
    });
  }
}
