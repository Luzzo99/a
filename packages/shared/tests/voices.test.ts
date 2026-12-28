import { DEFAULT_SETTINGS } from '@jarvis/types';
import { expect, it } from 'vitest';
import { callVoice, readingVoice } from '../src/voices';

it('reads with the voice that was chosen, or with the nearest one that is there', () => {
  const nothing = { speech: false, naturalVoice: null };
  const openAi = { speech: true, naturalVoice: null };
  const natural = { speech: false, naturalVoice: 'ready' as const };
  const both = { speech: true, naturalVoice: 'ready' as const };
  expect(readingVoice('cedar', nothing)).toBeNull();
  expect(readingVoice('cedar', openAi)).toBe('cedar');
  // Who has chosen nothing hears the natural voice as soon as it is there.
  expect(readingVoice('cedar', natural)).toBe('jarvis');
  expect(readingVoice(DEFAULT_SETTINGS.voice.voice, both)).toBe('jarvis');
  expect(readingVoice(DEFAULT_SETTINGS.voice.voice, openAi)).toBe('cedar');
  expect(readingVoice('coral', both)).toBe('coral');
  expect(readingVoice('m1', both)).toBe('m1');
  expect(readingVoice('m1', openAi)).toBe('cedar');
  expect(readingVoice('m1', { ...natural, naturalVoice: 'absent' })).toBeNull();
  expect(readingVoice('device', both)).toBeNull();
});

it('answers the calls with a voice that can', () => {
  expect(callVoice('sage')).toBe('sage');
  expect(callVoice('m1')).toBe('cedar');
  expect(callVoice('device')).toBe('cedar');
});
