import type { RealtimeProvider, RealtimeSessionInput } from '@jarvis/ai-engine';
import { API } from '@jarvis/types';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App, checkPages, type TestUser } from './support';

/** What runs in the page that plays the part of the provider. */
interface Peer {
  connection: RTCPeerConnection;
  channel: RTCDataChannel | null;
  received: {
    type: string;
    item?: { type: string; output?: string; content?: { text: string }[] };
  }[];
}
type PeerWindow = Window & { peer: Peer };

/** A provider that really answers the call, with a tone instead of a voice. */
class FakeProvider implements RealtimeProvider {
  sessions: RealtimeSessionInput[] = [];
  ended: string[] = [];
  private browser!: Browser;
  private page!: Page;

  async start(): Promise<void> {
    this.browser = await chromium.launch({
      args: [
        '--autoplay-policy=no-user-gesture-required',
        '--disable-features=WebRtcHideLocalIpsWithMdns',
      ],
    });
  }
  close = () => this.browser.close();

  async createSession(input: RealtimeSessionInput) {
    this.sessions.push(input);
    return { clientSecret: 'ek_1', expiresAt: new Date(Date.now() + 60_000), model: 'voce' };
  }

  async connect(_secret: string, offer: string) {
    this.page = await this.browser.newPage();
    const answer = await this.page.evaluate(async (sdp) => {
      const connection = new RTCPeerConnection();
      const peer: Peer = { connection, channel: null, received: [] };
      (window as unknown as PeerWindow).peer = peer;
      const audio = new AudioContext();
      const tone = audio.createOscillator();
      const output = audio.createMediaStreamDestination();
      tone.connect(output);
      tone.start();
      for (const track of output.stream.getAudioTracks()) connection.addTrack(track, output.stream);
      connection.addEventListener('track', ({ streams }) => {
        const speaker = new Audio();
        speaker.srcObject = streams[0] ?? null;
        void speaker.play();
      });
      connection.addEventListener('datachannel', ({ channel }) => {
        peer.channel = channel;
        channel.addEventListener('message', ({ data }) => {
          peer.received.push(JSON.parse(String(data)) as Peer['received'][number]);
        });
      });
      const reachable = new Promise<void>((resolve) => {
        connection.addEventListener('icecandidate', () => resolve());
      });
      await connection.setRemoteDescription({ type: 'offer', sdp });
      await connection.setLocalDescription(await connection.createAnswer());
      await reachable;
      return connection.localDescription?.sdp ?? '';
    }, offer);
    return { answer, callId: `rtc_${this.sessions.length}` };
  }

  async hangUp(callId: string) {
    this.ended.push(callId);
  }

  async send(...events: object[]): Promise<void> {
    await this.page.evaluate((messages) => {
      const { peer } = window as unknown as PeerWindow;
      for (const message of messages) peer.channel?.send(JSON.stringify(message));
    }, events);
  }

  received(): Promise<Peer['received']> {
    return this.page.evaluate(() => (window as unknown as PeerWindow).peer.received);
  }

  /** Loudness of what arrives from the microphone of the app. */
  loudness(): Promise<number> {
    return this.page.evaluate(async () => {
      const stats = await (window as unknown as PeerWindow).peer.connection.getStats();
      let level = 0;
      stats.forEach((report: { type: string; audioLevel?: number }) => {
        if (report.type === 'inbound-rtp') level = report.audioLevel ?? 0;
      });
      return level;
    });
  }
}

const provider = new FakeProvider();
let app: App;
let user: TestUser;
beforeAll(async () => {
  await provider.start();
  app = await App.start({ overrides: { realtime: provider } });
});
beforeEach(async () => {
  provider.sessions = [];
  provider.ended = [];
  user = await app.server.signUp();
});
checkPages(() => app);
afterAll(async () => {
  await app.close();
  await provider.close();
});

const said = (id: string, transcript: string) => ({
  type: 'conversation.item.input_audio_transcription.completed',
  item_id: id,
  transcript,
});
const answered = (id: string, transcript: string) => [
  { type: 'response.created' },
  { type: 'output_audio_buffer.started' },
  { type: 'response.output_audio_transcript.delta', item_id: id, delta: transcript.slice(0, 4) },
  { type: 'response.output_audio_transcript.done', item_id: id, transcript },
  { type: 'response.done', response: { status: 'completed', output: [] } },
];
const asks = (name: string, args: object) => ({
  type: 'response.done',
  response: {
    status: 'completed',
    output: [
      { type: 'function_call', call_id: `call_${name}`, name, arguments: JSON.stringify(args) },
    ],
  },
});
const typesOf = async () => (await provider.received()).map(({ type }) => type);

