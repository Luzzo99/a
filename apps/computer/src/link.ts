import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ApiClient, type HttpFetch } from '@jarvis/shared';
import { z } from 'zod';
import { invalid } from './problems';

const LinkSchema = z.object({
  server: z.string(),
  /** Opens only what a computer needs, and only until it is removed from the app. */
  token: z.string(),
  computerId: z.string(),
  owner: z.string(),
});
export type Link = z.infer<typeof LinkSchema>;

/** The access of this computer to the server. */
export class LinkFile {
  readonly path: string;

  constructor(state: string) {
    this.path = path.join(state, 'link.json');
  }

  read(): Link | null {
    try {
      return LinkSchema.parse(JSON.parse(readFileSync(this.path, 'utf8')));
    } catch {
      return null;
    }
  }

  save(link: Link): void {
    mkdirSync(path.dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(link), { mode: 0o600 });
  }

  forget(): void {
    rmSync(this.path, { force: true });
  }
}

/** Only https, except towards this same computer: along the way anybody could read the rest. */
export function serverAddress(input: string): string {
  const url = URL.parse(/^[a-z]+:\/\//i.test(input) ? input : `https://${input}`);
  if (!url || !['http:', 'https:'].includes(url.protocol)) {
    throw invalid(`Indirizzo del server non valido: ${input}`);
  }
  const here = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol === 'http:' && !here) {
    throw invalid('Il server va raggiunto con https, altrimenti chi è in mezzo può leggere tutto');
  }
  if (url.username || url.password) throw invalid('Togli nome e password dall’indirizzo');
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

export const clientOf = ({ server, token }: Pick<Link, 'server'> & { token: string | null }) =>
  new ApiClient({
    baseUrl: () => server,
    fetch: fetch as unknown as HttpFetch,
    accessToken: () => Promise.resolve(token),
  });
