import {
  NATURAL_VOICES,
  OPENAI_VOICES,
  type NaturalVoiceName,
  type OpenAiVoiceName,
  type ServerCapabilities,
  type VoiceName,
} from '@jarvis/types';

export const NATURAL_VOICE_LICENCE =
  'https://huggingface.co/Supertone/supertonic-3/blob/main/LICENSE';
/** Where the model that understands is described, with who made it and its licence. */
export const PRIVATE_LISTENING_LICENCE = 'https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3';

export const DEFAULT_NATURAL_VOICE: NaturalVoiceName = 'jarvis';
const DEFAULT_OPENAI_VOICE: OpenAiVoiceName = 'cedar';

const isIn = <Name extends VoiceName>(names: readonly Name[], voice: VoiceName): voice is Name =>
  (names as readonly VoiceName[]).includes(voice);

export const isNaturalVoice = (voice: VoiceName): voice is NaturalVoiceName =>
  isIn(NATURAL_VOICES, voice);

/** Who speaks in the calls, which only the voices of OpenAI can do. */
export const callVoice = (chosen: VoiceName): OpenAiVoiceName =>
  isIn(OPENAI_VOICES, chosen) ? chosen : DEFAULT_OPENAI_VOICE;

/**
 * Which voice of the server reads aloud for somebody who has chosen this one, that the server may not
 * have. Null when it is up to the voice of the device.
 */
export function readingVoice(
  chosen: VoiceName,
  { speech, naturalVoice }: Pick<ServerCapabilities, 'speech' | 'naturalVoice'>,
): OpenAiVoiceName | NaturalVoiceName | null {
  if (chosen === 'device') return null;
  const isHere = naturalVoice === 'ready';
  if (isNaturalVoice(chosen)) return isHere ? chosen : speech ? callVoice(chosen) : null;
  return speech ? chosen : isHere ? DEFAULT_NATURAL_VOICE : null;
}
