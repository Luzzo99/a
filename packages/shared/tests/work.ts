/** How long a task keeps the processor busy, in milliseconds. What else the computer is doing does not count. */
export function workOf(task: () => unknown): number {
  const before = process.cpuUsage();
  task();
  const { user, system } = process.cpuUsage(before);
  return (user + system) / 1_000;
}
