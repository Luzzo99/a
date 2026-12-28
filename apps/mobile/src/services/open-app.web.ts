/**
 * Hands an address to the app that knows it. In a new page it would leave an empty one behind, and the
 * browser does not say whether an app has opened.
 */
export async function openApp(address: string): Promise<boolean> {
  window.location.href = address;
  return true;
}
