import type {
  Embedded,
  LearntPatch,
  MemoryFilter,
  MemoryPatch,
  MemoryRecord,
  MemoryStore,
  NewMemory,
} from './store';

type Stored = MemoryRecord & Embedded & { accessCount: number };

function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  for (let index = 0; index < a.length; index += 1) dot += (a[index] ?? 0) * (b[index] ?? 0);
  return dot / (Math.hypot(...a) * Math.hypot(...b) || 1);
}

/** Memory store for tests, with the same visible behaviour as the PostgreSQL one. */
export class InMemoryMemoryStore implements MemoryStore {
  readonly rows = new Map<string, Stored>();
  private nextId = 1;

  constructor(private readonly clock: () => Date = () => new Date()) {}

  async insert(memory: NewMemory & Embedded & { corrections: number }): Promise<MemoryRecord> {
    const now = this.clock();
    const row = {
      ...memory,
      id: `mem-${this.nextId++}`,
      createdAt: now,
      updatedAt: now,
      accessCount: 0,
    };
    this.rows.set(row.id, row);
    return row;
  }

  async update(userId: string, id: string, patch: MemoryPatch & LearntPatch & Partial<Embedded>) {
    const row = this.rows.get(id);
    if (!row || row.userId !== userId) return null;
    const updated = { ...row, ...patch, updatedAt: this.clock() };
    this.rows.set(id, updated);
    return updated;
  }

  async get(userId: string, id: string) {
    const row = this.rows.get(id);
    return row?.userId === userId ? row : null;
  }

  private visible(userId: string, filter?: MemoryFilter): Stored[] {
    return [...this.rows.values()].filter(
      (row) =>
        row.userId === userId &&
        (!filter?.kinds || filter.kinds.includes(row.kind)) &&
        (!filter?.projectId || filter.projectId === row.projectId),
    );
  }

  async searchByVector(userId: string, query: Embedded, limit: number, filter?: MemoryFilter) {
    return this.visible(userId, filter)
      .filter((row) => row.embeddingModel === query.embeddingModel)
      .map((memory) => ({ memory, similarity: cosine(memory.embedding, query.embedding) }))
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, limit);
  }

  async searchByText(userId: string, query: string, limit: number, filter?: MemoryFilter) {
    const words = query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
    return this.visible(userId, filter)
      .map((memory) => ({
        memory,
        hits: words.filter((word) => memory.content.toLowerCase().includes(word)).length,
      }))
      .filter(({ hits }) => hits > 0)
      .sort((a, b) => b.hits - a.hits)
      .slice(0, limit)
      .map(({ memory }) => memory);
  }

  async top(userId: string, limit: number, filter?: MemoryFilter & { pinned?: true }) {
    return this.visible(userId, filter)
      .filter((row) => !filter?.pinned || row.pinned)
      .sort(
        (a, b) =>
          Number(b.pinned) - Number(a.pinned) ||
          b.corrections - a.corrections ||
          b.importance - a.importance ||
          b.updatedAt.getTime() - a.updatedAt.getTime(),
      )
      .slice(0, limit);
  }

  async markAccessed(userId: string, ids: string[]) {
    for (const id of ids) {
      const row = this.rows.get(id);
      if (row?.userId === userId) row.accessCount += 1;
    }
  }
}
