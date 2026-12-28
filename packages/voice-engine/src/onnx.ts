import type { Runtime } from './engine.ts';

/** The part of `onnxruntime-web` that is used here. */
interface Onnx {
  Tensor: new (type: 'float32' | 'int64', data: never, dims: readonly number[]) => object;
  InferenceSession: {
    create(
      model: Uint8Array,
      options: { executionProviders: string[]; graphOptimizationLevel: 'all' },
    ): Promise<{
      run(inputs: Record<string, never>): Promise<Record<string, { data: unknown }>>;
      release(): Promise<void>;
    }>;
  };
}

/** ONNX Runtime, already told where its files are and how many threads it may use. */
export const onnxRuntime = ({ InferenceSession, Tensor }: Onnx): Runtime => ({
  async open(model) {
    const session = await InferenceSession.create(model, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });
    return {
      async run(inputs) {
        const given = Object.entries(inputs).map(([name, { data, dims }]) => {
          const type = data instanceof Float32Array ? 'float32' : 'int64';
          return [name, new Tensor(type, data as never, dims)] as const;
        });
        const results = await session.run(Object.fromEntries(given) as Record<string, never>);
        return Object.fromEntries(
          Object.entries(results).map(([name, { data }]) => [name, data as Float32Array]),
        );
      },
      close: () => session.release(),
    };
  },
});
