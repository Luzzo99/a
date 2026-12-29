import { API, type Message } from '@jarvis/types';
import { useKeepAwake } from 'expo-keep-awake';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { marked } from 'marked';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import {
  Keyboard as Keys,
  ScrollView,
  StyleSheet,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AudioLines,
  Ear,
  Ellipsis,
  Hand,
  Keyboard,
  Mic,
  MicOff,
  Volume2,
  type LucideIcon,
} from '@/components/icons';
import { useShownHere } from '@/hooks/use-shown-here';
import { useTranslation } from '@/i18n';
import { useCapabilities } from '@/services/capabilities';
import { askCorrection } from '@/services/corrections';
import { useGreeting, useManners } from '@/services/manners';
import { usePages } from '@/services/query';
import { useSettings } from '@/services/settings';
import { expectAnswer, speakAnyway, useCanSpeak, useSpeech } from '@/services/speech';
import { captionAt } from '@/services/voice/caption';
import { deafnessKeys } from '@/services/voice/deafness';
import { useCanHear, type Deafness } from '@/services/voice/ears';
import {
  finishTalking,
  followTurns,
  mute,
  startListening,
  stopListening,
  useListening,
} from '@/services/voice/listening';
import { dropNotices } from '@/services/voice/notices';
import { hasMouse } from '@/services/voice/platform';
import {
  GREETING,
  interrupt,
  openTalk,
  say,
  setAloud,
  startOver,
  useTalk,
} from '@/services/voice/talk';
import { send, useChat, type LiveRun } from '@/stores/chat';
import { choose } from '@/stores/feedback';
import { MAX_WIDTH, PAGE_MARGIN, colors, space } from '@/theme';
import { AloudButton } from '../aloud';
import { Backdrop } from '../backdrop';
import { Button, IconButton } from '../button';
import { Failure } from '../failure';
import { StateLine } from '../instruments';
import { LockNotice } from '../lock';
import { Markdown } from '../markdown';
import { MessageItem } from '../message';
import type { NucleusMood } from '../nucleus';
import { Header } from '../screen';
import { Steps } from '../steps';
import { Text } from '../text';
import { Going, useUnderway } from '../underway';
import { TalkField, type TalkFieldHandle } from './field';
import { Stage } from './stage';

/**
 * The conversation with JARVIS where no service gives it a voice of its own: he reads his answers, and
 * hears with his own ears, with those of the browser or, without them, with the microphone of the keyboard.
 */
