import { plainText } from '@jarvis/shared';
import { API, type Message } from '@jarvis/types';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { useFocusEffect, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowDown, AudioLines, ChevronDown, Ellipsis, Volume2 } from '@/components/icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AgentIcon } from '@/components/agent-icon';
import { ReplyAloudButton } from '@/components/aloud';
import { Button, IconButton } from '@/components/button';
import { Composer } from '@/components/composer';
import { Failure } from '@/components/failure';
import { Loaded } from '@/components/feedback';
import { LockNotice } from '@/components/lock';
import { Markdown } from '@/components/markdown';
import { MessageItem, UserMessage } from '@/components/message';
import { Steps } from '@/components/steps';
import { Header, useBack } from '@/components/screen';
import { Sign } from '@/components/surface';
import { Text } from '@/components/text';
import { Going, useUnderway, type Underway } from '@/components/underway';
import { useDraft } from '@/hooks/use-draft';
import { useEnd } from '@/hooks/use-end';
import { useShownHere } from '@/hooks/use-shown-here';
import { useTranslation } from '@/i18n';
import { announce } from '@/services/announce';
import { useNeedsConsent } from '@/services/consent';
import { manageConversation } from '@/services/conversations';
import { askCorrection } from '@/services/corrections';
import { useManners } from '@/services/manners';
import { call, refresh, useApi, usePages } from '@/services/query';
import { useSettings } from '@/services/settings';
import { expectAnswer, speakAnyway, stopSpeaking, useCanSpeak, useSpeech } from '@/services/speech';
import { dropNotices } from '@/services/voice/notices';
import { openVoice } from '@/services/voice/open';
import { onAnswer, readAlong } from '@/services/voice/read-along';
import { explainVolume } from '@/services/voice/volume';
import { send, stop, useChat, watchConversation, type LiveRun, type Outgoing } from '@/stores/chat';
import { choose, showError, showToast } from '@/stores/feedback';
import { MAX_WIDTH, PAGE_MARGIN, colors, radius, space } from '@/theme';

/** A conversation. With `new` as identifier it exists only after the first message. */
export default function Chat() {
  const {
    id,
    agent = 'personal',
    projectId = null,
  } = useLocalSearchParams<{ id: string; agent?: string; projectId?: string }>();
  if (id !== 'new') return <Conversation key={id} id={id} />;
  return <NewChat agentId={agent} projectId={projectId} />;
}

function useAgents() {
  return useApi(API.listAgents).data?.items ?? [];
}

function NewChat({ agentId, projectId }: { agentId: string; projectId: string | null }) {
  const { t } = useTranslation();
  const manners = useManners();
  const router = useRouter();
  const agents = useAgents();
  const needsConsent = useNeedsConsent();
  const draft = useDraft(projectId);
  const [busy, setBusy] = useState(false);
  const agent = agents.find((item) => item.id === agentId);
  const start = async (message: Outgoing) => {
    if (needsConsent) {
      router.push('/consent');
      return;
    }
    expectAnswer();
    setBusy(true);
    try {
      const conversation = await call(API.createConversation, {
        body: { agentId, projectId },
      });
      refresh(API.listConversations);
      void send(conversation.id, message);
      router.setParams({ id: conversation.id, agent: undefined, projectId: undefined });
    } catch (error) {
      setBusy(false);
      showError(error);
    }
  };
  const chooseAgent = async () => {
    const chosen = await choose({
      title: t('chat.chooseAgent'),
      selected: agentId,
      choices: agents.map((item) => ({
        value: item.id,
        label: item.name,
        description: item.description,
      })),
    });
    if (chosen) router.setParams({ agent: chosen });
  };
  return (
    <Page
      header={<Header title={t('chat.new')} actions={<ReplyAloudButton />} />}
      composer={
        <Composer
          autoFocus
          draft={draft}
          placeholder={t('chat.placeholder')}
          running={busy}
          onSend={(message) => void start(message)}
        />
      }
    >
      <ScrollView contentContainerStyle={styles.welcome} keyboardShouldPersistTaps="handled">
        <Pressable
          accessibilityRole="button"
          onPress={() => void chooseAgent()}
          style={styles.agent}
        >
          <AgentIcon agentId={agentId} />
          <View style={{ flex: 1 }}>
            <Text variant="heading">{agent?.name ?? 'JARVIS'}</Text>
            <Text variant="caption" tone="muted">
              {agent?.description}
            </Text>
          </View>
          <Sign icon={ChevronDown} color={colors.faint} label={t('chat.chooseAgent')} />
        </Pressable>
        <Text variant="display" style={styles.hello}>
          {t('chat.hello', manners)}
        </Text>
        {agentId === 'personal' && (
          <View style={styles.suggestions}>
            {(['plan', 'remind', 'research', 'goal'] as const).map((key) => (
              <Pressable
                key={key}
                accessibilityRole="button"
                onPress={() =>
                  void start({ content: t(`chat.suggestions.${key}`), attachments: [] })
                }
                disabled={busy}
                style={({ pressed }) => [styles.suggestion, pressed && { opacity: 0.6 }]}
              >
                <Text variant="callout">{t(`chat.suggestions.${key}`)}</Text>
              </Pressable>
            ))}
          </View>
        )}
        <Text variant="caption" tone="faint">
          {t('chat.notHuman')}
        </Text>
      </ScrollView>
    </Page>
  );
}

