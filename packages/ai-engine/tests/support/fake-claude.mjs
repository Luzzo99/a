// Stands in for Claude Code: the same options, the same lines. What it writes is decided by the test, which
// answers at an address given before the options.
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';

const [address, ...args] = process.argv.slice(2);
const ask = async (what, body = {}) => {
  const response = await fetch(`${address}/${what}`, {
    method: 'POST',
    body: JSON.stringify({ pid: process.pid, args, ...body }),
  });
  return response.json();
};
if (args[0] === 'auth') process.exit((await ask('auth')).exit);

const option = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
await ask('start', {
  instructions: readFileSync(option('system-prompt-file'), 'utf8'),
  env: process.env,
  folder: process.cwd(),
});
for await (const line of createInterface({ input: process.stdin })) {
  const { lines, exit } = await ask('turn', { content: JSON.parse(line).message.content });
  for (const { wait, ...rest } of lines) {
    if (wait) await sleep(wait);
    if (rest.type) process.stdout.write(`${JSON.stringify(rest)}\n`);
  }
  if (exit !== undefined) process.exit(exit);
}
