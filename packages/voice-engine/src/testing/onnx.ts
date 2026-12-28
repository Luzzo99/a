import {
  bytesOf,
  FLOAT,
  GRAPH,
  INT32,
  INT64,
  INT8,
  MODEL,
  operators,
  writeNode,
  writeTensor,
  type Node,
} from '../prepare/onnx-file.ts';
import { field, join } from '../prepare/protobuf.ts';

type Values = Float32Array | Int8Array | Int32Array | BigInt64Array;
/** With the name of a file, its numbers are there and not in the model. */
type Table = readonly [name: string, dims: number[], values: Values, file?: string];

const typeOf = (values: Values) =>
  values instanceof Float32Array
    ? FLOAT
    : values instanceof Int8Array
      ? INT8
      : values instanceof Int32Array
        ? INT32
        : INT64;

/** Something that goes in or out. The sizes that change have a name instead of a number. */
export function place(name: string, type: number, dims: readonly (number | string)[]): Uint8Array {
  const shape = dims.map((size) => field(1, field(typeof size === 'number' ? 1 : 2, size)));
  return join([field(1, name), field(2, field(1, join([field(1, type), field(2, join(shape))])))]);
}

/** A model written by hand, operation by operation. */
export function model(
  input: readonly Uint8Array[],
  nodes: readonly (Omit<Node, 'attributes'> & Partial<Pick<Node, 'attributes'>>)[],
  tables: readonly Table[],
  ...output: readonly Uint8Array[]
): Uint8Array {
  const graph = join([
    ...nodes.map((node) => field(GRAPH.node, writeNode({ attributes: {}, ...node }))),
    field(GRAPH.name, 'small'),
    ...tables.map(([name, dims, values, file]) =>
      field(
        GRAPH.initializer,
        writeTensor({
          name,
          dims,
          type: typeOf(values),
          data: bytesOf(values),
          ...(file && { file }),
        }),
      ),
    ),
    ...input.map((one) => field(GRAPH.input, one)),
    ...output.map((one) => field(GRAPH.output, one)),
  ]);
  return join([
    field(MODEL.version, 10),
    field(MODEL.graph, graph),
    field(MODEL.operators, operators('', 19)),
  ]);
}
