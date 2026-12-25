import library from 'mammoth/lib/index.js';

/** In the browser the library wants the bytes of the document under another name. */
export default {
  ...library,
  convertToHtml: ({ buffer }: { buffer: Uint8Array }, options: object) =>
    library.convertToHtml({ arrayBuffer: buffer as unknown as ArrayBuffer }, options),
};
