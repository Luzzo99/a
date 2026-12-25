// The slash at the end asks for the library instead of the module of Node with the same name.
declare module 'punycode/' {
  export function toUnicode(domain: string): string;
}

declare module 'mammoth/lib/index.js' {
  import type mammoth from 'mammoth';

  const library: typeof mammoth;
  export default library;
}
