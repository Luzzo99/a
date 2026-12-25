/** Takes the place of the library of Prometheus: nobody measures a server inside a page. */
class Metric {
  inc(): void {}
  dec(): void {}
  set(): void {}
  observe(): void {}
  remove(): void {}
  reset(): void {}
  startTimer() {
    return () => 0;
  }
}
export { Metric as Counter, Metric as Gauge, Metric as Histogram };

export class Registry {
  readonly contentType = 'text/plain';
  metrics = async () => '';
}
export const collectDefaultMetrics = () => {};