/** What is still going on is part of the list: under the list it would not be kept in view. */
type Entry = Message | LiveRun | Underway;
const kindOf = (entry: Entry) =>
  'phase' in entry ? 'live' : 'approvals' in entry ? 'underway' : 'message';

function Conversation({ id }: { id: string }) {
  const { t } = useTranslation();
  const goBack = useBack();
  const agents = useAgents();
  const list = useRef<FlashListRef<Entry>>(null);
  const { away, toEnd, watch } = useEnd(list);
  const conversation = useApi(API.getConversation, { params: { id } });
  const draft = useDraft(conversation.data?.projectId);
  const messages = usePages(API.listMessages, { params: { id }, query: {} });
  const live = useChat((state) => state.live[id]);
  const underway = useUnderway(id, live?.phase === 'awaiting_approval');
  const { stopped, asks, busy } = underway;
  const { memoryEnabled } = useSettings();
  const speaking = useSpeech(({ messageId, refused }) => messageId !== null && !refused);
  const refused = useSpeech((state) => state.refused);

  // An answer may have started elsewhere, or while the app was closed.
  useFocusEffect(
    useCallback(() => {
      const leave = watchConversation(id);
      return () => {
        leave();
        stopSpeaking();
      };
    }, [id]),
  );
  useShownHere(({ data }) => data.conversationId === id);
  const waiting = t('chat.waiting', useManners());
  useReadAloud(id, asks ? waiting : null);

  // Writing something else is a way of answering a request too.
  const running = live != null && live.phase !== 'failed' && !stopped;
  const say = (message: Outgoing) => {
    expectAnswer();
    void send(id, message);
    requestAnimationFrame(toEnd);
  };
  const submit = (message: Outgoing) => {
    draft.clear();
    say(message);
  };
  const correct = async (message: Message) => {
    if (running) return showToast(t('correction.wait'));
    const correction = await askCorrection(message, { learns: memoryEnabled });
    if (correction) say(correction);
  };
  const writing = running && live.runId !== null;
  const interrupt = () => {
    dropNotices();
    stopSpeaking();
    if (writing) void stop(id).catch(showError);
  };
  const agent = agents.find((item) => item.id === conversation.data?.agentId);
  return (
    <Page
      header={
        <Header
          title={conversation.data?.title ?? t('chat.untitled')}
          subtitle={agent?.name}
          actions={
            <>
              <ReplyAloudButton />
              <IconButton
                icon={AudioLines}
                label={t('chat.voiceCall')}
                onPress={() => openVoice(id)}
              />
              <IconButton
                icon={Ellipsis}
                label={t('common.more')}
                onPress={() =>
                  conversation.data && void manageConversation(conversation.data, goBack)
                }
              />
            </>
          }
        />
      }
      composer={
        <>
          <LockNotice style={styles.lock} />
          <Composer
            draft={draft}
            placeholder={t('chat.placeholder')}
            running={running}
            onSend={submit}
            {...(writing || speaking ? { onStop: interrupt } : {})}
          />
        </>
      }
    >
      <Loaded query={{ ...messages, refetch: messages.refetch }}>
        {() => (
          <FlashList<Entry>
            ref={list}
            data={[
              ...messages.items.slice().reverse(),
              ...(live ? [live] : []),
              ...(asks || busy ? [underway] : []),
            ]}
            keyExtractor={(entry) => ('id' in entry ? entry.id : kindOf(entry))}
            getItemType={kindOf}
            renderItem={({ item }) => (
              <View style={styles.item}>
                {'phase' in item ? (
                  <Live id={id} live={item} onEdit={draft.restore} />
                ) : 'approvals' in item ? (
                  <Going {...item} />
                ) : (
                  <MessageItem message={item} onCorrect={(message) => void correct(message)} />
                )}
              </View>
            )}
            maintainVisibleContentPosition={{ startRenderingFromBottom: true }}
            // From the end of the last message, not from its beginning.
            initialScrollIndexParams={{ viewOffset: 1e6 }}
            {...watch}
            onStartReached={() => {
              if (messages.hasNextPage && !messages.isFetchingNextPage)
                void messages.fetchNextPage();
            }}
            ListHeaderComponent={
              messages.isFetchingNextPage ? <ActivityIndicator color={colors.cyan} /> : null
            }
            contentContainerStyle={styles.list}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
          />
        )}
      </Loaded>
      <View style={styles.floating}>
        {refused && (
          <Button
            small
            kind="primary"
            icon={Volume2}
            label={t('talk.listen')}
            onPress={speakAnyway}
          />
        )}
        {away && (
          <Button small icon={ArrowDown} label={asks ? waiting : t('chat.toEnd')} onPress={toEnd} />
        )}
      </View>
    </Page>
  );
}