export function Talk() {
  const { t } = useTranslation();
  const manners = useManners();
  const greeting = useGreeting();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { conversationId: from = null } = useLocalSearchParams<{ conversationId?: string }>();
  const { conversationId: id, asked, busy, aloud: wantsVoice } = useTalk();
  const aloud = useCanSpeak() && wantsVoice;
  const live = useChat((state) => (id ? state.live[id] : undefined));
  const speaking = useSpeech(({ words }) => !!words);
  const greets = useSpeech(({ messageId }) => messageId === GREETING);
  const refused = useSpeech((state) => state.refused);
  const underway = useUnderway(id, live?.phase === 'awaiting_approval');
  const canHear = useCanHear();
  const { ears } = useCapabilities() ?? {};
  const { on: hears, open, speaking: talks, words: heard, finishing, problem } = useListening();
  const field = useRef<TalkFieldHandle>(null);
  const page = useRef<ScrollViewInstance>(null);
  const [text, setText] = useState('');
  const { asks } = underway;
  // It is answered with a touch, after having read it: the room of the keyboard is needed.
  const makeRoom = useEffectEvent(() => {
    if (!text) Keys.dismiss();
  });
  useEffect(() => {
    if (asks) makeRoom();
  }, [asks]);
  // Browsers may refuse, and then they complain that there is nothing to release.
  useKeepAwake(undefined, { suppressDeactivateWarnings: true });
  useFocusEffect(useCallback(() => openTalk(from), [from]));
  useFocusEffect(
    useCallback(() => {
      if (canHear) return followTurns((words) => field.current?.put(words));
    }, [canHear]),
  );
  useShownHere(({ data }) => data.conversationId === id && !data.goalId);

  const answering = busy || finishing || live?.phase === 'sending' || live?.phase === 'running';
  // Who touches him while he says hello wants to talk, not only silence.
  const running = answering || (speaking && !greets);
  const mood: NucleusMood = speaking
    ? 'speaking'
    : asks
      ? 'asking'
      : text || (heard && !finishing)
        ? 'listening'
        : answering
          ? 'thinking'
          : open
            ? 'listening'
            : 'idle';
  /** Nothing is going on yet, although he may be saying hello. */
  const quiet = mood === 'idle' || greets;
  const step = live?.activities.findLast(({ status }) => status === 'running');
  const state =
    mood === 'asking'
      ? t('chat.waiting', manners)
      : mood === 'thinking' && step
        ? step.summary || step.title
        : t(`talk.state.${quiet ? (canHear && !hears ? 'touch' : 'idle') : mood}`, manners);

  const silence = { label: t('voice.mute'), onPress: mute };
  const halt = {
    label: t('voice.interrupt'),
    onPress: () => {
      dropNotices();
      void interrupt();
    },
  };
  /** What a touch on the nucleus does. */
  const touch = finishing
    ? silence
    : heard || (talks && !speaking && !answering)
      ? { label: t('talk.finish'), onPress: finishTalking }
      : running
        ? halt
        : hears && !greets
          ? silence
          : {
              label: t('nucleus.talk'),
              onPress: canHear ? startListening : () => field.current?.focus(),
            };

  const more = async () => {
    const chosen = await choose({
      title: t('talk.title'),
      choices: [
        ...(id
          ? [
              { value: 'new' as const, label: t('talk.new') },
              { value: 'chat' as const, label: t('voice.openChat') },
            ]
          : []),
        { value: 'settings' as const, label: t('more.voice') },
      ],
    });
    if (chosen === 'settings') router.push('/settings/voice');
    if (chosen === 'chat' && id) router.replace({ pathname: '/chat/[id]', params: { id } });
    if (chosen === 'new') {
      startOver();
      router.setParams({ conversationId: undefined });
    }
  };
  const isDeaf = !canHear || problem !== null;
  // These need the microphone too.
  const wantsEars =
    isDeaf && ears === 'absent' && problem !== 'refused' && problem !== 'noMicrophone';
  const underField = Math.max(insets.bottom, space.md);
  return (
    <KeyboardAvoidingView
      behavior="padding"
      // Above the keyboard there is no edge of the screen to stay away from.
      keyboardVerticalOffset={space.md - underField}
      style={styles.page}
    >
      <Backdrop height={insets.top + 560} />
      <Header
        back="close"
        title={t('talk.title')}
        actions={
          <>
            <AloudButton aloud={aloud} onChange={setAloud} />
            <IconButton icon={Ellipsis} label={t('common.more')} onPress={() => void more()} />
          </>
        }
      />
      <Stage mood={mood} {...touch} />
      <View style={styles.state}>
        <StateLine mood={mood} text={state} />
      </View>
      <ScrollView
        ref={page}
        style={styles.words}
        contentContainerStyle={styles.wordsContent}
        keyboardShouldPersistTaps="handled"
        // What JARVIS asks comes last, and there may be no room for the rest.
        onContentSizeChange={() => asks && page.current?.scrollToEnd()}
      >
        <LockNotice />
        {problem && <Deaf why={problem} />}
        {heard ? (
          <Text variant="title" align="center">
            {heard}
          </Text>
        ) : id ? (
          <Exchange
            id={id}
            asked={asked}
            live={live}
            hidden={aloud && !refused && live?.phase === 'running'}
            onEdit={(words) => field.current?.put(words)}
          />
        ) : (
          !asked && (
            <>
              <Text variant="title" align="center">
                {greeting}
              </Text>
              <HowTo aloud={aloud} hears={hears} deaf={isDeaf} />
            </>
          )
        )}
        {wantsEars && (
          <Button
            icon={Ear}
            label={t('talk.ears')}
            onPress={() => router.push('/settings/voice')}
            style={styles.button}
          />
        )}
        {refused && (
          <Button
            kind="primary"
            icon={Volume2}
            label={t('talk.listen')}
            onPress={speakAnyway}
            style={styles.button}
          />
        )}
        {(underway.approvals.length > 0 || underway.busy) && <Going {...underway} said />}
      </ScrollView>
      <View style={[styles.field, { paddingBottom: underField }]}>
        <TalkField
          ref={field}
          autoFocus={hasMouse}
          stop={finishing ? silence : running ? halt : undefined}
          hears={hears}
          onHear={canHear ? (hears ? mute : startListening) : undefined}
          onSay={say}
          onChange={(words) => {
            // Who writes does not want to be heard as well.
            if (words) stopListening();
            setText(words);
          }}
        />
      </View>
    </KeyboardAvoidingView>
  );
}

