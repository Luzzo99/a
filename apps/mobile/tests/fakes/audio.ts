type Listener = (status: { didJustFinish: boolean; error: string | null }) => void;

/** The players created by the app, the last one at the end. */
export const players: {
  uri: string;
  playing: boolean;
  removed: boolean;
  finish: (error?: string) => void;
}[] = [];

export function createAudioPlayer({ uri }: { uri: string }) {
  let listener: Listener = () => undefined;
  const player = {
    uri,
    playing: false,
    removed: false,
    finish: (error?: string) => listener({ didJustFinish: !error, error: error ?? null }),
  };
  players.push(player);
  return {
    addListener: (_name: string, added: Listener) => {
      listener = added;
    },
    play: () => {
      player.playing = true;
    },
    remove: () => {
      player.playing = false;
      player.removed = true;
    },
  };
}
export const setAudioModeAsync = async () => undefined;
export const requestRecordingPermissionsAsync = async () => ({ granted: true, canAskAgain: true });
export const RecordingPresets = { HIGH_QUALITY: {} };
/** The tests of the browser record for real. */
export const useAudioRecorder = () => ({});
