/**
 * Browsers have no protected storage for scripts. The content security policy of the server, which
 * allows only the app's own code, is what protects this value.
 */
export const secureStorage = {
  get: async (key: string) => window.localStorage.getItem(key),
  set: async (key: string, value: string) => window.localStorage.setItem(key, value),
  remove: async (key: string) => window.localStorage.removeItem(key),
};
