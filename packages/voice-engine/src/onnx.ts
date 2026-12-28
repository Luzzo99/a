import type { Runtime, Values } from './runtime.ts';

type Kind = 'float32' | 'int64' | 'int32';

/** The part of `onnxruntime-web` that is used here. */
interface Onnx {
  Tensor: new (type: Kind, data: never, dims: readonly number[]) => object;
  InferenceSession: {
    create(
      model: Uint8Array,
      options: {
        executionProviders: string[];
        graphOptimizationLevel: 'all';
        externalData?: { path: string; data: Uint8Array }[];
      },
    ): Promise<{
      run(
        inputs: Record<string, never>,
      ): Promise<Record<string, { data: unknown; dims: readonly number[] }>>;
      release(): Promise<void>;
    }>;
  };
}

const kindOf = ({ data }: Values): Kind =>
  data instanceof Float32Array ? 'float32' : data instanceof Int32Array ? 'int32' : 'int64';

/** ONNX Runtime, already told where its files are and how many threads it may use. */
export const onnxRuntime = ({ InferenceSession, Tensor }: Onnx): Runtime => ({
  async open(model, weights) {
    const session = await InferenceSession.create(model, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
      ...(weights && { externalData: [{ path: weights.name, data: weights.data }] }),
    });
    return {
      async run(inputs) {
        const given = Object.entries(inputs).map(
          ([name, values]) =>
            [name, new Tensor(kindOf(values), values.data as never, values.dims)] as const,
        );
        const results = await session.run(Object.fromEntries(given) as Record<string, never>);
        return Object.fromEntries(
          Object.entries(results).map(([name, { data, dims }]) => [
            name,
            { data: data as Values['data'], dims },
          ]),
        );
      },
      close: () => session.release(),
    };
  },
});
