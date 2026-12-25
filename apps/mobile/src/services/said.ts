/** Between the phone and the server, that do not know about each other. */
const SAME_MS = 60_000;

type Voice = 'phone' | 'server';
const said = new Map<string, { by: Voice; at: number }>();

/**
 * A reminder can come from this phone, which rings by itself, and from the server. True for the
 * one that comes second, which must be silent.
 */
export function saidAlready(automationId: string, by: Voice): boolean {
  const last = said.get(automationId);
  if (last && last.by !== by && Date.now() - last.at < SAME_MS) return true;
  said.set(automationId, { by, at: Date.now() });
  return false;
}

export const saidSince = (automationId: string, time: number): boolean =>
  (said.get(automationId)?.at ?? 0) >= time;
