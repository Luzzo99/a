import { plainText } from '@jarvis/shared';
import { API, type Approval, type Goal, type Message } from '@jarvis/types';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { useFocusEffect, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowDown, AudioLines, ChevronDown, CircleAlert, Ellipsis } from '@/components/icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AgentIcon } from '@/components/agent-icon';
import { ApprovalCard } from '@/components/approval-card';
import { Button, IconButton } from '@/components/button';
import { Composer } from '@/components/composer';
import { Loaded } from '@/components/feedback';
import { GoalCard } from '@/components/goal-card';
import { Markdown } from '@/components/markdown';
import { MessageItem, UserMessage } from '@/components/message';
import { Steps } from '@/components/steps';
import { Header, useBack } from '@/components/screen';
import { Sign } from '@/components/surface';
import { Text } from '@/components/text';
import { useDraft } from '@/hooks/use-draft';
import { useEnd } from '@/hooks/use-end';
import { useShownHere } from '@/hooks/use-shown-here';
import { useTranslation } from '@/i18n';
import { announce } from '@/services/announce';
import { useCapabilities } from '@/services/capabilities';
import { useNeedsConsent } from '@/services/consent';
import { manageConversation } from '@/services/conversations';
import { askCorrection } from '@/services/corrections';
import { call, refresh, useApi, usePages } from '@/services/query';
import { useSettings } from '@/services/settings';
import { speak, stopSpeaking } from '@/services/speech';
import {
  discard,
  retry,
  send,
  stop,
  useChat,
  watchConversation,
  type LiveRun,
  type Outgoing,
} from '@/stores/chat';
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
      header={<Header title={t('chat.new')} />}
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
          {t('chat.hello')}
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

/** What a conversation has started and is not over. */
interface Underway {
  goals: Goal[];
  approvals: Approval[];
  /** The answer being written has stopped for one of the approvals. */
  stopped: boolean;
}
/** What is still going on is part of the list: under the list it would not be kept in view. */
type Entry = Message | LiveRun | Underway;
const kindOf = (entry: Entry) =>
  'phase' in entry ? 'live' : 'approvals' in entry ? 'underway' : 'message';

function useUnderway(id: string, stopped: boolean): Underway {
  const pending = useApi(API.listApprovals, { query: { status: 'pending' } }).data?.items ?? [];
  const active = useApi(API.listGoals, { query: { active: true } }).data?.items ?? [];
  return {
    goals: active.filter((goal) => goal.conversationId === id),
    approvals: pending.filter((approval) => approval.conversationId === id),
    stopped,
  };
}

