import { FILES } from './engine.ts';
import {
  bytesOf,
  FLOAT,
  GRAPH,
  INT64,
  INT8,
  MODEL,
  operators,
  writeNode,
  writeTensor,
  type Node,
} from './prepare/onnx-file.ts';
import { field, join } from './prepare/protobuf.ts';
import { wav } from './wav.ts';

/**
 * A voice of a few kilobytes that can only hum: for the tests, which then run the same models, the
 * same way, without the hundred megabytes of the real one.
 */
const RATE = 44_100;
const CHUNK = 512;
const TOGETHER = 6;
const WIDTH = 144;
/** Seconds for every character. */
export const HUM_PACE = 0.06;
const HUM_HZ = 220;

type Values = Float32Array | Int8Array | BigInt64Array;
type Table = readonly [name: string, dims: number[], values: Values];

/** Something that goes in or out. The sizes that change have a name instead of a number. */
function place(name: string, type: number, dims: readonly (number | string)[]): Uint8Array {
  const shape = dims.map((size) => field(1, field(typeof size === 'number' ? 1 : 2, size)));
  return join([field(1, name), field(2, field(1, join([field(1, type), field(2, join(shape))])))]);
}

function model(
  input: readonly Uint8Array[],
  nodes: readonly (Omit<Node, 'attributes'> & Partial<Pick<Node, 'attributes'>>)[],
  tables: readonly Table[],
  output: Uint8Array,
): Uint8Array {
  const typeOf = (values: Values) =>
    values instanceof Float32Array ? FLOAT : values instanceof Int8Array ? INT8 : INT64;
  const graph = join([
    ...nodes.map((node) => field(GRAPH.node, writeNode({ attributes: {}, ...node }))),
    field(GRAPH.name, 'hum'),
    ...tables.map(([name, dims, values]) =>
      field(
        GRAPH.initializer,
        writeTensor({ name, dims, type: typeOf(values), data: bytesOf(values) }),
      ),
    ),
    ...input.map((one) => field(GRAPH.input, one)),
    field(GRAPH.output, output),
  ]);
  return join([
    field(MODEL.version, 10),
    field(MODEL.graph, graph),
    field(MODEL.operators, operators('', 19)),
  ]);
}

const TEXT = place('text_ids', INT64, [1, 'text']);
const TEXT_MASK = place('text_mask', FLOAT, [1, 1, 'text']);
const STYLE = place('style_ttl', FLOAT, [1, 2, 3]);

const duration = () =>
  model(
    [TEXT, place('style_dp', FLOAT, [1, 2, 3]), TEXT_MASK],
    [
      { type: 'ReduceSum', input: ['text_mask'], output: ['count'], attributes: { keepdims: 0 } },
      { type: 'Mul', input: ['count', 'pace'], output: ['duration'] },
    ],
    [['pace', [], Float32Array.of(HUM_PACE)]],
    place('duration', FLOAT, []),
  );

const encoder = () =>
  model(
    [TEXT, STYLE, TEXT_MASK],
    [{ type: 'Mul', input: ['text_mask', 'ones'], output: ['text_emb'] }],
    [['ones', [1, 4, 1], new Float32Array(4).fill(1)]],
    place('text_emb', FLOAT, [1, 4, 'text']),
  );

/** With weights kept as the real one keeps them. Each step leaves half of what there was. */
const estimator = () =>
  model(
    [
      place('noisy_latent', FLOAT, [1, WIDTH, 'time']),
      place('text_emb', FLOAT, [1, 4, 'text']),
      STYLE,
      place('latent_mask', FLOAT, [1, 1, 'time']),
      TEXT_MASK,
      place('current_step', FLOAT, [1]),
      place('total_step', FLOAT, [1]),
    ],
    [
      {
        type: 'DequantizeLinear',
        input: ['whole', 'scale', 'zero'],
        output: ['weights'],
        attributes: { axis: 0 },
      },
      {
        type: 'Conv',
        input: ['noisy_latent', 'weights', 'bias'],
        output: ['denoised_latent'],
        attributes: { group: 1, kernel_shape: [1] },
      },
    ],
    [
      [
        'whole',
        [WIDTH, WIDTH, 1],
        Int8Array.from({ length: WIDTH * WIDTH }, (_, index) =>
          index % (WIDTH + 1) === 0 ? 100 : 0,
        ),
      ],
      ['scale', [WIDTH], new Float32Array(WIDTH).fill(0.005)],
      ['zero', [WIDTH], new Int8Array(WIDTH)],
      ['bias', [WIDTH], new Float32Array(WIDTH)],
    ],
    place('denoised_latent', FLOAT, [1, WIDTH, 'time']),
  );

const vocoder = () => {
  const samples = CHUNK * TOGETHER;
  return model(
    [place('latent', FLOAT, [1, WIDTH, 'time'])],
    [
      {
        type: 'ReduceMean',
        input: ['latent', 'channels'],
        output: ['mean'],
        attributes: { keepdims: 1 },
      },
      { type: 'Mul', input: ['mean', 'nothing'], output: ['none'] },
      { type: 'Add', input: ['none', 'loud'], output: ['level'] },
      { type: 'Mul', input: ['level', 'wave'], output: ['waves'] },
      {
        type: 'Transpose',
        input: ['waves'],
        output: ['turned'],
        attributes: { perm: [0, 2, 1] },
      },
      { type: 'Reshape', input: ['turned', 'line'], output: ['wav_tts'] },
    ],
    [
      ['channels', [1], BigInt64Array.of(1n)],
      ['nothing', [], Float32Array.of(0)],
      ['loud', [], Float32Array.of(0.3)],
      ['line', [2], BigInt64Array.of(1n, -1n)],
      [
        'wave',
        [1, samples, 1],
        Float32Array.from({ length: samples }, (_, index) =>
          Math.sin((2 * Math.PI * HUM_HZ * index) / RATE),
        ),
      ],
    ],
    place('wav_tts', FLOAT, [1, 'samples']),
  );
};

/** Its files, with the names of the real ones. */
export function humFiles(): Map<string, Uint8Array> {
  const dims = BigInt64Array.of(10n, 2n, 3n, 10n, 2n, 3n);
  const settings = {
    ae: { sample_rate: RATE, base_chunk_size: CHUNK },
    ttl: { chunk_compress_factor: TOGETHER, latent_dim: WIDTH / TOGETHER },
  };
  return new Map([
    [FILES.duration, duration()],
    [FILES.encoder, encoder()],
    [FILES.estimator, estimator()],
    [FILES.vocoder, vocoder()],
    [
      FILES.voices,
      join([bytesOf(dims), bytesOf(Float32Array.from({ length: 120 }, (_, index) => index))]),
    ],
    [
      FILES.characters,
      new Uint8Array(Int32Array.from({ length: 0x250 }, (_, index) => index).buffer),
    ],
    [FILES.settings, new TextEncoder().encode(JSON.stringify(settings))],
  ]);
}

/** What a voice would give back that has nothing to say, for somebody who only looks at how long it is. */
export const silence = (seconds: number): Uint8Array =>
  wav([new Float32Array(Math.round(seconds * RATE))], RATE);
