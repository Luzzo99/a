import { truncate } from '@jarvis/shared';
import {
  COMPUTER_REQUESTS,
  type ComputerReply,
  type ComputerRequestInput,
  type ComputerRequestKind,
  type ComputerRequestOutput,
} from '@jarvis/types';
import type { Files } from './files';
import type { Folders } from './folders';
import type { Repositories } from './git';
import { explain, invalid } from './problems';
import { findProjects } from './projects';
import { describeSystem } from './system';
import type { Tasks } from './tasks';

type Handlers = {
  [K in ComputerRequestKind]: (input: ComputerRequestInput<K>) => Promise<ComputerRequestOutput<K>>;
};

export interface RequestTools {
  folders: Folders;
  files: Files;
  repositories: Repositories;
  tasks: Tasks;
}

/** What is done at once, while the server waits. */
export class Requests {
  private readonly handlers: Handlers;

  constructor({ folders, files, repositories, tasks }: RequestTools) {
    this.handlers = {
      projects: () => findProjects(folders),
      list: (input) => files.list(input),
      read: (input) => files.read(input),
      search: (input) => files.search(input),
      write: (input) => files.write(input),
      edit: (input) => files.edit(input),
      delete: (input) => files.delete(input),
      git: ({ path, git }) => repositories.run(path, git),
      create: (input) => repositories.create(input),
      system: () => describeSystem(folders),
      undo: ({ taskId }) => tasks.undo(taskId),
    };
  }

  async answer(kind: ComputerRequestKind, input: unknown): Promise<ComputerReply> {
    try {
      const { success, data } = COMPUTER_REQUESTS[kind].input.safeParse(input);
      if (!success) throw invalid('Richiesta non valida: aggiorna JARVIS Computer su questo PC');
      const handler = this.handlers[kind] as (input: unknown) => Promise<unknown>;
      return { ok: true, output: await handler(data) };
    } catch (error) {
      return { ok: false, error: truncate(explain(error), 2_000) };
    }
  }
}
