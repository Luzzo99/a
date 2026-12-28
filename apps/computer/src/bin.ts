import { randomBytes } from 'node:crypto';
import { cp, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const KEPT_DAYS = 30;

/** Where files go instead of disappearing: those deleted, and the old version of those replaced. */
export class Bin {
  constructor(
    readonly root: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async newPlace(origin: string): Promise<string> {
    const [day = '', time = ''] = this.now().toISOString().split('T');
    const folder = path.join(
      this.root,
      day,
      `${time.slice(0, 8).replace(/:/g, '')}-${randomBytes(3).toString('hex')}`,
    );
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, 'origine.txt'), `${origin}\n`);
    return path.join(folder, path.basename(origin));
  }

  async copy(file: string): Promise<void> {
    await cp(file, await this.newPlace(file), { recursive: true });
  }

  async take(file: string): Promise<string> {
    const place = await this.newPlace(file);
    try {
      await rename(file, place);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
      // Another disk: it goes away only once it is safely here.
      await cp(file, place, { recursive: true, verbatimSymlinks: true });
      await rm(file, { recursive: true });
    }
    return place;
  }

  async cleanUp(): Promise<void> {
    const oldest = new Date(this.now().getTime() - KEPT_DAYS * 86_400_000).toISOString();
    for (const day of await readdir(this.root).catch(() => [])) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && day < oldest.slice(0, 10)) {
        await rm(path.join(this.root, day), { recursive: true, force: true });
      }
    }
  }
}
