/** Between the phone and the server, that do not know about each other. */
const SAME_MS = 60_000;

type Voice = 'phone' | 'server';
/** By automation or by appointment. */
const said = new Map<string, { by: Voice; at: number }>();

/**
 * A reminder can come from this phone, which rings by itself, and from the server. True for the one that
 * comes second, which must not ring nor appear again. JARVIS can still say it.
 */
export function saidAlready(id: string, by: Voice): boolean {
  const last = said.get(id);
  if (last && last.by !== by && Date.now() - last.at < SAME_MS) return true;
  said.set(id, { by, at: Date.now() });
  return false;
}

export const saidSince = (id: string, time: number): boolean => (said.get(id)?.at ?? 0) >= time;
