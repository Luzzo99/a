import { ApiClient, type HttpFetch } from '@jarvis/shared';
import { API, type AuthResponse, type RunEvent } from '@jarvis/types';
import { PASSWORD } from '../../apps/backend/tests/support/harness';

/** Who uses a server from outside, as the app does. */
export class Person {
  private token: string | null = null;
  private readonly device = { name: 'Prova', platform: 'web' } as const;

  constructor(readonly url: string) {}

  get api(): ApiClient {
    return new ApiClient({
      baseUrl: () => this.url,
      fetch: fetch as unknown as HttpFetch,
      accessToken: async () => this.token,
    });
  }

  async signUp(): Promise<AuthResponse> {
    const answer = await this.api.call(API.register, {
      body: {
        email: 'anna@example.com',
        displayName: 'Anna',
        password: PASSWORD,
        device: this.device,
      },
    });
    this.token = answer.tokens.accessToken;
    return answer;
  }

  async signIn(password: string = PASSWORD): Promise<void> {
    const { tokens } = await this.api.call(API.login, {
      body: { email: 'anna@example.com', password, device: this.device },
    });
    this.token = tokens.accessToken;
  }

  /** Writes in a new conversation, and says yes to whatever JARVIS asks before the end. */
  async say(content: string, agentId?: string): Promise<RunEvent> {
    const { id } = await this.api.call(API.createConversation, { body: { agentId } });
    let last: RunEvent | undefined;
    const keep = (event: RunEvent) => void (last = event);
    await this.api.stream(API.sendMessage, keep, { params: { id }, query: {}, body: { content } });
    while (last?.type === 'run.approval_required') {
      const { approvals, runId } = last;
      for (const { id } of approvals) {
        const body = { decision: 'approve' as const };
        await this.api.call(API.decideApproval, { params: { id }, body });
      }
      await this.api.stream(API.watchRun, keep, { params: { id: runId }, query: {} });
    }
    if (!last) throw new Error('No answer');
    return last;
  }
}
