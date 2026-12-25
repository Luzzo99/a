import { NativeModules } from 'react-native';
import type * as Platform from '@/services/voice/platform';

jest.mock('react-native-incall-manager', () => ({}));

it('a conversation leaves nothing in the log of the phone', async () => {
  // Only the part of the phone is missing: the library is the real one.
  NativeModules.WebRTCModule = {
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    peerConnectionInit: () => true,
    peerConnectionGetStats: async () => '[]',
  };
  const log = jest.spyOn(console, 'log').mockImplementation();
  const { createConnection } = jest.requireActual<typeof Platform>('@/services/voice/platform');
  expect((await createConnection().getStats()).size).toBe(0);
  expect(log).not.toHaveBeenCalled();
});
