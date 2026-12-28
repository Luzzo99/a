import { MAX_ATTACHMENTS, type Attachment } from '@jarvis/types';
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useTranslation } from '@/i18n';
import { sendFile, withdrawFile } from '@/services/attachments';
import { useCapabilities } from '@/services/capabilities';
import { forgetFile } from '@/services/files';
import { newId } from '@/services/id';
import { pickFiles, type PickedFile } from '@/services/picker';
import type { Outgoing } from '@/stores/chat';
import { showError, showToast } from '@/stores/feedback';

/** A file next to the words that are being written. */
export interface DraftFile {
  key: string;
  kind: Attachment['kind'];
  name: string;
  state: 'sending' | 'ready' | 'failed';
  /** Where it is on the phone, until the server has it. */
  picked: PickedFile | null;
  attachment: Attachment | null;
  /** No message has ever left with it. */
  fresh: boolean;
}

export interface Draft {
  text: string;
  setText: Dispatch<SetStateAction<string>>;
  files: DraftFile[];
  /** Lets the user choose other files. */
  attach: () => void;
  /** Adds files that have come in another way. */
  add: (files: PickedFile[]) => void;
  remove: (file: DraftFile) => void;
  retry: (file: DraftFile) => void;
  clear: () => void;
  /** Starts again from a message that did not leave. */
  restore: (message: Outgoing) => void;
}

/** What is being written in a page, with the files that go with it. */
export function useDraft(projectId: string | null = null): Draft {
  const { t } = useTranslation();
  const photos = useCapabilities()?.images ?? false;
  const [text, setText] = useState('');
  const [files, setFiles] = useState<DraftFile[]>([]);
  const uploads = useRef(new Map<string, AbortController>());
  useEffect(() => {
    const underway = uploads.current;
    return () => underway.forEach((upload) => upload.abort());
  }, []);

  const change = (key: string, news: Partial<DraftFile>) =>
    setFiles((all) => all.map((file) => (file.key === key ? { ...file, ...news } : file)));

  const upload = async (key: string, picked: PickedFile) => {
    const controller = new AbortController();
    uploads.current.set(key, controller);
    const { signal } = controller;
    try {
      const attachment = await sendFile(picked, projectId, signal);
      if (signal.aborted) await withdrawFile(attachment);
      forgetFile(picked.uri);
      change(key, { state: 'ready', attachment, picked: null });
    } catch (error) {
      if (signal.aborted) {
        forgetFile(picked.uri);
        return;
      }
      change(key, { state: 'failed' });
      showError(error);
    } finally {
      uploads.current.delete(key);
    }
  };

  const add = (picked: PickedFile[]) => {
    const room = MAX_ATTACHMENTS - files.length;
    if (picked.length > room) showToast(t('attachments.tooMany', { count: MAX_ATTACHMENTS }));
    const added = picked.slice(0, room).map((file) => ({ key: newId(), file }));
    picked.slice(room).forEach(({ uri }) => forgetFile(uri));
    setFiles((all) => [
      ...all,
      ...added.map(({ key, file }) => ({
        key,
        kind: file.kind,
        name: file.name,
        state: 'sending' as const,
        picked: file,
        attachment: null,
        fresh: true,
      })),
    ]);
    for (const { key, file } of added) void upload(key, file);
  };

  return {
    text,
    setText,
    files,
    add,
    attach: () => {
      const limit = MAX_ATTACHMENTS - files.length;
      if (limit <= 0) showToast(t('attachments.tooMany', { count: MAX_ATTACHMENTS }));
      else pickFiles({ photos, limit }).then(add, showError);
    },
    remove: ({ key, picked, attachment, fresh }) => {
      uploads.current.get(key)?.abort();
      setFiles((all) => all.filter((file) => file.key !== key));
      if (picked) forgetFile(picked.uri);
      if (attachment && fresh) withdrawFile(attachment).catch(showError);
    },
    retry: ({ key, picked }) => {
      if (!picked) return;
      change(key, { state: 'sending' });
      void upload(key, picked);
    },
    clear: () => {
      setText('');
      setFiles([]);
    },
    restore: ({ content, attachments }) => {
      setText(content);
      setFiles(
        attachments.map((attachment) => ({
          key: attachment.id,
          kind: attachment.kind,
          name: attachment.name,
          state: 'ready',
          picked: null,
          attachment,
          fresh: false,
        })),
      );
    },
  };
}
