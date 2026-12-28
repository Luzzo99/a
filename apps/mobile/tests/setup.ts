import { FakeServer } from './fakes/server';

// The parts of the phone that do not exist on the computer where the tests run.
jest.mock('expo-secure-store', () => jest.requireActual('./fakes/secure-store'));
jest.mock('expo-notifications', () => jest.requireActual('./fakes/notifications'));
jest.mock('expo-audio', () => jest.requireActual('./fakes/audio'));
jest.mock('expo-calendar', () => jest.requireActual('./fakes/phone-data').calendar);
jest.mock('expo-contacts', () => jest.requireActual('./fakes/phone-data').contacts);
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@react-native-community/netinfo', () =>
  jest.requireActual('@react-native-community/netinfo/jest/netinfo-mock.js'),
);
jest.mock('react-native-keyboard-controller', () =>
  jest.requireActual('react-native-keyboard-controller/jest'),
);
jest.mock('react-native-worklets', () => jest.requireActual('react-native-worklets/src/mock'));

declare global {
  var server: FakeServer;
}
globalThis.server = new FakeServer();
globalThis.server.install();
