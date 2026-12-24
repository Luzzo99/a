import { AppError } from '@jarvis/shared';
import { API } from '@jarvis/types';
import type { Container } from '../../container';
import type { Router } from '../router';

const MAX_SUMMARY_DAYS = 3_700;

/** Projects, to-dos and the finance ledger. */
export function workRoutes(router: Router, { work, finance }: Container): void {
  router.on(API.listProjects, async ({ user }) => ({ items: await work.listProjects(user.id) }));
  router.on(API.createProject, ({ user, body }) => work.createProject(user.id, body));
  router.on(API.updateProject, ({ user, params, body }) =>
    work.updateProject(user.id, params.id, body),
  );
  router.on(API.deleteProject, ({ user, params }) => work.deleteProject(user.id, params.id));

  router.on(API.listTodos, ({ user, query }) => work.listTodos(user.id, query));
  router.on(API.createTodo, ({ user, body }) => work.createTodo(user.id, body));
  router.on(API.getTodo, ({ user, params }) => work.getTodo(user.id, params.id));
  router.on(API.updateTodo, ({ user, params, body }) => work.updateTodo(user.id, params.id, body));
  router.on(API.deleteTodo, ({ user, params }) => work.deleteTodo(user.id, params.id));

  router.on(API.listTransactions, ({ user, query }) => finance.list(user.id, query));
  router.on(API.createTransaction, ({ user, body }) => finance.create(user.id, body));
  router.on(API.deleteTransaction, ({ user, params }) => finance.delete(user.id, params.id));
  router.on(API.getFinanceSummary, async ({ user, query }) => {
    const days = (Date.parse(query.to) - Date.parse(query.from)) / 86_400_000;
    if (days < 0 || days > MAX_SUMMARY_DAYS) {
      throw new AppError('validation_error', 'Periodo non valido');
    }
    return { items: await finance.summaries(user.id, query.from, query.to) };
  });
}
