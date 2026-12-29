import { API, NOTE_MAX_LENGTH, noteTitle, type Note } from '@jarvis/types';
import { useLocalSearchParams } from 'expo-router';
import { Mic, Square, Trash2 } from '@/components/icons';
import { useEffect, useRef, useState } from 'react';
import { AppState, Platform, StyleSheet } from 'react-native';
import { Button } from '@/components/button';
import { Loaded } from '@/components/feedback';
import { Field } from '@/components/form';
import { ProjectChooser } from '@/components/project-chooser';
import { Header, Screen, useBack } from '@/components/screen';
import { Text } from '@/components/text';
import { useDictation, type Dictation } from '@/hooks/use-dictation';
import { useOnceWritten } from '@/hooks/use-once-written';
import { useTranslation } from '@/i18n';
import { formatDate } from '@/i18n/format';
import { NoteKeeper } from '@/services/notes';
import { useAction, useApi } from '@/services/query';
import { confirm } from '@/stores/feedback';

export default function NotePage() {
  const { id, projectId } = useLocalSearchParams<{ id: string; projectId?: string }>();
  const note = useApi(API.getNote, { params: { id } }, { enabled: id !== 'new' });
  if (id === 'new') return <Editor note={null} projectId={projectId ?? null} />;
  if (note.data) return <Editor key={id} note={note.data} projectId={null} />;
  return (
    <Screen header={<Header />}>
      <Loaded query={note}>{() => null}</Loaded>
    </Screen>
  );
}

function Editor({ note, projectId }: { note: Note | null; projectId: string | null }) {
  const { t } = useTranslation();
  const goBack = useBack();
  const [text, setText] = useState(note?.text ?? '');
  const dictation = useDictation(setText, '\n');
  const [project, setProject] = useState(note ? note.projectId : projectId);
  const [saving, setSaving] = useState(false);
  const keeper = useRef<NoteKeeper>(null);
  useEffect(() => {
    keeper.current ??= new NoteKeeper(note, projectId);
    keeper.current.write({ text, projectId: project });
  });
  // The gesture that goes back asks nobody, and neither does who puts the phone in a pocket.
  useEffect(() => {
    const save = () => void keeper.current?.save();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') save();
    });
    return () => {
      subscription.remove();
      save();
    };
  }, []);
  const leave = async () => {
    setSaving(true);
    const saved = await keeper.current?.save();
    setSaving(false);
    // What could not be saved stays on the page.
    if (saved !== false) goBack();
  };
  const finish = useOnceWritten(dictation, () => void leave());
  const remove = useAction(API.deleteNote, {
    refreshes: [API.listNotes],
    onSuccess: () => {
      keeper.current?.drop();
      goBack();
    },
  });
  const askRemove = async () => {
    if (!note) return;
    const agreed = await confirm({
      title: t('notes.delete'),
      message: noteTitle(note.text),
      action: t('common.delete'),
      destructive: true,
    });
    if (agreed) remove.mutate({ params: { id: note.id } });
  };
  return (
    <Screen
      form
      header={
        <Header
          back={note ? 'arrow' : 'close'}
          title={noteTitle(text) || t('notes.new')}
          subtitle={note && t('notes.created', { date: formatDate(note.createdAt) })}
          onBack={finish}
        />
      }
      footer={<Button kind="primary" label={t('common.done')} busy={saving} onPress={finish} />}
    >
      <Field
        label={t('notes.one')}
        hint={t('notes.savedAlone')}
        value={text}
        onChangeText={(value) => {
          dictation.stop();
          setText(value);
        }}
        multiline
        maxLength={NOTE_MAX_LENGTH}
        autoFocus={!note}
        style={styles.text}
      />
      <DictationButton dictation={dictation} />
      <ProjectChooser value={project} onChange={setProject} />
      {note && (
        <Button
          kind="danger"
          icon={Trash2}
          label={t('notes.delete')}
          busy={remove.isPending}
          onPress={() => void askRemove()}
        />
      )}
    </Screen>
  );
}

/** What is said is added to the note. Where nobody writes it down, the keyboard of a phone can. */
function DictationButton({ dictation: { available, phase, toggle } }: { dictation: Dictation }) {
  const { t } = useTranslation();
  if (!available) {
    const touch = Platform.OS !== 'web' || matchMedia('(pointer: coarse)').matches;
    return touch ? (
      <Text variant="caption" tone="muted">
        {t('notes.keyboard')}
      </Text>
    ) : null;
  }
  const recording = phase === 'recording';
  return (
    <Button
      kind={recording ? 'danger' : 'secondary'}
      icon={recording ? Square : Mic}
      label={t(recording ? 'notes.dictateStop' : 'notes.dictate')}
      busy={phase === 'transcribing'}
      onPress={toggle}
    />
  );
}

const styles = StyleSheet.create({ text: { minHeight: 220 } });
