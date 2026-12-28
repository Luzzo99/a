/** What the page and the server inside it tell each other. */

export interface PageFile {
  name: string;
  type: string;
  data: ArrayBuffer;
}

/** A request of the app. */
export interface PageRequest {
  method: string;
  /** Path and parameters, as at the end of an address. */
  url: string;
  headers: Record<string, string>;
  body: string | null;
  file: PageFile | null;
}

/** One call to Claude, with the account of whoever is looking at the page. */
export interface ClaudeCall {
  turns: { role: 'user' | 'assistant'; content: string }[];
  /** They go with the last turn. The conversation calls them by their place in this list. */
  photos: { type: string; data: Uint8Array<ArrayBuffer> }[];
  /** `chosen` is the model that the person uses in Claude, wherever the page may ask for it. */
  tier: 'chosen' | 'default' | 'quick';
  webSearch: boolean;
}
export interface ClaudeAnswer {
  text: string;
  /** The answer was longer than allowed and has been cut. */
  truncated: boolean;
  /** Pages found on the web. */
  sources: { url: string; title: string }[];
}

export type ToServer =
  /** `files` is the address of the folder of the page. Without `keep` everything stays in memory. */
  | { type: 'start'; files: string; keep: boolean }
  /** Throws away the data, when they can no longer be opened. */
  | { type: 'forget' }
  | { type: 'request'; id: number; request: PageRequest }
  | { type: 'request.abort'; id: number }
  /** Whether Claude can also search the web, and how many photos it can look at together. */
  | { type: 'claude'; webSearch: boolean; photos: number }
  | { type: 'claude.text'; id: number; text: string }
  | { type: 'claude.answer'; id: number; answer: ClaudeAnswer }
  | { type: 'claude.error'; id: number; code: string };

export type FromServer =
  /** How much of the preparation is done, from 0 to 1. */
  | { type: 'progress'; done: number }
  | { type: 'ready' }
  | { type: 'failed' }
  | { type: 'forgotten' }
  /** From now on the browser does not keep the data. */
  | { type: 'unsaved' }
  | { type: 'answer.head'; id: number; status: number; headers: Record<string, string> }
  | { type: 'answer.chunk'; id: number; data: Uint8Array }
  | { type: 'answer.end'; id: number }
  | { type: 'answer.broken'; id: number }
  | { type: 'claude.call'; id: number; call: ClaudeCall }
  | { type: 'claude.abort'; id: number };
