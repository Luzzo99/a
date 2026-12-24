/** Truncates on a character budget, marking the cut. */
export function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Rough token count used only for budgeting context. Italian text averages about 3.5 characters
 * per token, so this errs on the high side for English and code.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5);
}

/** JSON with sorted keys, so that equal values always produce the same string. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, current: unknown) => {
    if (current !== null && typeof current === 'object' && !Array.isArray(current)) {
      return Object.fromEntries(
        Object.entries(current as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
      );
    }
    return current;
  });
}

const URL_PATTERN = /https?:\/\/[^\s<>"'`\\^{}|[\]]+/gi;

/** Extracts the URLs written in a text, without trailing punctuation. */
export function extractUrls(text: string): string[] {
  const urls = new Set<string>();
  for (const match of text.matchAll(URL_PATTERN)) {
    let url = match[0].replace(/[.,;:!?]+$/, '');
    while (url.endsWith(')') && !url.includes('(')) url = url.slice(0, -1);
    urls.add(url);
  }
  return [...urls];
}

/** Form used to compare URLs: lower-case scheme and host, default port and fragment removed. */
export function normalizeUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return null;
  }
}
