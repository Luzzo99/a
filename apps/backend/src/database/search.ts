/** Words of a search box, as `typed_query` in the database expects them. */
export function searchWords(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 12);
}

/** Asks `ts_headline` for a short plain-text excerpt around the matches. */
export const HEADLINE_OPTIONS =
  'StartSel="", StopSel="", MaxWords=28, MinWords=12, MaxFragments=1, FragmentDelimiter=" … "';
