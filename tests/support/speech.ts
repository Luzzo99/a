import { setTimeout as sleep } from 'node:timers/promises';
import type { SpeechProvider } from '@jarvis/ai-engine';

/** Silence that browsers can play: a WAV file with 8,000 samples of 8 bits a second. */
function silence(seconds: number): Uint8Array {
  const wav = Buffer.alloc(44 + Math.floor(8_000 * seconds), 128);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8_000, 24);
  wav.writeUInt32LE(8_000, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  return new Uint8Array(wav);
}

/** A provider that always hears the same words and answers with silence. */
export class FakeSpeech implements SpeechProvider {
  readonly heard: { mimeType: string; bytes: number }[] = [];
  readonly spoken: { text: string; voice: string }[] = [];

  constructor(
    private readonly seconds = 0.3,
    private readonly delayMs = 0,
  ) {}

  async transcribe({ audio, mimeType }: Parameters<SpeechProvider['transcribe']>[0]) {
    this.heard.push({ mimeType, bytes: audio.length });
    return 'Che tempo fa a Genova?';
  }
  async synthesize({ text, voice }: Parameters<SpeechProvider['synthesize']>[0]) {
    await sleep(this.delayMs);
    this.spoken.push({ text, voice });
    return { audio: silence(this.seconds), mimeType: 'audio/wav' };
  }
}
