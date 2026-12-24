/** How long the same operation took, every time it was done. */
export class Timings {
  private readonly values = new Map<string, number[]>();

  add(name: string, milliseconds: number): void {
    const list = this.values.get(name) ?? [];
    this.values.set(name, list);
    list.push(milliseconds);
  }

  async time<T>(name: string, action: () => Promise<T>): Promise<T> {
    const start = performance.now();
    const result = await action();
    this.add(name, performance.now() - start);
    return result;
  }

  /** The time within which `share` of the operations ended. */
  percentile(name: string, share: number): number {
    const list = [...(this.values.get(name) ?? [])].sort((a, b) => a - b);
    return list[Math.min(list.length - 1, Math.floor(list.length * share))] ?? NaN;
  }

  get names(): string[] {
    return [...this.values.keys()];
  }

  /** A readable table, slowest first. */
  toString(): string {
    const rows = this.names
      .map((name) => ({
        name,
        count: this.values.get(name)?.length ?? 0,
        times: [0.5, 0.95, 0.99, 1].map((share) => this.percentile(name, share)),
      }))
      .sort((a, b) => (b.times[1] ?? 0) - (a.times[1] ?? 0));
    const line = (cells: string[]) =>
      cells.map((cell, index) => (index ? cell.padStart(9) : cell.padEnd(34))).join('');
    return [
      line(['millisecondi', 'volte', 'metà', '95%', '99%', 'massimo']),
      ...rows.map(({ name, count, times }) =>
        line([name, String(count), ...times.map((time) => time.toFixed(time < 10 ? 1 : 0))]),
      ),
    ].join('\n');
  }
}
