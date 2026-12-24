/** What the phone keeps protected, and how it was asked to protect it. */
export const kept = new Map<string, { value: string; options: unknown }>();

export const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY = 'after-first-unlock-this-device-only';
export const getItemAsync = async (key: string) => kept.get(key)?.value ?? null;
export const setItemAsync = async (key: string, value: string, options: unknown) =>
  void kept.set(key, { value, options });
export const deleteItemAsync = async (key: string) => void kept.delete(key);
