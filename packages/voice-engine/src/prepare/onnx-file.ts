import { field, fields, join, textOf } from './protobuf.ts';

/** Where the parts of a model are. */
export const MODEL = { version: 1, graph: 7, operators: 8 } as const;
export const GRAPH = { node: 1, name: 2, initializer: 5, input: 11, output: 12 } as const;
const NODE = { input: 1, output: 2, name: 3, type: 4, attribute: 5, domain: 7 } as const;
const ATTRIBUTE = { name: 1, integer: 3, tensor: 5, integers: 8, type: 20 } as const;
const TENSOR = { dims: 1, type: 2, name: 8, data: 9, elsewhere: 13, place: 14 } as const;
const ATTRIBUTE_INTEGER = 2;
const ATTRIBUTE_INTEGERS = 7;
export const FLOAT = 1;
export const INT8 = 3;
export const INT32 = 6;
export const INT64 = 7;

export interface Tensor {
  name: string;
  type: number;
  dims: number[];
  data: Uint8Array;
  /** The file where the numbers are, when they are not here: they are all that it contains. */
  file?: string;
}

/** An operation: what goes in, what comes out, and how it is done. */
export interface Node {
  type: string;
  name?: string;
  input: string[];
  output: string[];
  domain?: string;
  attributes: Record<string, number | number[]>;
}

/** The numbers of a list can be written one by one, or all together. */
function numbers(value: number | Uint8Array): number[] {
  if (typeof value === 'number') return [value];
  // Each one is written as a number without its field: one is put in front of all of them.
  const found: number[] = [];
  let start = 0;
  value.forEach((byte, index) => {
    if (byte >= 128) return;
    const [one] = fields(join([Uint8Array.of(8), value.subarray(start, index + 1)]));
    found.push(one?.value as number);
    start = index + 1;
  });
  return found;
}

export function readTensor(message: Uint8Array): Tensor {
  const tensor: Tensor = { name: '', type: 0, dims: [], data: new Uint8Array(0) };
  for (const { number, value } of fields(message)) {
    if (number === TENSOR.dims) tensor.dims.push(...numbers(value));
    else if (number === TENSOR.type) tensor.type = value as number;
    else if (number === TENSOR.name) tensor.name = textOf(value);
    else if (number === TENSOR.data) tensor.data = value as Uint8Array;
  }
  return tensor;
}

export function readNode(message: Uint8Array): Node {
  const node: Node = { type: '', input: [], output: [], attributes: {} };
  for (const { number, value } of fields(message)) {
    if (number === NODE.input) node.input.push(textOf(value));
    else if (number === NODE.output) node.output.push(textOf(value));
    else if (number === NODE.type) node.type = textOf(value);
    else if (number === NODE.attribute) {
      const parts = [...fields(value as Uint8Array)];
      const name = textOf(parts.find((part) => part.number === ATTRIBUTE.name)?.value);
      const integer = parts.find((part) => part.number === ATTRIBUTE.integer);
      const list = parts.filter((part) => part.number === ATTRIBUTE.integers);
      if (integer) node.attributes[name] = integer.value as number;
      else if (list.length > 0) node.attributes[name] = list.flatMap((part) => numbers(part.value));
    }
  }
  return node;
}

export const writeTensor = ({ name, type, dims, data, file }: Tensor): Uint8Array =>
  join([
    ...dims.map((size) => field(TENSOR.dims, size)),
    field(TENSOR.type, type),
    field(TENSOR.name, name),
    ...(file
      ? [
          field(TENSOR.elsewhere, join([field(1, 'location'), field(2, file)])),
          field(TENSOR.place, 1),
        ]
      : [field(TENSOR.data, data)]),
  ]);

export const writeNode = ({ type, name, input, output, domain, attributes }: Node): Uint8Array =>
  join([
    ...input.map((from) => field(NODE.input, from)),
    ...output.map((to) => field(NODE.output, to)),
    ...(name ? [field(NODE.name, name)] : []),
    field(NODE.type, type),
    ...Object.entries(attributes).map(([key, value]) => {
      const list = Array.isArray(value);
      return field(
        NODE.attribute,
        join([
          field(ATTRIBUTE.name, key),
          ...(list
            ? value.map((one) => field(ATTRIBUTE.integers, one))
            : [field(ATTRIBUTE.integer, value)]),
          field(ATTRIBUTE.type, list ? ATTRIBUTE_INTEGERS : ATTRIBUTE_INTEGER),
        ]),
      );
    }),
    ...(domain ? [field(NODE.domain, domain)] : []),
  ]);

/** Which set of operators a model uses. */
export const operators = (domain: string, version: number): Uint8Array =>
  join([field(1, domain), field(2, version)]);

export const bytesOf = (
  values: Float32Array | Int8Array | Int32Array | BigInt64Array,
): Uint8Array => new Uint8Array(values.buffer, values.byteOffset, values.byteLength);

/** They may begin anywhere in the file: a table of numbers wants a place of its own. */
export const floatsOf = ({ data }: Tensor): Float32Array => new Float32Array(data.slice().buffer);