/** What was asked, and what JARVIS answers: a line at a time while he says it, then in full. */
function Exchange({
  id,
  asked,
  live,
  hidden,
  onEdit,
}: {
  id: string;
  asked: string;
  live: LiveRun | undefined;
  /** What is being written is about to be heard. */
  hidden: boolean;
  onEdit: (words: string) => void;
}) {
  const messages = usePages(API.listMessages, { params: { id }, query: {} });
  const { memoryEnabled } = useSettings();
  const speaking = useSpeech(({ words }) => !!words);
  const [last] = messages.items;
  const answer = !live && last?.role === 'assistant' ? last : undefined;
  const question = asked || messages.items.find(({ role }) => role === 'user')?.content;
  const correct = async (message: Message) => {
    const correction = await askCorrection(message, { learns: memoryEnabled });
    if (!correction) return;
    expectAnswer();
    void send(id, correction);
  };
  return (
    <>
      {question ? (
        <Text variant="callout" tone="muted" align="center" numberOfLines={3}>
          {question}
        </Text>
      ) : null}
      {live && !speaking && live.activities.length > 0 && <Steps items={live.activities} live />}
      {live?.phase === 'failed' && (
        <Failure conversationId={id} live={live} onEdit={({ content }) => onEdit(content)} />
      )}
      {speaking ? (
        <>
          <Caption />
          <Drawn text={live?.text ?? answer?.content ?? ''} live={!!live} />
        </>
      ) : live?.text && !hidden ? (
        <Markdown text={live.text} live />
      ) : answer ? (
        <MessageItem message={answer} onCorrect={(message) => void correct(message)} />
      ) : null}
    </>
  );
}

/** What the voice is saying, lit up as it goes. The whole answer comes when it has finished. */
function Caption() {
  const { words, said } = useSpeech();
  const caption = captionAt(words, said);
  return (
    <Text style={styles.caption} align="center" aria-hidden>
      {caption.said}
      <Text style={styles.caption} tone="faint">
        {caption.next}
      </Text>
    </Text>
  );
}

/** The parts of an answer that are for the eyes: a voice leaves them out. */
function Drawn({ text, live }: { text: string; live: boolean }) {
  const parts = useMemo(
    () =>
      marked
        .lexer(text)
        .filter(({ type }) => type === 'code' || type === 'table')
        .map(({ raw }) => raw)
        .join('\n\n'),
    [text],
  );
  return parts ? <Markdown text={parts} live={live} /> : null;
}

/** Why JARVIS cannot hear, and what to do about it. */
function Deaf({ why }: { why: Deafness }) {
  const { t } = useTranslation();
  const manners = useManners();
  const server = useCapabilities();
  return (
    <View role="alert" style={styles.howStep}>
      <MicOff size={18} color={colors.warning} />
      <Text variant="callout" style={styles.howWords}>
        {deafnessKeys(why, server)
          .map((key) => t(key, manners))
          .join(' ')}
      </Text>
    </View>
  );
}

/** How to talk: with JARVIS who listens or, when he is deaf, with the microphone of the keyboard. */
function HowTo({ aloud, hears, deaf }: { aloud: boolean; hears: boolean; deaf: boolean }) {
  const { t } = useTranslation();
  const manners = useManners();
  const steps: [LucideIcon, string][] = [];
  if (deaf) {
    steps.push(
      hasMouse ? [Keyboard, t('talk.how.write', manners)] : [Mic, t('talk.how.speak', manners)],
      [AudioLines, t(hasMouse ? 'talk.how.writeEnd' : 'talk.how.speakEnd', manners)],
    );
    if (aloud) steps.push([Volume2, t(hasMouse ? 'talk.how.aloud' : 'talk.how.hear', manners)]);
  } else {
    steps.push(
      [Mic, t(hears ? 'talk.how.talk' : 'talk.how.touch', manners)],
      [AudioLines, t('talk.how.turns', manners)],
    );
    if (aloud) steps.push([Hand, t(`talk.how.${hasMouse ? 'talkOver' : 'interrupt'}`)]);
    if (aloud && !hasMouse) steps.push([Volume2, t('talk.how.volume', manners)]);
  }
  return (
    <View style={styles.how}>
      {steps.map(([Icon, words]) => (
        <View key={words} style={styles.howStep}>
          <Icon size={18} color={colors.cyan} />
          <Text variant="callout" tone="muted" style={styles.howWords}>
            {words}
          </Text>
        </View>
      ))}
      <Text variant="caption" tone="faint" align="center">
        {t('voice.notHuman')}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  state: { paddingHorizontal: PAGE_MARGIN, paddingVertical: space.sm },
  words: { flexGrow: 0, flexShrink: 1 },
  wordsContent: {
    width: '100%',
    maxWidth: MAX_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: PAGE_MARGIN,
    paddingVertical: space.sm,
    gap: space.md,
  },
  caption: { fontSize: 20, lineHeight: 29, fontWeight: '500', minHeight: 87 },
  button: { alignSelf: 'center' },
  how: { gap: space.md, alignSelf: 'center', maxWidth: 440 },
  howStep: { flexDirection: 'row', gap: space.md },
  howWords: { flex: 1 },
  field: {
    width: '100%',
    maxWidth: MAX_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: space.md,
    paddingTop: space.sm,
  },
});
