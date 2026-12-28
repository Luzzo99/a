// Gets the natural voice ready for the page, in voice/, once: from there every build takes it. It is
// not in the repository, because it weighs more than all the rest.
//   node scripts/voice.mjs [archive already downloaded]
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOURCE } from '../../../packages/voice-engine/src/model.ts';
import { prepareVoice } from '../../../packages/voice-engine/src/prepare/index.ts';

const say = (text) => process.stdout.write(`${text}\n`);
const folder = fileURLToPath(new URL('../voice', import.meta.url));

async function download() {
  say(`Scarico la voce naturale: ${Math.round(SOURCE.size / 1e6)} MB…`);
  const response = await fetch(SOURCE.url);
  if (!response.ok) throw new Error(`${SOURCE.url}: ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

const [given] = process.argv.slice(2);
const archive = given ? await readFile(given) : await download();
if (createHash('sha256').update(archive).digest('hex') !== SOURCE.sha256) {
  throw new Error('Il file della voce naturale non è quello giusto');
}

say('La preparo…');
const unfinished = `${folder}.new`;
await rm(unfinished, { recursive: true, force: true });
await mkdir(unfinished);
let at = 0;
const list = await prepareVoice(
  (buffer) => {
    const length = archive.copy(buffer, 0, at);
    at += length;
    return length;
  },
  (name, pieces) => writeFile(join(unfinished, name), pieces),
);
await writeFile(join(unfinished, 'voice.json'), JSON.stringify(list));
await rm(folder, { recursive: true, force: true });
await rename(unfinished, folder);
say(`Pronta in ${folder}`);
