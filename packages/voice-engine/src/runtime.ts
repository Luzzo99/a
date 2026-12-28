/** Numbers that a model takes or gives, with their shape. */
export interface Values {
  data: Float32Array | BigInt64Array | Int32Array;
  dims: readonly number[];
}
/** One of the models, ready to work. */
export interface Session {
  run(inputs: Record<string, Values>): Promise<Record<string, Values>>;
  close(): Promise<void>;
}
/** The numbers of a model that are in a file of their own, with the name by which the model calls it. */
export interface Weights {
  name: string;
  data: Uint8Array;
}
/** What runs the models: ONNX Runtime, that every computer starts in its own way. */
export interface Runtime {
  open(model: Uint8Array, weights?: Weights): Promise<Session>;
}

/** Lets what has arrived in the meantime be read: a model that works lets nothing else happen. */
export const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
