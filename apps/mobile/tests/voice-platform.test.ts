import { Linking, PermissionsAndroid, Platform } from 'react-native';
import InCallManager from 'react-native-incall-manager';
import { allowMicrophone, openMicrophone, setSpeaker, startAudio } from '@/services/voice/platform';
import { useFeedback } from '@/stores/feedback';
import { settle } from './support';

jest.mock('react-native-incall-manager', () => ({
  start: jest.fn(),
  stop: jest.fn(),
  setForceSpeakerphoneOn: jest.fn(),
}));
jest.mock('react-native-webrtc', () => ({
  mediaDevices: { getUserMedia: jest.fn(async () => 'microphone') },
}));
let mockAnswer = { granted: true, canAskAgain: true };
jest.mock('expo-audio', () => ({ requestRecordingPermissionsAsync: async () => mockAnswer }));

const android = Platform.OS === 'android';

it('the voice comes out of the loudspeaker, or stays in the earphones when there are some', () => {
  startAudio();
  // A video call starts from the loudspeaker, and nothing forces it there.
  expect(InCallManager.start).toHaveBeenCalledWith({ media: 'video' });
  expect(InCallManager.setForceSpeakerphoneOn).not.toHaveBeenCalled();
  setSpeaker(false);
  setSpeaker(true);
  expect(jest.mocked(InCallManager.setForceSpeakerphoneOn).mock.calls).toEqual([
    [false],
    [undefined],
  ]);
});

it('only recent versions of Android ask for the wireless earphones', async () => {
  const request = jest.spyOn(PermissionsAndroid, 'request').mockRejectedValue(new Error('no'));
  const version = jest.spyOn(Platform, 'Version', 'get');
  version.mockReturnValue(android ? 34 : '26.1');
  // A refusal does not prevent the call.
  expect(await openMicrophone()).toBe('microphone');
  expect(request).toHaveBeenCalledTimes(android ? 1 : 0);
  version.mockReturnValue(android ? 30 : '26.1');
  await openMicrophone();
  expect(request).toHaveBeenCalledTimes(android ? 1 : 0);
});

it('a microphone refused for good is explained, with the way to the settings', async () => {
  const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
  expect(await allowMicrophone()).toBe(true);
  mockAnswer = { granted: false, canAskAgain: true };
  expect(await allowMicrophone()).toBe(false);
  expect(useFeedback.getState().dialog).toBeNull();
  mockAnswer = { granted: false, canAskAgain: false };
  const asking = allowMicrophone();
  await settle();
  const { dialog } = useFeedback.getState();
  if (dialog?.kind === 'confirm') dialog.onConfirm();
  expect(await asking).toBe(false);
  expect(openSettings).toHaveBeenCalledTimes(1);
});
