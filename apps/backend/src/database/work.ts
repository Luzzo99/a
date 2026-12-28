import { AppError } from '@jarvis/shared';
import type {
  CreateProjectRequestSchema,
  CreateTodoRequestSchema,
  Page,
  PageQuery,
  Project,
  Todo,
  UpdateProjectRequestSchema,
  UpdateTodoRequest,
} from '@jarvis/types';
import type { z } from 'zod';
import { buildUpdate, type Database, type Queryable } from './client';
import { decodeCursor, toPage } from './pagination';

interface ProjectRow {
  id: string;
  name: string;
  description: string;
  status: Project['status'];
  open_todos: number;
  done_todos: number;
  created_at: Date;
}

interface TodoRow {
  id: string;
  project_id: string | null;
  title: string;
  notes: string;
  priority: Todo['priority'];
  due_at: Date | null;
  completed_at: Date | null;
  created_at: Date;
}

const PROJECT_COLUMNS = `p.id, p.name, p.description, p.status, p.created_at,
  (select count(*) from todos t where t.project_id = p.id and t.completed_at is null) as open_todos,
  (select count(*) from todos t where t.project_id = p.id and t.completed_at is not null) as done_todos`;

function toProject(row: ProjectRow): Project {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    status: row.status,
    openTodos: row.open_todos,
    doneTodos: row.done_todos,
    createdAt: row.created_at.toISOString(),
  };
}

function toTodo(row: TodoRow): Todo {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    notes: row.notes,
    priority: row.priority,
    dueAt: row.due_at?.toISOString() ?? null,
    completedAt: row.completed_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  };
}

/** Projects and to-dos. */
export class WorkRepository {
  constructor(private readonly db: Database) {}

  /** A foreign key alone would accept the project of another user. */
  async assertProject(userId: string, projectId: string | null | undefined, db?: Queryable) {
    if (!projectId) return;
    const { rowCount } = await (db ?? this.db).query(
      'select 1 from projects where user_id = $1 and id = $2',
      [userId, projectId],
    );
    if (rowCount === 0) throw new AppError('not_found', 'Progetto non trovato');
  }

  async listProjects(userId: string): Promise<Project[]> {
    const { rows } = await this.db.query<ProjectRow>(
      `select ${PROJECT_COLUMNS} from projects p where p.user_id = $1
       order by p.status = 'active' desc, p.created_at desc limit 200`,
      [userId],
    );
    return rows.map(toProject);
  }

  async getProject(userId: string, id: string): Promise<Project> {
    const { rows } = await this.db.query<ProjectRow>(
      `select ${PROJECT_COLUMNS} from projects p where p.user_id = $1 and p.id = $2`,
      [userId, id],
    );
    if (!rows[0]) throw new AppError('not_found', 'Progetto non trovato');
    return toProject(rows[0]);
  }

  async createProject(
    userId: string,
    input: z.output<typeof CreateProjectRequestSchema>,
  ): Promise<Project> {
    const { rows } = await this.db.query<ProjectRow>(
      `insert into projects as p (user_id, name, description) values ($1, $2, $3)
       returning ${PROJECT_COLUMNS}`,
      [userId, input.name, input.description],
    );
    return toProject(rows[0] as ProjectRow);
  }

  async updateProject(
    userId: string,
    id: string,
    patch: z.output<typeof UpdateProjectRequestSchema>,
  ): Promise<Project> {
    const update = buildUpdate(
      { name: patch.name, description: patch.description, status: patch.status },
      3,
    );
    const { rows } = await this.db.query<ProjectRow>(
      `update projects p set ${update ? `${update.sql}, ` : ''}updated_at = now()
       where p.user_id = $1 and p.id = $2 returning ${PROJECT_COLUMNS}`,
      [userId, id, ...(update?.params ?? [])],
    );
    if (!rows[0]) throw new AppError('not_found', 'Progetto non trovato');
    return toProject(rows[0]);
  }

  async deleteProject(userId: string, id: string): Promise<void> {
    const { rowCount } = await this.db.query(
      'delete from projects where user_id = $1 and id = $2',
      [userId, id],
    );
    if (rowCount === 0) throw new AppError('not_found', 'Progetto non trovato');
  }

  async listTodos(
    userId: string,
    query: PageQuery & { status: 'open' | 'done'; projectId?: string },
  ): Promise<Page<Todo>> {
    // Open to-dos fit in one page: the limit only protects the server.
    if (query.status === 'open') {
      const { rows } = await this.db.query<TodoRow>(
        `select * from todos
         where user_id = $1 and completed_at is null and ($2::uuid is null or project_id = $2)
         order by due_at nulls last, array_position(array['high', 'normal', 'low'], priority), created_at
         limit 500`,
        [userId, query.projectId ?? null],
      );
      return { items: rows.map(toTodo), nextCursor: null };
    }
    const cursor = decodeCursor(query.cursor);
    const { rows } = await this.db.query<TodoRow>(
      `select * from todos
       where user_id = $1 and completed_at is not null and ($2::uuid is null or project_id = $2)
         and ($3::timestamptz is null or (completed_at, id) < ($3, $4::uuid))
       order by completed_at desc, id desc limit $5`,
      [userId, query.projectId ?? null, cursor?.at ?? null, cursor?.id ?? null, query.limit + 1],
    );
    return toPage(rows, query.limit, toTodo, (row) => ({
      at: row.completed_at as Date,
      id: row.id,
    }));
  }

  async createTodo(userId: string, input: z.output<typeof CreateTodoRequestSchema>): Promise<Todo> {
    await this.assertProject(userId, input.projectId);
    const { rows } = await this.db.query<TodoRow>(
      `insert into todos (user_id, project_id, title, notes, priority, due_at)
       values ($1, $2, $3, $4, $5, $6) returning *`,
      [userId, input.projectId, input.title, input.notes, input.priority, input.dueAt],
    );
    return toTodo(rows[0] as TodoRow);
  }

  async getTodo(userId: string, id: string): Promise<Todo> {
    const { rows } = await this.db.query<TodoRow>(
      'select * from todos where user_id = $1 and id = $2',
      [userId, id],
    );
    if (!rows[0]) throw new AppError('not_found', 'Attività non trovata');
    return toTodo(rows[0]);
  }

  async updateTodo(userId: string, id: string, patch: UpdateTodoRequest): Promise<Todo> {
    await this.assertProject(userId, patch.projectId);
    const update = buildUpdate(
      {
        title: patch.title,
        notes: patch.notes,
        priority: patch.priority,
        due_at: patch.dueAt,
        project_id: patch.projectId,
      },
      4,
    );
    const { rows } = await this.db.query<TodoRow>(
      `update todos set ${update ? `${update.sql}, ` : ''}updated_at = now(),
         completed_at = case when $3::boolean is null then completed_at
                             when $3 then coalesce(completed_at, now()) end
       where user_id = $1 and id = $2 returning *`,
      [userId, id, patch.completed ?? null, ...(update?.params ?? [])],
    );
    if (!rows[0]) throw new AppError('not_found', 'Attività non trovata');
    return toTodo(rows[0]);
  }

  async deleteTodo(userId: string, id: string): Promise<void> {
    const { rowCount } = await this.db.query('delete from todos where user_id = $1 and id = $2', [
      userId,
      id,
    ]);
    if (rowCount === 0) throw new AppError('not_found', 'Attività non trovata');
  }
}
