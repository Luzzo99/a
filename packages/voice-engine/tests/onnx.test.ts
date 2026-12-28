import * as ort from 'onnxruntime-web';
import { beforeAll, expect, it } from 'vitest';
import { FILES, VoiceEngine } from '../src/engine.ts';
import { onnxRuntime } from '../src/onnx.ts';
import { lighten } from '../src/prepare/lighten.ts';
import { HUM_PACE, humFiles } from '../src/testing/index.ts';

const runtime = onnxRuntime(ort);
const files = humFiles();
const read = (name: string) => Promise.resolve(files.get(name) as Uint8Array);

beforeAll(() => {
  ort.env.wasm.numThreads = 1;
  ort.env.logLevel = 'error';
});

it('hums with the true models of the tests', async () => {
  const engine = await VoiceEngine.open(runtime, read);
  const file = await engine.say({ text: 'Ciao', voice: 'm1', language: 'it', speed: 1 });
  const seconds = ('<it>Ciao.</it>'.length * HUM_PACE) / 1.05;
  expect((file.length - 44) / 2 / 44_100).toBeCloseTo(seconds + 0.28, 1);
  const samples = new Int16Array(file.buffer, 44);
  expect(samples.reduce((most, value) => Math.max(most, value), 0)).toBeGreaterThan(4_000);
  await engine.close();
});

it('makes a model lighter without changing what it answers', async () => {
  const model = files.get(FILES.estimator) as Uint8Array;
  const light = lighten(model);
  const text = Buffer.from(light).toString('latin1');
  expect(text).toContain('DynamicQuantizeMatMul');
  expect(text).not.toContain('Conv');
  expect(text).not.toContain('DequantizeLinear');

  const dims = [1, 144, 3];
  const inputs = {
    noisy_latent: { data: Float32Array.from({ length: 144 * 3 }, (_, i) => Math.sin(i)), dims },
    text_emb: { data: new Float32Array(8), dims: [1, 4, 2] },
    style_ttl: { data: new Float32Array(6), dims: [1, 2, 3] },
    latent_mask: { data: new Float32Array(3), dims: [1, 1, 3] },
    text_mask: { data: new Float32Array(2), dims: [1, 1, 2] },
    current_step: { data: Float32Array.of(0), dims: [1] },
    total_step: { data: Float32Array.of(5), dims: [1] },
  };
  const [before, after] = await Promise.all(
    [model, light].map(
      async (one) =>
        (await (await runtime.open(one)).run(inputs)).denoised_latent?.data as Float32Array,
    ),
  );
  expect(before).toHaveLength(144 * 3);
  before?.forEach((value, index) => expect(after?.[index]).toBeCloseTo(value, 2));
  // What is already light stays as it is.
  expect(lighten(light).length).toBeGreaterThanOrEqual(light.length);
});

it('makes whole numbers of the big tables that are not yet', async () => {
  const { bytesOf, FLOAT, GRAPH, MODEL, operators, writeNode, writeTensor } =
    await import('../src/prepare/onnx-file.ts');
  const { field, join } = await import('../src/prepare/protobuf.ts');
  const [rows, columns] = [800, 700];
  const weights = Float32Array.from({ length: rows * columns }, (_, i) => Math.sin(i * i) / 10);
  const shape = (size: number | string) => field(1, field(typeof size === 'number' ? 1 : 2, size));
  const place = (name: string, dims: (number | string)[]) =>
    join([
      field(1, name),
      field(2, field(1, join([field(1, FLOAT), field(2, join(dims.map(shape)))]))),
    ]);
  const conv = {
    type: 'Conv',
    input: ['x', 'w'],
    output: ['y'],
    attributes: { group: 1, kernel_shape: [1] },
  };
  const table = { name: 'w', type: FLOAT, dims: [rows, columns, 1], data: bytesOf(weights) };
  const model = join([
    field(MODEL.version, 10),
    field(
      MODEL.graph,
      join([
        field(GRAPH.node, writeNode(conv)),
        field(GRAPH.name, 'big'),
        field(GRAPH.initializer, writeTensor(table)),
        field(GRAPH.input, place('x', [1, columns, 'time'])),
        field(GRAPH.output, place('y', [1, rows, 'time'])),
      ]),
    ),
    field(MODEL.operators, operators('', 19)),
  ]);
  const light = lighten(model);
  expect(light.length).toBeLessThan(model.length / 3);
  const x = {
    data: Float32Array.from({ length: columns * 2 }, (_, i) => Math.cos(i)),
    dims: [1, columns, 2],
  };
  const [before, after] = await Promise.all(
    [model, light].map(
      async (one) => (await (await runtime.open(one)).run({ x })).y?.data as Float32Array,
    ),
  );
  const error = before?.reduce((sum, value, i) => sum + (value - (after?.[i] ?? 0)) ** 2, 0) ?? 1;
  const all = before?.reduce((sum, value) => sum + value ** 2, 0) ?? 0;
  expect(Math.sqrt(error / all)).toBeLessThan(0.02);
});
