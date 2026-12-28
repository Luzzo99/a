/** A filter that looks at the last two values: what goes in counts by `b`, what came out by `a`. */
export interface Filter {
  b: readonly [number, number, number];
  a: readonly [number, number];
}

// They are from the "Cookbook formulae for audio EQ biquad filter coefficients" of R. Bristow-Johnson.

export function withoutLows(hertz: number, rate: number): Filter {
  const turn = (2 * Math.PI * hertz) / rate;
  const alpha = Math.sin(turn) / Math.SQRT2;
  const whole = 1 + alpha;
  const edge = (1 + Math.cos(turn)) / 2 / whole;
  return { b: [edge, -2 * edge, edge], a: [(-2 * Math.cos(turn)) / whole, (1 - alpha) / whole] };
}

export function withoutHighs(hertz: number, rate: number): Filter {
  const turn = (2 * Math.PI * hertz) / rate;
  const alpha = Math.sin(turn) / Math.SQRT2;
  const whole = 1 + alpha;
  const edge = (1 - Math.cos(turn)) / 2 / whole;
  return { b: [edge, 2 * edge, edge], a: [(-2 * Math.cos(turn)) / whole, (1 - alpha) / whole] };
}

export function louderAround(hertz: number, decibels: number, width: number, rate: number): Filter {
  const gain = 10 ** (decibels / 40);
  const turn = (2 * Math.PI * hertz) / rate;
  const alpha = Math.sin(turn) / (2 * width);
  const whole = 1 + alpha / gain;
  const middle = (-2 * Math.cos(turn)) / whole;
  return {
    b: [(1 + alpha * gain) / whole, middle, (1 - alpha * gain) / whole],
    a: [middle, (1 - alpha / gain) / whole],
  };
}

/** Changes one value after the other: what it returns depends also on those before. */
export function running({ b, a }: Filter): (value: number) => number {
  let [in1, in2, out1, out2] = [0, 0, 0, 0];
  return (value) => {
    const result = b[0] * value + b[1] * in1 + b[2] * in2 - a[0] * out1 - a[1] * out2;
    [in2, in1, out2, out1] = [in1, value, out1, result];
    return result;
  };
}
