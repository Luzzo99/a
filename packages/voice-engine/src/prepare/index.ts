import { EAR_MODEL_FILES, EAR_MODEL_ID, EAR_NOTICE_TEXT } from '../ears/model.ts';
import { FILES } from '../engine.ts';
import { LICENCE, MODEL_FILES, MODEL_ID, NOTICE, NOTICE_TEXT, type ModelList } from '../model.ts';
import { unzip, type Source } from './bzip2.ts';
import { lighten } from './lighten.ts';
import { packedFiles, whole } from './tar.ts';

export type { Source } from './bzip2.ts';

/** Keeps a file. Its pieces have to be read before the promise is kept: they are not there any more after. */
export type Save = (name: string, pieces: Iterable<Uint8Array>) => Promise<void> | void;

interface Recipe {
  id: string;
  files: readonly string[];
  /** Taken as they are, when they are there. */
  also: readonly string[];
  notice: string;
  /** What is done to some of the files. */
  change?: (name: string, data: Uint8Array) => Uint8Array;
  changed?: readonly string[];
}

/** Takes a model out of the archive of its makers, and only what is needed of it. */
async function unpack(archive: Source, save: Save, recipe: Recipe): Promise<ModelList> {
  const list: ModelList = { id: recipe.id, files: [] };
  const keep = async (name: string, size: number, pieces: Iterable<Uint8Array>) => {
    await save(name, pieces);
    list.files.push({ name, size });
  };
  const wanted = [...recipe.files, ...recipe.also];
  for (const file of packedFiles(unzip(archive))) {
    const name = file.name.slice(file.name.lastIndexOf('/') + 1);
    if (!wanted.includes(name)) continue;
    if (recipe.change && recipe.changed?.includes(name)) {
      const data = recipe.change(name, whole(file));
      await keep(name, data.length, [data]);
    } else await keep(name, file.size, file.pieces);
  }
  const missing = recipe.files.filter((name) => !list.files.some((file) => file.name === name));
  if (missing.length > 0) throw new Error(`The archive has no ${missing.join(', ')}`);
  const notice = new TextEncoder().encode(recipe.notice);
  await keep(NOTICE, notice.length, [notice]);
  return list;
}

/** The voice, that also becomes lighter. */
export const prepareVoice = (archive: Source, save: Save): Promise<ModelList> =>
  unpack(archive, save, {
    id: MODEL_ID,
    files: MODEL_FILES,
    also: [LICENCE],
    notice: NOTICE_TEXT,
    changed: [FILES.estimator],
    change: (_name, data) => lighten(data),
  });

export const prepareEars = (archive: Source, save: Save): Promise<ModelList> =>
  unpack(archive, save, {
    id: EAR_MODEL_ID,
    files: EAR_MODEL_FILES,
    also: [],
    notice: EAR_NOTICE_TEXT,
  });
