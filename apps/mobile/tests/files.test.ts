import { convertFormDataAsync } from 'expo/src/winter/fetch/convertFormData';
import type * as ExpoForm from 'expo/src/winter/FormData';
import { formWithData } from '@/services/files';
import type * as Files from '@/services/files';

/** Something that is only in the memory of the app: a voice, for example. */
const data = Uint8Array.of(82, 73, 70, 70, 0, 255);

it('what is only in the memory of a phone leaves as a file, whole', async () => {
  const { FormData: ofBrowser } = globalThis;
  const { default: OfPhone } = jest.requireActual<{ default: typeof FormData }>(
    'react-native/Libraries/Network/FormData',
  );
  jest.requireActual<typeof ExpoForm>('expo/src/winter/FormData').installFormDataPatch(OfPhone);
  globalThis.FormData = OfPhone;
  try {
    const form = formWithData(data, 'voce.wav', 'audio/wav');
    const { body } = await convertFormDataAsync(form, 'edge');
    const head = [
      '--edge',
      'content-disposition: form-data; name="file"; filename="voce.wav"',
      'content-type: audio/wav',
      '',
      '',
    ].join('\r\n');
    const start = head.length + data.length;
    expect(new TextDecoder().decode(body.subarray(0, head.length))).toBe(head);
    expect([...body.subarray(head.length, start)]).toEqual([...data]);
    expect(new TextDecoder().decode(body.subarray(start))).toBe('\r\n--edge--\r\n');
  } finally {
    globalThis.FormData = ofBrowser;
  }
});

it('and so does what is in the memory of a browser', async () => {
  const web = jest.requireActual<typeof Files>('@/services/files.web');
  const file = web.formWithData(data, 'voce.wav', 'audio/wav').get('file') as unknown as File;
  expect(file).toMatchObject({ name: 'voce.wav', type: 'audio/wav' });
  expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([...data]);
});
