import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from '@prometheus-io/client';

export function createMetrics() {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });
  const registers = [registry];
  return {
    registry,
    httpDuration: new Histogram({
      name: 'jarvis_http_request_duration_seconds',
      help: 'Duration of HTTP requests, streams excluded',
      labelNames: ['method', 'route', 'status'] as const,
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
      registers,
    }),
    openStreams: new Gauge({
      name: 'jarvis_open_streams',
      help: 'Server-Sent Events connections currently open',
      registers,
    }),
    jobDuration: new Histogram({
      name: 'jarvis_job_duration_seconds',
      help: 'Duration of background jobs',
      labelNames: ['type', 'outcome'] as const,
      buckets: [0.05, 0.25, 1, 2.5, 5, 15, 30, 60, 180, 600],
      registers,
    }),
    jobsWaiting: new Gauge({
      name: 'jarvis_jobs_waiting',
      help: 'Jobs that should have started already',
      labelNames: ['queue'] as const,
      registers,
    }),
    lastBackup: new Gauge({
      name: 'jarvis_last_backup_timestamp_seconds',
      help: 'Time of the last good copy of the database, 0 when there is none',
      registers,
    }),
    runs: new Counter({
      name: 'jarvis_agent_runs_total',
      help: 'Agent runs by outcome',
      labelNames: ['kind', 'agent', 'outcome'] as const,
      registers,
    }),
    toolCalls: new Counter({
      name: 'jarvis_tool_calls_total',
      help: 'Tool calls by outcome',
      labelNames: ['tool', 'outcome'] as const,
      registers,
    }),
    aiTokens: new Counter({
      name: 'jarvis_ai_tokens_total',
      help: 'Tokens used by the AI provider',
      labelNames: ['direction'] as const,
      registers,
    }),
    injections: new Counter({
      name: 'jarvis_prompt_injections_total',
      help: 'Third-party contents that looked like a prompt injection',
      labelNames: ['tool'] as const,
      registers,
    }),
    pushes: new Counter({
      name: 'jarvis_push_total',
      help: 'Push notifications by outcome',
      labelNames: ['provider', 'outcome'] as const,
      registers,
    }),
  };
}

export type Metrics = ReturnType<typeof createMetrics>;
