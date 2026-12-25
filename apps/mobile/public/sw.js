/**
 * Receives the notifications while no page of JARVIS is open. The browser runs it by itself, apart
 * from the app: it only asks for it once the notifications are on (src/services/push.web.ts).
 */

/** Safari stops delivering to those who do not show what they receive, even with the page open. */
const MAY_BE_SILENT = /Chrome|Firefox/.test(self.navigator.userAgent);

/** The one used last comes first. */
const pages = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true });

async function show({ id, title, body, data }) {
  const isOpen = (await pages()).some((page) => page.visibilityState === 'visible');
  // An open page shows it by itself.
  if (isOpen && MAY_BE_SILENT) return;
  await self.registration.showNotification(title, { body, data, tag: id, icon: '/icon-192.png' });
}

/** The page finds the screen it is about. */
async function open(data) {
  const [page] = await pages();
  if (page) {
    page.postMessage({ touched: data });
    await page.focus();
  } else {
    await self.clients.openWindow(`/#${new URLSearchParams(data)}`);
  }
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('push', (event) => event.waitUntil(show(event.data.json())));
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(open(event.notification.data));
});