/** Reads the new answers aloud, unless the user does not want it: then the screen reader does it. */
function useReadAloud(id: string, waiting: string | null) {
  const { speakReplies } = useSettings().voice;
  const aloud = useCanSpeak() && speakReplies;
  const focused = useIsFocused();
  const speaking = useSpeech(({ words }) => !!words);
  useEffect(() => {
    if (!focused) return;
    return aloud ? readAlong(id) : onAnswer(id, ({ content }) => announce(plainText(content)));
  }, [focused, id, aloud]);
  useEffect(() => {
    if (focused && aloud && speaking) void explainVolume();
  }, [focused, aloud, speaking]);
  useEffect(() => {
    if (focused && waiting) announce(waiting);
  }, [focused, waiting]);
}

/** The message being sent, the answer being written and what went wrong. */
function Live({
  id,
  live,
  onEdit,
}: {
  id: string;
  live: LiveRun;
  onEdit: (message: Outgoing) => void;
}) {
  const { t } = useTranslation();
  const failed = live.phase === 'failed';
  return (
    <View style={styles.live}>
      {live.pending && <UserMessage {...live.pending} faded={failed} />}
      <Steps items={live.activities} live />
      {live.text ? <Markdown text={live.text} live /> : null}
      {!live.text && live.phase !== 'awaiting_approval' && !failed && (
        <View style={styles.thinking} aria-live="polite">
          <ActivityIndicator size="small" color={colors.cyan} />
          <Text variant="callout" tone="muted">
            {t('chat.thinking')}
          </Text>
        </View>
      )}
      {failed && <Failure conversationId={id} live={live} onEdit={onEdit} />}
    </View>
  );
}

function Page({
  header,
  composer,
  children,
}: {
  header: React.ReactNode;
  composer: React.ReactNode;
  children: React.ReactNode;
}) {
  const underComposer = Math.max(useSafeAreaInsets().bottom, space.md);
  return (
    <KeyboardAvoidingView
      behavior="padding"
      // Above the keyboard there is no edge of the screen to stay away from.
      keyboardVerticalOffset={space.md - underComposer}
      style={styles.page}
    >
      {header}
      <View style={{ flex: 1 }}>{children}</View>
      <View style={[styles.composer, { paddingBottom: underComposer }]}>{composer}</View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  composer: {
    width: '100%',
    maxWidth: MAX_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: space.md,
    paddingTop: space.sm,
  },
  lock: { marginBottom: space.sm },
  list: { paddingVertical: space.md },
  floating: {
    position: 'absolute',
    bottom: space.sm,
    alignSelf: 'center',
    alignItems: 'center',
    gap: space.sm,
    pointerEvents: 'box-none',
  },
  item: {
    width: '100%',
    maxWidth: MAX_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: PAGE_MARGIN,
    paddingVertical: space.sm + 2,
  },
  live: { gap: space.md },
  thinking: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  welcome: {
    flexGrow: 1,
    width: '100%',
    maxWidth: MAX_WIDTH,
    alignSelf: 'center',
    justifyContent: 'flex-end',
    gap: space.lg,
    padding: space.lg + 2,
  },
  agent: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  hello: { marginTop: 'auto' },
  suggestions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  suggestion: {
    maxWidth: '100%',
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.lineStrong,
  },
});
