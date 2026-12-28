// Stands in for Claude Code: the same options, the same lines on its output, the same call to the hook
// before each action. What it does is written in the instructions, as a list of steps in JSON.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
if (args[0] === '--version') {
  process.stdout.write('2.1.358 (Claude Code)\n');
  process.exit(0);
}
if (args[0] === 'auth') {
  const folder = process.env.CLAUDE_CONFIG_DIR;
  const access = folder && path.join(folder, '.credentials.json');
  if (args[1] === 'login') writeFileSync(access, '{}');
  process.exit(process.env.FAKE_CLAUDE_SIGNED_OUT || (access && !existsSync(access)) ? 1 : 0);
}

const option = (name) =>
  args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const session = option('resume') ?? '11111111-2222-4333-8444-555555555555';
const say = (line) => process.stdout.write(`${JSON.stringify({ ...line, session_id: session })}\n`);

let instructions = '';
for await (const part of process.stdin) instructions += part;
const { steps = [], result = 'Fatto.', failure = null } = JSON.parse(instructions);
const settings = JSON.parse(readFileSync(option('settings'), 'utf8'));
const tools = option('tools').split(',');
const [{ hooks }] = settings.hooks.PreToolUse;
const denials = [];

say({ type: 'system', subtype: 'init', cwd: process.cwd(), tools });
for (const [index, step] of steps.entries()) {
  if (step.say) {
    say({
      type: 'stream_event',
      parent_tool_use_id: null,
      event: { type: 'content_block_delta', delta: { type: 'text_delta', text: step.say } },
    });
    say({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_stop' } });
  }
  if (step.wait) await new Promise((resolve) => setTimeout(resolve, step.wait));
  if (step.report) {
    // What it was started with, for the tests to look at.
    const rules = readFileSync(option('append-system-prompt-file'), 'utf8');
    writeFileSync(step.report, JSON.stringify({ args, rules, env: process.env }));
  }
  if (!step.tool) continue;
  const id = `toolu_${index}`;
  const input = step.input ?? {};
  say({
    type: 'assistant',
    message: { role: 'assistant', content: [{ type: 'tool_use', id, name: step.tool, input }] },
  });
  const { answer, isError } = perform(step.tool, input, id);
  say({
    type: 'user',
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: id, content: answer, is_error: isError }],
    },
  });
}
if (failure === 'silent') process.exit(1);
if (failure) process.stderr.write(`${failure}\n`);
say({
  type: 'result',
  subtype: failure ? 'error_during_execution' : 'success',
  is_error: failure !== null,
  result: failure ?? result,
  permission_denials: denials,
});
process.exit(failure ? 1 : 0);

function perform(tool, input, id) {
  const deny = (reason) => {
    denials.push({ tool_name: tool, tool_use_id: id, tool_input: input });
    return { answer: reason, isError: true };
  };
  if (!tools.includes(tool)) return deny('This tool is not available');
  for (const { command, args: rest, onFailure } of hooks) {
    const { status, stdout, stderr } = spawnSync(command, rest, {
      input: JSON.stringify({ tool_name: tool, tool_input: input, cwd: process.cwd() }),
      encoding: 'utf8',
    });
    if (status === 2 || (status !== 0 && onFailure === 'block')) return deny(stderr);
    const said = stdout.trim() && JSON.parse(stdout).hookSpecificOutput;
    if (said?.permissionDecision === 'deny') return deny(said.permissionDecisionReason);
  }
  if (tool === 'Write') {
    mkdirSync(path.dirname(input.file_path), { recursive: true });
    writeFileSync(input.file_path, input.content);
    return { answer: 'File created successfully', isError: false };
  }
  if (tool === 'Bash' || tool === 'PowerShell') {
    if (input.remove) rmSync(input.remove);
    return { answer: input.output ?? '', isError: false };
  }
  return { answer: '', isError: false };
}