describe('a spoken conversation', () => {
  it('connects, listens, answers and leaves its transcript', async () => {
    const page = await app.open('/', user);
    await page.getByRole('button', { name: 'Parla con JARVIS' }).first().click();
    await page.getByText('Ti ascolto').waitFor();
    await expect.poll(() => provider.loudness()).toBeGreaterThan(0);

    await provider.send({ type: 'input_audio_buffer.speech_started' });
    await provider.send({ type: 'input_audio_buffer.speech_stopped' }, said('u1', 'Che ore sono?'));
    await page.getByText('Che ore sono?').waitFor();
    await provider.send(...answered('a1', 'Sono le nove e mezza.'));
    await page.getByText('Sono le nove e mezza.').waitFor();
    await page.getByText('Parla per interrompermi').waitFor();
    await provider.send({ type: 'output_audio_buffer.stopped' });
    await page.getByText('Ti ascolto').waitFor();

    await page.getByRole('button', { name: 'Chiudi la conversazione' }).click();
    await expect.poll(() => provider.ended).toEqual(['rtc_1']);
    const { items } = await user.api.call(API.listConversations, { query: {} });
    const { items: messages } = await user.api.call(API.listMessages, {
      params: { id: items[0]?.id ?? '' },
      query: {},
    });
    expect(messages.map(({ role, content }) => [role, content])).toEqual([
      ['assistant', 'Sono le nove e mezza.'],
      ['user', 'Che ore sono?'],
    ]);
  });

  it('is silent when the microphone is off and can be interrupted', async () => {
    const page = await app.open('/voice', user);
    await page.getByText('Ti ascolto').waitFor();
    await expect.poll(() => provider.loudness()).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Spegni il microfono' }).click();
    await page.getByText('Microfono spento').waitFor();
    await expect.poll(() => provider.loudness(), { timeout: 5_000 }).toBeLessThan(0.001);
    await page.getByRole('button', { name: 'Accendi il microfono' }).click();

    await provider.send({ type: 'response.created' }, { type: 'output_audio_buffer.started' });
    await page.getByText('Parla per interrompermi').waitFor();
    await page.getByRole('button', { name: 'Interrompi JARVIS' }).last().click();
    await expect.poll(typesOf).toEqual(['response.cancel', 'output_audio_buffer.clear']);
    await page.getByText('Ti ascolto').waitFor();
  });

  it('runs tools and asks for a confirmation on the screen', async () => {
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'manual' } });
    const page = await app.open('/voice', user);
    await page.getByText('Ti ascolto').waitFor();

    await provider.send({ type: 'response.created' }, asks('todo_list', {}));
    await expect.poll(typesOf).toEqual(['conversation.item.create', 'response.create']);
    await provider.send(...answered('a1', 'Non hai nulla da fare.'));

    await provider.send(
      { type: 'response.created' },
      asks('todo_create', { title: 'Comprare il latte' }),
    );
    await page.getByRole('button', { name: 'Approva' }).waitFor();
    // The decision arrives while it is still speaking: the news waits for its turn.
    await expect.poll(typesOf).toHaveLength(4);
    await provider.send({ type: 'response.created' });
    await page.getByRole('button', { name: 'Approva' }).click();
    await expect.poll(typesOf).toHaveLength(5);
    await provider.send(...answered('a2', 'Mi serve il tuo consenso.').slice(1));
    await expect.poll(typesOf).toHaveLength(6);
    expect((await typesOf()).slice(4)).toEqual(['conversation.item.create', 'response.create']);
    const told = (await provider.received()).at(4)?.item?.content?.[0]?.text;
    expect(told).toContain('Comprare il latte');
    await page.getByRole('button', { name: 'Approva' }).waitFor({ state: 'detached' });
    const { items } = await user.api.call(API.listTodos, { query: {} });
    expect(items.map(({ title }) => title)).toEqual(['Comprare il latte']);
  });

  it('explains why it cannot begin', async () => {
    const refuse = (page: Page, name: string) =>
      page.addInitScript((error) => {
        navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('No', error));
      }, name);
    const page = await app.open('/', user);
    await refuse(page, 'NotAllowedError');
    await page.goto(`${app.server.url}/voice`);
    await page.getByText('Senza microfono non posso ascoltarti').waitFor();
    await refuse(page, 'NotFoundError');
    await page.reload();
    await page.getByText('Non trovo un microfono').waitFor();
    await page.addInitScript(() =>
      Object.defineProperty(window, 'isSecureContext', { value: false }),
    );
    await page.reload();
    await page.getByText('solo agli indirizzi https').waitFor();
    expect(provider.sessions).toHaveLength(2);
    const { voiceSeconds } = await user.api.call(API.getUsage);
    expect(voiceSeconds.used).toBe(0);
  });
});
