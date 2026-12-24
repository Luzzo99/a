// Prepares the compressed copies of the web version, which the server sends as they are.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, gzip } from 'node:zlib';

const [folder = 'dist'] = process.argv.slice(2);
const files = (await readdir(folder, { recursive: true })).filter((name) =>
  /\.(html|js|css|webmanifest|ttf)$/.test(name),
);
await Promise.all(
  files.map(async (name) => {
    const path = join(folder, name);
    const data = await readFile(path);
    if (data.length < 1024) return;
    await Promise.all([
      promisify(brotliCompress)(data).then((small) => writeFile(`${path}.br`, small)),
      // Browsers accept Brotli only from secure addresses.
      promisify(gzip)(data, { level: 9 }).then((small) => writeFile(`${path}.gz`, small)),
    ]);
  }),
);
