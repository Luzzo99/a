import type { Logger } from '@jarvis/shared';
import type { RunEvent, ToolActivity } from '@jarvis/types';
import type { EventBus } from '../core/bus';
import type { KeyValueStore } from '../core/kv';

const LIVE_TTL_SECONDS = 3_600;
/** Groups the tokens written in this interval into one event. */
const FLUSH_MS = 40;

const channelOf = (runId: string) => `run:${runId}`;
const cancelChannelOf = (runId: string) => `run-cancel:${runId}`;
const textKey = (runId: string) => `run:${runId}:text`;
const activitiesKey = (runId: string) => `run:${runId}:activities`;

/**
 * Live side of a run. The text written so far is kept in the key-value store and is always updated
 * before the matching event is published: whoever subscribes first and reads the text afterwards
 * can miss nothing.
 */
export class RunStreams {
  constructor(
    private readonly bus: EventBus,
    private readonly kv: KeyValueStore,
    private readonly logger: Logger,
  ) {}

  async publish(event: RunEvent): Promise<void> {
    await this.bus.publish(channelOf(event.runId), JSON.stringify(event));
  }

  subscribe(runId: string, listener: (event: RunEvent) => void): Promise<() => void> {
    return this.bus.subscribe(channelOf(runId), (message) =>
      listener(JSON.parse(message) as RunEvent),
    );
  }

  async live(runId: string): Promise<{ text: string; activities: ToolActivity[] } | null> {
    const [text, activities] = await Promise.all([
      this.kv.get(textKey(runId)),
      this.kv.get(activitiesKey(runId)),
    ]);
    if (text === null && activities === null) return null;
    return { text: text ?? '', activities: JSON.parse(activities ?? '[]') as ToolActivity[] };
  }

  async requestCancel(runId: string): Promise<void> {
    await this.bus.publish(cancelChannelOf(runId), 'cancel');
  }

  onCancel(runId: string, listener: () => void): Promise<() => void> {
    return this.bus.subscribe(cancelChannelOf(runId), listener);
  }

  async open(runId: string, text: string, activities: ToolActivity[]): Promise<RunPublisher> {
    await this.kv.set(textKey(runId), text, LIVE_TTL_SECONDS);
    await this.kv.set(activitiesKey(runId), JSON.stringify(activities), LIVE_TTL_SECONDS);
    return new RunPublisher(runId, text, activities, this, this.kv, this.logger);
  }

  /** The run was deleted: stops the worker and tells whoever is reading, since it no longer can. */
  async close(runId: string): Promise<void> {
    await this.requestCancel(runId);
    await this.publish({ type: 'run.cancelled', runId });
    await this.forget(runId);
  }

  async forget(runId: string): Promise<void> {
    await this.kv.delete(textKey(runId));
    await this.kv.delete(activitiesKey(runId));
  }
}

/** Writes the live text and the tool activity of one run, in order. */
export class RunPublisher {
  private readonly activities: Map<string, ToolActivity>;
  private pending = '';
  private flushed: number;
  private timer: NodeJS.Timeout | undefined;
  private queue: Promise<void> = Promise.resolve();
  private text: string;

  constructor(
    private readonly runId: string,
    text: string,
    activities: ToolActivity[],
    private readonly streams: RunStreams,
    private readonly kv: KeyValueStore,
    private readonly logger: Logger,
  ) {
    this.text = text;
    this.flushed = text.length;
    this.activities = new Map(activities.map((activity) => [activity.callId, activity]));
  }

  /** The live view is a convenience: when it fails the run goes on and the answer is saved anyway. */
  private chain(task: () => Promise<void>): void {
    this.queue = this.queue.then(task).catch((error: unknown) => {
      this.logger.warn({ err: error, runId: this.runId }, 'live update failed');
    });
  }

  write(delta: string): void {
    this.text += delta;
    this.pending += delta;
    this.timer ??= setTimeout(() => this.flush(), FLUSH_MS);
  }

  private flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.pending) return;
    const text = this.pending;
    const offset = this.flushed;
    this.pending = '';
    this.flushed += text.length;
    this.chain(async () => {
      await this.kv.append(textKey(this.runId), text, LIVE_TTL_SECONDS);
      await this.streams.publish({ type: 'run.delta', runId: this.runId, offset, text });
    });
  }

  /** Discards the text after `length` and tells the clients to start again from there. */
  reset(length: number): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = '';
    this.text = this.text.slice(0, length);
    this.flushed = this.text.length;
    const text = this.text;
    const activities = this.listActivities();
    this.chain(async () => {
      await this.kv.set(textKey(this.runId), text, LIVE_TTL_SECONDS);
      await this.streams.publish({
        type: 'run.snapshot',
        runId: this.runId,
        status: 'running',
        text,
        activities,
      });
    });
  }

  activity(activity: ToolActivity): void {
    this.flush();
    this.activities.set(activity.callId, activity);
    const all = JSON.stringify(this.listActivities());
    this.chain(async () => {
      await this.kv.set(activitiesKey(this.runId), all, LIVE_TTL_SECONDS);
      await this.streams.publish({ type: 'run.tool', runId: this.runId, activity });
    });
  }

  listActivities(): ToolActivity[] {
    return [...this.activities.values()];
  }

  /** Resolves when everything written so far has been published. */
  async drain(): Promise<void> {
    this.flush();
    await this.queue;
  }
}
