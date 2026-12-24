import type { RealtimeProvider, RealtimeSessionInput } from '@jarvis/ai-engine';
import { chromium, type Browser, type Page } from 'playwright';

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
export class FakeProvider implements RealtimeProvider {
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

/** What the provider announces after the user has spoken. */
export const said = (id: string, transcript: string) => ({
  type: 'conversation.item.input_audio_transcription.completed',
  item_id: id,
  transcript,
});
/** What it announces while it answers. */
export const answered = (id: string, transcript: string) => [
  { type: 'response.created' },
  { type: 'output_audio_buffer.started' },
  { type: 'response.output_audio_transcript.delta', item_id: id, delta: transcript.slice(0, 4) },
  { type: 'response.output_audio_transcript.done', item_id: id, transcript },
  { type: 'response.done', response: { status: 'completed', output: [] } },
];
/** The model asks for a tool. */
export const asks = (name: string, args: object) => ({
  type: 'response.done',
  response: {
    status: 'completed',
    output: [
      { type: 'function_call', call_id: `call_${name}`, name, arguments: JSON.stringify(args) },
    ],
  },
});