function Conversation({ id }: { id: string }) {
  const { t } = useTranslation();
  const router = useRouter();
  const goBack = useBack();
  const agents = useAgents();
  const list = useRef<FlashListRef<Entry>>(null);
  const { away, toEnd, watch } = useEnd(list);
  const conversation = useApi(API.getConversation, { params: { id } });
  const draft = useDraft(conversation.data?.projectId);
  const messages = usePages(API.listMessages, { params: { id }, query: {} });
  const live = useChat((state) => state.live[id]);
  const underway = useUnderway(id, live?.phase === 'awaiting_approval');
  const { goals, approvals, stopped } = underway;
  const asks =
    stopped ||
    approvals.length > 0 ||
    goals.some(({ status }) => status === 'awaiting_plan_approval');
  const voiceRealtime = useCapabilities()?.voiceRealtime ?? false;
  const { memoryEnabled } = useSettings();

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
  useReadAloud(id, asks);

  // Writing something else is a way of answering a request too.
  const running = live != null && live.phase !== 'failed' && !stopped;
  const say = (message: Outgoing) => {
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
  const agent = agents.find((item) => item.id === conversation.data?.agentId);
  return (
    <Page
      header={
        <Header
          title={conversation.data?.title ?? t('chat.untitled')}
          subtitle={agent?.name}
          actions={
            <>
              {voiceRealtime && (
                <IconButton
                  icon={AudioLines}
                  label={t('chat.voiceCall')}
                  onPress={() =>
                    router.push({ pathname: '/voice', params: { conversationId: id } })
                  }
                />
              )}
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
        <Composer
          draft={draft}
          placeholder={t('chat.placeholder')}
          running={running}
          onSend={submit}
          {...(live?.runId ? { onStop: () => void stop(id).catch(showError) } : {})}
        />
      }
    >
      <Loaded query={{ ...messages, refetch: messages.refetch }}>
        {() => (
          <FlashList<Entry>
            ref={list}
            data={[
              ...messages.items.slice().reverse(),
              ...(live ? [live] : []),
              ...(asks || goals.length > 0 ? [underway] : []),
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
      {away && (
        <Button
          small
          icon={ArrowDown}
          label={t(asks ? 'chat.waiting' : 'chat.toEnd')}
          onPress={toEnd}
          style={styles.toEnd}
        />
      )}
    </Page>
  );
}

/** After this long an answer that nobody was looking at is not news any more. */
const NEWS_MS = 5_000;

/** Reads the new answers aloud, if the user has asked for it, or leaves it to the screen reader. */
function useReadAloud(id: string, asks: boolean) {
  const { t } = useTranslation();
  const { voice } = useSettings();
  const serverVoice = useCapabilities()?.speech ?? false;
  const focused = useIsFocused();
  const answered = useChat((state) => state.answered);
  useEffect(() => {
    if (!focused || answered?.message.conversationId !== id) return;
    useChat.setState({ answered: null });
    if (Date.now() - answered.at > NEWS_MS) return;
    const { message } = answered;
    if (voice.speakReplies) {
      void speak(message.id, message.content, { serverVoice, speed: voice.speed });
    } else {
      announce(plainText(message.content));
    }
  }, [answered, focused, id, voice, serverVoice]);
  useEffect(() => {
    if (focused && asks) announce(t('chat.waiting'));
  }, [focused, asks, t]);
}

/** The goals that go on by themselves, and what waits for the user. */
function Going({ goals, approvals, stopped }: Underway) {
  const { t } = useTranslation();
  return (
    <View style={styles.live}>
      {goals.map((goal) => (
        <GoalCard key={goal.id} goal={goal} />
      ))}
      {(stopped || approvals.length > 0) && (
        <Text variant="caption" tone="warning">
          {t('chat.waiting')}
        </Text>
      )}
      {approvals.map((approval) => (
        <ApprovalCard key={approval.id} approval={approval} />
      ))}
    </View>
  );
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
      {failed && (
        <View style={styles.failure} role="alert">
          <CircleAlert size={20} color={colors.danger} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="label">{t(live.pending ? 'chat.notSent' : 'chat.failed')}</Text>
            <Text variant="caption" tone="muted">
              {live.error?.message}
            </Text>
            <View style={styles.failureActions}>
              <Button small label={t('common.retry')} onPress={() => void retry(id)} />
              {live.pending && (
                <Button
                  small
                  kind="ghost"
                  // The words of a correction say little without the answer they are about.
                  label={t(live.pending.correction ? 'common.cancel' : 'common.edit')}
                  onPress={() => {
                    const message = discard(id);
                    if (!live.pending?.correction) onEdit(message);
                  }}
                />
              )}
            </View>
          </View>
        </View>
      )}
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
  list: { paddingVertical: space.md },
  toEnd: { position: 'absolute', bottom: space.sm, alignSelf: 'center' },
  item: {
    width: '100%',
    maxWidth: MAX_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: PAGE_MARGIN,
    paddingVertical: space.sm + 2,
  },
  live: { gap: space.md },
  thinking: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  failure: {
    flexDirection: 'row',
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  failureActions: { flexDirection: 'row', gap: space.sm, marginTop: space.sm },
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
