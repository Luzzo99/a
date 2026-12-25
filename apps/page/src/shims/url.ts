import { toUnicode } from 'punycode/';

export const domainToUnicode = (domain: string): string => {
  try {
    return toUnicode(domain.toLowerCase());
  } catch {
    return '';
  }
};
export const fileURLToPath = (url: URL | string): string =>
  decodeURIComponent(new URL(url).pathname);
