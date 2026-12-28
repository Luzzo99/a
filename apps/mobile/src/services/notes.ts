import { API, type Note } from '@jarvis/types';
import { t } from '@/i18n';
import { showToast } from '@/stores/feedback';
import { describeError } from './errors';
import { call, refresh } from './query';

export interface Draft {
  text: string;
  projectId: string | null;
}

/** Keeps a note while it is written: leaving the page, or the app, is enough to save it. */
export class NoteKeeper {
  private id: string | null;
  private saved: Draft;
  private draft: Draft;
  private last: Promise<boolean> = Promise.resolve(true);
  private gone = false;

  constructor(note: Note | null, projectId: string | null) {
    this.id = note?.id ?? null;
    this.saved = note ? { text: note.text, projectId: note.projectId } : { text: '', projectId };
    this.draft = this.saved;
  }

  write(draft: Draft): void {
    this.draft = draft;
  }

  /** It was deleted: nothing of it is saved any more, or it would come back. */
  drop(): void {
    this.gone = true;
  }

  /** False when it could not be saved. One at a time, or a new note would become two. */
  save(): Promise<boolean> {
    this.last = this.last.then(() => this.store());
    return this.last;
  }

  private async store(): Promise<boolean> {
    const { projectId } = this.draft;
    const text = this.draft.text.trim();
    const same = text === this.saved.text && projectId === this.saved.projectId;
    if (this.gone || !text || same) return true;
    const body = { text, projectId };
    try {
      if (this.id) await call(API.updateNote, { params: { id: this.id }, body });
      else this.id = (await call(API.createNote, { body })).id;
    } catch (error) {
      showToast(t('notes.notSaved', { reason: describeError(error) }), {
        tone: 'error',
        onPress: () => void this.save(),
      });
      return false;
    }
    this.saved = body;
    refresh(API.listNotes, API.getNote);
    return true;
  }
}
