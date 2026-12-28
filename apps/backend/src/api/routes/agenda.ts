import { API } from '@jarvis/types';
import type { Container } from '../../container';
import type { Router } from '../router';

/** Appointments, notes and the view of the days. */
export function agendaRoutes(
  router: Router,
  { agenda, appointments, notes }: Pick<Container, 'agenda' | 'appointments' | 'notes'>,
): void {
  router.on(API.getAgenda, ({ user, query }) => agenda.read(user, { ...query, linked: true }));
  router.on(API.getBriefing, ({ user }) => agenda.briefing(user));

  router.on(API.createAppointment, ({ user, body }) => appointments.create(user, body));
  router.on(API.getAppointment, ({ user, params, query }) =>
    appointments.get(user.id, params.id, query.day),
  );
  router.on(API.updateAppointment, ({ user, params, query, body }) =>
    appointments.update(user, params.id, body, query),
  );
  router.on(API.deleteAppointment, ({ user, params, query }) =>
    appointments.delete(user.id, params.id, query.day),
  );

  router.on(API.listNotes, ({ user, query }) => notes.list(user.id, query));
  router.on(API.createNote, ({ user, body }) => notes.create(user.id, body));
  router.on(API.getNote, ({ user, params }) => notes.get(user.id, params.id));
  router.on(API.updateNote, ({ user, params, body }) => notes.update(user.id, params.id, body));
  router.on(API.deleteNote, ({ user, params }) => notes.delete(user.id, params.id));
}
