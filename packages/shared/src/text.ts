/** Truncates on a character budget, marking the cut. */
export function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

const FENCE = /^ {0,3}(```|~~~)[ \t]*(\w*)/;

/** The numbers of a chart are for the app, which draws it. */
function withoutCharts(markdown: string): string {
  let fence: string | null = null;
  let isChart = false;
  return markdown
    .split('\n')
    .filter((line) => {
      const [, sign, language] = FENCE.exec(line) ?? [];
      if (!fence && sign) {
        fence = sign;
        isChart = language === 'chart';
        return !isChart;
      }
      if (fence && sign === fence) {
        const end = isChart;
        fence = null;
        isChart = false;
        return !end;
      }
      return !isChart;
    })
    .join('\n');
}

/**
 * The words of a formatted text on one line, for the places that cannot show Markdown.
 *
 * Like every function that examines the texts of others, it must take a time proportional to their
 * length: a pattern that tries again and again would let one message stop the server.
 */
export function plainText(markdown: string): string {
  return collapseWhitespace(
    withoutCharts(markdown)
      .replace(/^ {0,3}(?:```|~~~).*$/gm, '')
      // Lines between two parts of the text, or under the titles of a table.
      .replace(/^[ \t|:-]+$/gm, (line) => (line.includes('---') ? '' : line))
      .replace(/^[ \t]{0,12}(?:#{1,6}|>|[-*+]|\d{1,3}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, '')
      .replace(
        /!?\[([^\]\n]{0,300})\]\((?:[^()\s]|\([^()\s]{0,500}\)){0,2000}(?:\s+"[^"\n]{0,300}")?\)/g,
        '$1',
      )
      .replace(/(^|[^`])(`{1,3})(?=[^\s`])(.{1,500}?)\2/gm, '$1$3')
      .replace(/(\*\*|__|~~)(?=\S)(.{1,500}?)\1/g, '$2')
      .replace(/(^|[\s(])([*_])(?=[^\s*_])([^*_\n]{1,300}?)\2(?![\p{L}\p{N}])/gu, '$1$3'),
  );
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
  for (const [match] of text.matchAll(URL_PATTERN)) {
    const ending = match.includes('(') ? '' : ')';
    let end = match.length;
    while ('.,;:!?'.includes(match.charAt(end - 1))) end -= 1;
    while (match.charAt(end - 1) === ending) end -= 1;
    urls.add(match.slice(0, end));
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
