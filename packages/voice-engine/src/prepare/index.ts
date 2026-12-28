import { FILES } from '../engine.ts';
import { LICENCE, MODEL_FILES, MODEL_ID, NOTICE, NOTICE_TEXT, type VoiceList } from '../model.ts';
import { unzip, type Source } from './bzip2.ts';
import { lighten } from './lighten.ts';
import { files } from './tar.ts';

export type { Source } from './bzip2.ts';

/** Takes the voice out of the archive of its makers, and makes it lighter. */
export async function prepare(
  archive: Source,
  save: (name: string, data: Uint8Array) => Promise<void>,
): Promise<VoiceList> {
  const wanted = [...MODEL_FILES, LICENCE];
  const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
  const list: VoiceList = { id: MODEL_ID, files: [] };
  const keep = async (name: string, data: Uint8Array) => {
    await save(name, data);
    list.files.push({ name, size: data.length });
  };
  for (const { name: path, data } of files(unzip(archive), (path) =>
    wanted.includes(nameOf(path)),
  )) {
    const name = nameOf(path);
    await keep(name, name === FILES.estimator ? lighten(data) : data);
  }
  const missing = MODEL_FILES.filter((name) => !list.files.some((file) => file.name === name));
  if (missing.length > 0) throw new Error(`The archive has no ${missing.join(', ')}`);
  await keep(NOTICE, new TextEncoder().encode(NOTICE_TEXT));
  return list;
}
