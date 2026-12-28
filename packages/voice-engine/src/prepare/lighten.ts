import {
  bytesOf,
  FLOAT,
  floatsOf,
  GRAPH,
  INT8,
  MODEL,
  operators,
  readNode,
  readTensor,
  writeNode,
  writeTensor,
  type Node,
  type Tensor,
} from './onnx-file.ts';
import { field, fields, join } from './protobuf.ts';

/** Smaller tables are left as they are: there would be nothing to gain. */
const WORTH_IT = 500_000;
const WHOLE = 127;

/** The weights of a convolution as whole numbers, with what each row has to be multiplied by. */
interface Whole {
  weights: Int8Array;
  scale: Float32Array;
  rows: number;
  columns: number;
}

/** Rows become columns: a product wants them the other way round. */
function turned({ weights, rows, columns }: Whole): Int8Array {
  const result = new Int8Array(weights.length);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      result[column * rows + row] = weights[row * columns + column] as number;
    }
  }
  return result;
}

function rounded({ dims: [rows = 0, columns = 0], ...tensor }: Tensor): Whole {
  const values = floatsOf({ ...tensor, dims: [] });
  const weights = new Int8Array(values.length);
  const scale = new Float32Array(rows);
  for (let row = 0; row < rows; row += 1) {
    const line = values.subarray(row * columns, (row + 1) * columns);
    const step = line.reduce((most, value) => Math.max(most, Math.abs(value)), 0) / WHOLE || 1;
    scale[row] = step;
    line.forEach((value, column) => {
      weights[row * columns + column] = Math.max(-WHOLE, Math.min(WHOLE, Math.round(value / step)));
    });
  }
  return { weights, scale, rows, columns };
}

/**
 * The same model in half the time. Three quarters of it went in convolutions of one point, that is
 * products of tables: their weights are kept as whole numbers, but were turned into fractions before
 * every product. Here they stay as they are, and the processor multiplies them many at a time.
 */
export function lighten(model: Uint8Array): Uint8Array {
  const parts = [...fields(model)];
  const graph = parts.find(({ number }) => number === MODEL.graph)?.value;
  if (!(graph instanceof Uint8Array)) throw new Error('This model has no graph');
  const inside = [...fields(graph)];
  const tensors = new Map<string, Tensor>();
  const makers = new Map<string, Node>();
  const nodes: Node[] = [];
  for (const { number, value } of inside) {
    if (number === GRAPH.initializer) {
      const tensor = readTensor(value as Uint8Array);
      tensors.set(tensor.name, tensor);
    } else if (number === GRAPH.node) {
      const node = readNode(value as Uint8Array);
      nodes.push(node);
      node.output.forEach((name) => makers.set(name, node));
    }
  }

  const wholeOf = (name: string): Whole | null => {
    const maker = makers.get(name);
    if (maker?.type === 'DequantizeLinear') {
      const [weights, scale, zero] = maker.input.map((input) => tensors.get(input));
      if (weights?.type !== INT8 || !scale || zero?.data.some((byte) => byte !== 0)) return null;
      const [rows = 0, columns = 0] = weights.dims;
      const each = floatsOf(scale);
      return {
        weights: new Int8Array(weights.data.slice().buffer),
        scale: each.length === rows ? each : new Float32Array(rows).fill(each[0] as number),
        rows,
        columns,
      };
    }
    const tensor = tensors.get(name);
    return tensor?.type === FLOAT && tensor.data.length / 4 > WORTH_IT ? rounded(tensor) : null;
  };

  const added: Uint8Array[] = [];
  const changed = new Map<Node, Node[]>();
  for (const node of nodes) {
    const { kernel_shape: kernel, group = 1 } = node.attributes;
    if (node.type !== 'Conv' || group !== 1 || String(kernel) !== '1') continue;
    const [from = '', weights = '', ...bias] = node.input;
    const whole = wholeOf(weights);
    if (!whole) continue;
    const name = (what: string) => `light_${changed.size}_${what}`;
    const { rows, columns } = whole;
    const tables: Omit<Tensor, 'name'>[] = [
      { type: INT8, dims: [columns, rows], data: bytesOf(turned(whole)) },
      { type: FLOAT, dims: [rows], data: bytesOf(whole.scale) },
      { type: INT8, dims: [1], data: new Uint8Array(1) },
    ];
    const names = ['weights', 'scale', 'zero'].map(name);
    tables.forEach((table, index) => {
      added.push(writeTensor({ ...table, name: names[index] as string }));
    });
    const turn = { type: 'Transpose', attributes: { perm: [0, 2, 1] } };
    changed.set(node, [
      { ...turn, input: [from], output: [name('in')] },
      {
        type: 'DynamicQuantizeMatMul',
        domain: 'com.microsoft',
        input: [name('in'), ...names, ...bias],
        output: [name('out')],
        attributes: {},
      },
      { ...turn, input: [name('out')], output: node.output },
    ]);
  }

  // What was read only by the convolutions is not needed any more.
  const used = new Set<string>();
  const kept = nodes.filter((node) => !changed.has(node));
  for (const node of [...kept.filter(({ type }) => type !== 'DequantizeLinear')]) {
    node.input.forEach((name) => used.add(name));
  }
  const isUseless = (node: Node) =>
    node.type === 'DequantizeLinear' && node.output.every((name) => !used.has(name));
  for (const node of kept) if (!isUseless(node)) node.input.forEach((name) => used.add(name));
  for (const list of changed.values())
    list.forEach(({ input }) => input.forEach((name) => used.add(name)));

  let next = 0;
  const result: Uint8Array[] = [];
  for (const { number, value, raw } of inside) {
    if (number === GRAPH.initializer) {
      if (used.has(readTensor(value as Uint8Array).name)) result.push(raw);
      continue;
    }
    if (number !== GRAPH.node) {
      result.push(raw);
      continue;
    }
    const node = nodes[next] as Node;
    next += 1;
    const others = changed.get(node);
    if (others) result.push(...others.map((other) => field(GRAPH.node, writeNode(other))));
    else if (!isUseless(node)) result.push(raw);
  }
  return join([
    ...parts.filter(({ number }) => number !== MODEL.graph).map(({ raw }) => raw),
    field(MODEL.graph, join([...result, ...added.map((table) => field(GRAPH.initializer, table))])),
    field(MODEL.operators, operators('com.microsoft', 1)),
  ]);
}
