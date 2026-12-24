import { createConnection, openMicrophone, playRemote, startAudio, stopAudio } from './platform';

/** The events of the provider the app understands. Everything else is ignored. */
export type ProviderEvent =
  | { type: 'input_audio_buffer.speech_started' }
  | { type: 'input_audio_buffer.speech_stopped' }
  | { type: 'output_audio_buffer.started' }
  | { type: 'output_audio_buffer.stopped' }
  | { type: 'output_audio_buffer.cleared' }
  | {
      type: 'conversation.item.input_audio_transcription.completed';
      item_id: string;
      transcript: string;
    }
  | { type: 'response.created' }
  | { type: 'response.output_audio_transcript.delta'; item_id: string; delta: string }
  | { type: 'response.output_audio_transcript.done'; item_id: string; transcript: string }
  | {
      type: 'response.done';
      response: {
        status?: string;
        output?: { type?: string; call_id?: string; name?: string; arguments?: string }[];
      };
    }
  | { type: 'error'; error: { message?: string; code?: string | null } };

export interface AudioLink {
  /** The half of the connection the server needs. */
  offer: string;
  accept(answer: string): Promise<void>;
  send(event: object): void;
  setMuted(muted: boolean): void;
  /** Loudness of the microphone and of the answer, from 0 to 1. */
  levels(): Promise<{ input: number; output: number }>;
  close(): void;
}

interface Handlers {
  onOpen: () => void;
  onEvent: (event: ProviderEvent) => void;
  onLost: () => void;
}

const LOST_AFTER_MS = 8_000;

/** Opens the microphone and prepares a direct audio connection with the provider. */
export async function openAudioLink({ onOpen, onEvent, onLost }: Handlers): Promise<AudioLink> {
  const microphone = await openMicrophone();
  startAudio();
  const connection = createConnection();
  let lostTimer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(lostTimer);
    microphone.getTracks().forEach((track) => track.stop());
    connection.close();
    stopAudio();
  };

  try {
    for (const track of microphone.getAudioTracks()) connection.addTrack(track, microphone);
    connection.addEventListener('track', ({ streams }) => {
      if (streams[0]) playRemote(streams[0]);
    });
    connection.addEventListener('connectionstatechange', () => {
      clearTimeout(lostTimer);
      if (closed) return;
      const state = connection.connectionState;
      if (state === 'failed') onLost();
      // A short interruption, such as passing from Wi-Fi to the mobile network, heals by itself.
      if (state === 'disconnected') lostTimer = setTimeout(onLost, LOST_AFTER_MS);
    });
    const channel = connection.createDataChannel('oai-events');
    channel.addEventListener('open', onOpen);
    channel.addEventListener('message', ({ data }) => {
      try {
        onEvent(JSON.parse(String(data)) as ProviderEvent);
      } catch {
        // Not an event.
      }
    });
    const offer = await connection.createOffer({});
    await connection.setLocalDescription(offer);
    return {
      offer: offer.sdp ?? '',
      accept: (sdp) => connection.setRemoteDescription({ type: 'answer', sdp }),
      send: (event) => {
        if (channel.readyState === 'open') channel.send(JSON.stringify(event));
      },
      setMuted: (muted) => {
        for (const track of microphone.getAudioTracks()) track.enabled = !muted;
      },
      async levels() {
        const levels = { input: 0, output: 0 };
        if (closed) return levels;
        const reports = (await connection.getStats()) as Map<string, Record<string, unknown>>;
        reports.forEach((report) => {
          if (typeof report.audioLevel !== 'number') return;
          if (report.type === 'media-source') levels.input = report.audioLevel;
          if (report.type === 'inbound-rtp') levels.output = report.audioLevel;
        });
        return levels;
      },
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
