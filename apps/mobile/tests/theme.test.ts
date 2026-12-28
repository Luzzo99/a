import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { colors } from '@/theme';

const inApp = join(__dirname, '..');
const known = new Set(Object.values(colors).map((color) => color.toLowerCase()));

// They are seen before the app starts, when its theme does not exist yet.
it.each([
  'app.config.ts',
  'public/index.html',
  'public/page.css',
  'public/manifest.webmanifest',
  '../page/src/page/opening.css',
])('uses the colours of the theme outside the app too: %s', (file) => {
  const used = readFileSync(join(inApp, file), 'utf8').match(/#[\da-f]{6}\b/gi) ?? [];
  expect(used.length).toBeGreaterThan(0);
  expect(used.filter((color) => !known.has(color.toLowerCase()))).toEqual([]);
});
