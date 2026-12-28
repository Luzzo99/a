import { FILES } from './engine.ts';

/** Supertonic 3, by Supertone, made smaller by the authors of sherpa-onnx. */
export const SOURCE = {
  url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2',
  size: 128_774_318,
  sha256: '82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427',
} as const;

/** To be changed with the files, or with what is done to them: those of before are thrown away. */
export const MODEL_ID = 'supertonic-3-int8-2026-05-11-a';
export const MODEL_FILES: readonly string[] = Object.values(FILES);
/** Kept with the others: whoever gives a copy to somebody else has to give these too. */
export const LICENCE = 'LICENSE';
export const NOTICE = 'NOTICE';
/** The licence of the models asks to be passed on, and to say what has been changed. */
export const NOTICE_TEXT = `Supertonic 3, by Supertone Inc.: https://github.com/supertone-inc/supertonic

The code is under the MIT licence, in the file ${LICENCE}. The models are under the BigScience Open
RAIL-M licence, which forbids some uses and has to be passed on with them:
https://huggingface.co/Supertone/supertonic-3/blob/main/LICENSE

JARVIS has changed ${FILES.estimator}, so that it is faster. The other files are as they
come from https://github.com/k2-fsa/sherpa-onnx.
`;

/** The files of a model, as they are written beside them. */
export interface ModelList {
  id: string;
  files: { name: string; size: number }[];
}
