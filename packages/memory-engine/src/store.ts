import type { MemoryKind, MemorySource } from '@jarvis/types';

export interface MemoryRecord {
  id: string;
  userId: string;
  kind: MemoryKind;
  content: string;
  /** 0 = trivia, 1 = essential. */
  importance: number;
  pinned: boolean;
  projectId: string | null;
  /** How many times the user had to say it. */
  corrections: number;
  source: MemorySource;
  conversationId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type NewMemory = Omit<MemoryRecord, 'id' | 'corrections' | 'createdAt' | 'updatedAt'>;

export interface Embedded {
  embedding: number[];
  /** Vectors are compared only with vectors of the same model. */
  embeddingModel: string;
}

export type MemoryPatch = Partial<
  Pick<MemoryRecord, 'kind' | 'content' | 'importance' | 'pinned' | 'projectId'>
>;
/** What only the engine changes. */
export type LearntPatch = Partial<Pick<MemoryRecord, 'corrections' | 'conversationId'>>;

export interface MemoryFilter {
  kinds?: readonly MemoryKind[];
  projectId?: string;
}

/** Persistence port. Every method is scoped to one user. */
export interface MemoryStore {
  insert(memory: NewMemory & Embedded & { corrections: number }): Promise<MemoryRecord>;
  update(
    userId: string,
    id: string,
    patch: MemoryPatch & LearntPatch & Partial<Embedded>,
  ): Promise<MemoryRecord | null>;
  get(userId: string, id: string): Promise<MemoryRecord | null>;
  /** Nearest memories by cosine similarity, best first. */
  searchByVector(
    userId: string,
    query: Embedded,
    limit: number,
    filter?: MemoryFilter,
  ): Promise<{ memory: MemoryRecord; similarity: number }[]>;
  /** Full-text matches, best first. */
  searchByText(
    userId: string,
    query: string,
    limit: number,
    filter?: MemoryFilter,
  ): Promise<MemoryRecord[]>;
  /** Whatever is being talked about, those that count the most. */
  top(
    userId: string,
    limit: number,
    filter?: MemoryFilter & { pinned?: true },
  ): Promise<MemoryRecord[]>;
  markAccessed(userId: string, ids: string[]): Promise<void>;
}
