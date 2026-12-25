import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** What is between a phone and the server, with the defects of real networks. */
export class Network {
  /** Delivers an answer only once it is complete, as some offices and antivirus programs do. */
  holding = false;
  private readonly server: Server;
  /** The answers on their way, that `goSilent` interrupts. */
  private readonly open = new Set<{ silent: boolean }>();

  constructor(target: string) {
    this.server = createServer((incoming, outgoing) => {
      const { method, headers } = incoming;
      const onward = request(target + incoming.url, { method, headers }, (answer) => {
        const connection = { silent: false };
        this.open.add(connection);
        const start = () => outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
        const held: Buffer[] = [];
        if (!this.holding) start().flushHeaders();
        answer.on('data', (chunk: Buffer) => {
          if (outgoing.headersSent && !connection.silent) outgoing.write(chunk);
          else held.push(chunk);
        });
        answer.on('close', () => this.open.delete(connection));
        answer.on('end', () => {
          if (connection.silent) return;
          if (!outgoing.headersSent) start();
          outgoing.end(Buffer.concat(held));
        });
      });
      onward.on('error', () => outgoing.destroy());
      outgoing.on('close', () => onward.destroy());
      incoming.pipe(onward);
    });
  }

  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  /** Nothing more arrives on the open connections, and nobody says so: a phone leaving the house. */
  goSilent(): void {
    for (const connection of this.open) connection.silent = true;
  }

  async close(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }
}
