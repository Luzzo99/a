import { API } from '@jarvis/types';
import type { Container } from '../../container';
import type { Router } from '../router';

/** The searches already made on the web. */
export function searchRoutes(router: Router, { searches }: Pick<Container, 'searches'>): void {
  router.on(API.listSearches, ({ user, query }) => searches.list(user.id, query));
  router.on(API.getSearch, ({ user, params }) => searches.get(user.id, params.id));
  router.on(API.deleteSearch, ({ user, params }) => searches.delete(user.id, params.id));
  router.on(API.clearSearches, ({ user }) => searches.clear(user.id));
}
