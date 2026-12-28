import { API } from '@jarvis/types';
import type { Container } from '../../container';
import type { Router } from '../router';

/** What JARVIS has noticed and proposes. */
export function suggestionRoutes(router: Router, { suggestions }: Container): void {
  router.on(API.listSuggestions, async ({ user }) => ({ items: await suggestions.list(user) }));
  router.on(API.dismissSuggestion, ({ user, body }) => suggestions.dismiss(user, body.key));
}
