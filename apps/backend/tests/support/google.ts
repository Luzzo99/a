import { randomUUID } from 'node:crypto';
import type { GoogleUrls } from '../../src/tools/integrations/google';
import { MockServer, type MockAnswer, type MockRequest } from './http';

const AUTH = 'https://www.googleapis.com/auth';

const encode = (text: string) => Buffer.from(text).toString('base64url');

/** The parts of Google that JARVIS uses, with a small account behind them. */
export class FakeGoogle {
  readonly server = new MockServer((request) => this.answer(request));
  /** What the user ticked on the consent page. */
  granted: string[] = [];
  /** Set to make the next renewals fail, as after the user removed the access. */
  revokedByUser = false;
  renewals = 0;
  events: Record<string, unknown>[] = [];
  private valid = '';

  reset(): void {
    this.server.take();
    this.revokedByUser = false;
    this.renewals = 0;
    this.valid = '';
    this.granted = [
      'calendar.events.readonly',
      'calendar.events',
      'gmail.readonly',
      'gmail.send',
      'contacts.readonly',
      'drive.readonly',
    ];
    this.events = [
      {
        id: 'evento-1',
        summary: 'Riunione',
        start: { dateTime: '2026-03-10T09:00:00Z' },
        end: { dateTime: '2026-03-10T10:00:00Z' },
        attendees: [{ email: 'a@example.com' }],
      },
      {
        id: 'evento-2',
        summary: 'Ferie',
        start: { date: '2026-03-12' },
        end: { date: '2026-03-14' },
      },
    ];
  }

  get urls(): GoogleUrls {
    const { url } = this.server;
    return {
      authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
      token: `${url}/token`,
      revoke: `${url}/revoke`,
      userInfo: `${url}/userinfo`,
      calendar: `${url}/calendar`,
      gmail: `${url}/gmail`,
      people: `${url}/people`,
      drive: `${url}/drive`,
    };
  }

  /** Makes Google refuse the current access token. */
  expireToken(): void {
    this.valid = 'scaduto';
  }

  private token(): MockAnswer {
    this.valid = `access-${randomUUID()}`;
    return {
      body: {
        access_token: this.valid,
        expires_in: 3_600,
        scope: ['openid', 'email', ...this.granted.map((name) => `${AUTH}/${name}`)].join(' '),
      },
    };
  }

  private answer({ method, url, headers, body }: MockRequest): MockAnswer {
    const path = url.pathname;
    if (path === '/token') {
      const form = new URLSearchParams(body);
      if (form.get('client_secret') !== 'segreto-google') return { status: 401, body: {} };
      if (form.get('grant_type') === 'authorization_code') {
        if (form.get('code') !== 'codice-valido') {
          return { status: 400, body: { error: 'invalid_grant' } };
        }
        const answer = this.token();
        return { body: { ...(answer.body as object), refresh_token: 'refresh-1' } };
      }
      this.renewals += 1;
      if (this.revokedByUser) return { status: 400, body: { error: 'invalid_grant' } };
      return form.get('refresh_token') === 'refresh-1' ? this.token() : { status: 400 };
    }
    if (path === '/revoke') return { body: {} };
    if (headers.authorization !== `Bearer ${this.valid}`) return { status: 401, body: {} };
    if (path === '/userinfo') return { body: { email: 'mario@gmail.com' } };

    if (path === '/calendar/calendars/primary/events') {
      if (method === 'GET') return { body: { items: this.events } };
      const event = { id: `nuovo-${this.events.length}`, ...(JSON.parse(body) as object) };
      this.events.push(event);
      return { body: { ...event, htmlLink: 'https://calendar.google.com/evento' } };
    }
    if (path.startsWith('/calendar/calendars/primary/events/')) {
      const id = path.split('/').at(-1);
      const event = this.events.find((candidate) => candidate.id === id);
      if (!event) return { status: 404, body: {} };
      if (method === 'DELETE') {
        this.events = this.events.filter((candidate) => candidate !== event);
        return { status: 204 };
      }
      return { body: event };
    }

    if (path === '/gmail/users/me/messages') {
      return { body: { messages: [{ id: 'messaggio-1' }, { id: 'messaggio-2' }] } };
    }
    if (path === '/gmail/users/me/messages/send') return { body: { id: 'inviato-1' } };
    if (path === '/gmail/users/me/messages/messaggio-1') {
      return {
        body: {
          id: 'messaggio-1',
          threadId: 'filo-1',
          snippet: 'Ci vediamo giovedì',
          labelIds: ['INBOX', 'UNREAD'],
          payload: {
            mimeType: 'multipart/mixed',
            headers: [
              { name: 'From', value: 'Lucia <lucia@example.com>' },
              { name: 'To', value: 'mario@gmail.com' },
              { name: 'Subject', value: 'Giovedì' },
              { name: 'Date', value: 'Tue, 10 Mar 2026 09:00:00 +0100' },
              { name: 'Message-ID', value: '<abc@example.com>' },
              { name: 'References', value: '<prima@example.com>' },
            ],
            parts: [
              {
                mimeType: 'multipart/alternative',
                parts: [
                  { mimeType: 'text/plain', body: { data: encode('Ci vediamo giovedì alle 9.') } },
                  { mimeType: 'text/html', body: { data: encode('<p>Versione <b>HTML</b></p>') } },
                ],
              },
              { mimeType: 'application/pdf', filename: 'programma.pdf', body: {} },
            ],
          },
        },
      };
    }
    if (path === '/gmail/users/me/messages/messaggio-2') {
      return {
        body: {
          id: 'messaggio-2',
          threadId: 'filo-2',
          snippet: 'Offerta',
          payload: {
            mimeType: 'text/html',
            headers: [{ name: 'Subject', value: 'Offerta' }],
            body: {
              data: encode(
                '<style>p{color:red}</style><p>Sconto del 50%</p><script>alert(1)</script>',
              ),
            },
          },
        },
      };
    }

    if (path === '/people/people:searchContacts') {
      const query = url.searchParams.get('query');
      return {
        body: query
          ? {
              results: [
                {
                  person: {
                    names: [{ displayName: 'Lucia Bianchi' }],
                    emailAddresses: [{ value: 'lucia@example.com' }],
                    phoneNumbers: [{ value: '+39 333 1234567' }],
                  },
                },
              ],
            }
          : {},
      };
    }

    if (path === '/drive/files') {
      return {
        body: {
          files: [
            {
              id: 'documento-1',
              name: 'Contratto',
              mimeType: 'application/vnd.google-apps.document',
              modifiedTime: '2026-03-01T10:00:00Z',
            },
          ],
        },
      };
    }
    if (path === '/drive/files/documento-1/export') return { body: 'Testo del contratto' };
    if (path === '/drive/files/documento-1') {
      return {
        body: {
          id: 'documento-1',
          name: 'Contratto',
          mimeType: 'application/vnd.google-apps.document',
        },
      };
    }
    if (path === '/drive/files/immagine-1') {
      if (url.searchParams.get('alt') === 'media')
        return { body: Buffer.from([137, 80, 78, 71, 0]) };
      return { body: { id: 'immagine-1', name: 'foto.png', mimeType: 'image/png', size: '5' } };
    }
    return { status: 404, body: {} };
  }
}
