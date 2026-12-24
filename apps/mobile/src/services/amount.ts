/** Cents from "1.234,56", "1234.56" or "12". Null when it is not an amount. */
export function parseAmount(text: string): number | null {
  const compact = text.replace(/[\s€$£]/g, '');
  // The last separator followed by one or two digits is the decimal one.
  const [, whole = '', decimals = ''] = /^([\d.,]*?)(?:[.,](\d{1,2}))?$/.exec(compact) ?? [];
  const digits = whole.replace(/[.,]/g, '');
  if (!/^\d*$/.test(digits) || (!digits && !decimals)) return null;
  const cents = Number(digits || '0') * 100 + Number(decimals.padEnd(2, '0') || '0');
  return cents > 0 && cents <= 10_000_000_000 ? cents : null;
}
