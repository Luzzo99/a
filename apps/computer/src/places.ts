import { homedir } from 'node:os';
import path from 'node:path';

export const WINDOWS = process.platform === 'win32';

/** Where the program keeps its files. The account of JARVIS can only read the first two. */
export interface Places {
  policy: string;
  /** The settings of Git for an account that has none of its own. */
  git: string;
  state: string;
}

export function placesOf(env: NodeJS.ProcessEnv = process.env): Places {
  const home =
    env.JARVIS_COMPUTER_HOME ??
    (WINDOWS
      ? path.join(env.ProgramData ?? 'C:\\ProgramData', 'JARVIS', 'computer')
      : path.join(homedir(), '.jarvis-computer'));
  return {
    policy: path.join(home, 'policy.json'),
    git: path.join(home, 'gitconfig'),
    state: path.join(home, 'state'),
  };
}
