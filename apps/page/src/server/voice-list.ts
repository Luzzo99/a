/** Read also by the scripts, which Node loads directly: no import without its extension. */
import { z } from 'zod';

/** The voice beside the page, in many small files. There are none where nobody has prepared it. */
export const VoiceFilesSchema = z.object({
  id: z.string(),
  files: z.array(
    z.object({
      name: z.string(),
      parts: z.array(z.object({ name: z.string(), size: z.number() })),
    }),
  ),
});
export type VoiceFiles = z.infer<typeof VoiceFilesSchema>;

/** What runs the models is not in a page that nobody has asked to speak: it comes with the voice. */
export const RUNTIME = 'onnxruntime.wasm';
