export async function formWithFile(uri: string, name: string): Promise<FormData> {
  const form = new FormData();
  form.append('file', await (await fetch(uri)).blob(), name);
  return form;
}

export function formWithData(data: Uint8Array<ArrayBuffer>, name: string, type: string): FormData {
  const form = new FormData();
  form.append('file', new Blob([data], { type }), name);
  return form;
}

export const forgetFile = (uri: string): void => URL.revokeObjectURL(uri);

export async function saveFile(data: ArrayBuffer, name: string, mimeType: string): Promise<void> {
  const uri = URL.createObjectURL(new Blob([data], { type: mimeType }));
  const link = document.createElement('a');
  link.href = uri;
  link.download = name;
  link.click();
  // The browser reads the address after this function has returned.
  setTimeout(() => URL.revokeObjectURL(uri), 10_000);
}
