/**
 * What the server imports and a page never uses: files, network and other services. Whoever calls
 * one of these by mistake finds out at once.
 */
export function unavailable(): never {
  throw new Error('Not available inside a page');
}

class Unavailable {
  constructor() {
    unavailable();
  }
}

// node:fs
export { unavailable as mkdirSync, unavailable as readdirSync, unavailable as readFileSync };
// node:module
export { unavailable as createRequire };
// node:http, node:https, node:http2 and node:dns/promises
export { unavailable as request, unavailable as connect, unavailable as lookup };
export const constants = {};
// ioredis, pino, openai
export { Unavailable as Redis, unavailable as pino, unavailable as toFile };
// @jarvis/ai-engine/claude-code
export { Unavailable as ClaudeCode, unavailable as lastingMarker };
// nodemailer, pg, openai: only the classes of the errors are read
export default Unavailable;
