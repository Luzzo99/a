import { isQuietTime, wantsNotice } from '@jarvis/shared';
import { API, type Notification, type NotificationKind } from '@jarvis/types';
import { AppState } from 'react-native';
import { isShown } from '@/hooks/use-shown-here';
import { t } from '@/i18n';
import { capitalized } from '@/i18n/format';
import { showToast } from '@/stores/feedback';
import { announce } from '../announce';
import { currentCapabilities } from '../capabilities';
import { deviceTimezone } from '../device';
import { onUserEvent } from '../events';
import { currentManners } from '../manners';
import { call } from '../query';
import { onSessionEnd, useSession } from '../session';
import { currentSettings, knowsSettings } from '../settings';
import { canStartAlone } from '../sound';
import { canSpeak, speakUp, stopSpeaking, useSpeech } from '../speech';
import { isFloorFree, isFloorHeld } from './floor';
import { nextLine } from './script';
import { useTalk } from './talk';

/** What could not be said within this is not news any more: it stays written. */
const NEWS_MS = 3 * 60_000;
/** Between what somebody was saying and what JARVIS says without having been asked. */
const PAUSE_MS = 1_000;
const LOOK_MS = 500;
/** Who opens the app after a day finds them all together: so many are said, and the others are counted. */
const MOST_IN_A_ROW = 3;
/** A request longer than this, such as a command with its options, can only be read. */
const LONGEST_REQUEST = 160;

interface Waiting {
  notice: Notification;
  /** The day told in full, which its notice only announces. */
  day: string | undefined;
  since: number;
  /** The screen reader has left it to the voice. */
  isUnread: boolean;
  /** Shows it again, for as long as it is being said. */
  show: (until: Promise<void>) => void;
}
let waiting: Waiting[] = [];
let saying: Notification | null = null;
let inARow = 0;
let quietSince: number | null = null;
let timer: ReturnType<typeof setInterval> | undefined;

/** JARVIS can talk by himself, and would not talk over anybody. */
const isFree = (): boolean =>
  AppState.currentState !== 'background' &&
  knowsSettings() &&
  currentCapabilities() !== undefined &&
  canSpeak() &&
  canStartAlone() &&
  isFloorFree() &&
  !useSpeech.getState().messageId;

/** Whether the user wants to hear this kind of thing, at this hour. */
function isWelcome(kind: NotificationKind): boolean {
  // It is for the phone, which does it at once.
  if (kind === 'device_command') return false;
  const { voice, notifications } = currentSettings();
  const timezone = useSession.getState().user?.timezone ?? deviceTimezone();
  return (
    voice.speakReplies &&
    voice.speakNotices &&
    useTalk.getState().aloud &&
    wantsNotice(notifications, kind) &&
    !isQuietTime(notifications.quietHours, new Date(), timezone)
  );
}

const textOf = ({ title, body }: Notification): string => (body ? `${title}\n${body}` : title);

/** What was cut to fit in a notification is said up to its last whole sentence, if there is one. */
const whole = (text: string): string =>
  text.endsWith('…') ? (nextLine(text, 0, false)?.text ?? '') : text;

/** As it goes on after the name of the user, unless it begins with a name or an acronym. */
const inside = (title: string): string =>
  /^\p{Lu}\p{Lu}/u.test(title) ? title : title.charAt(0).toLowerCase() + title.slice(1);

type Form = 'reminder' | 'appointment' | 'approval' | 'security' | 'other';

/** What JARVIS says of a notice. */
function wordsOf({ notice: { kind, title, body, data }, day }: Waiting): string {
  if (day) return day;
  const say = (form: Form, what: string) =>
    capitalized(t(`spokenNotice.${form}`, { ...currentManners(), what }));
  if (data.appointmentId) return say('appointment', `${title}. ${body}`);
  if (kind === 'reminder') return say('reminder', body || title);
  if (data.approvalId) {
    const isShort = body.length <= LONGEST_REQUEST && !body.includes('\n');
    return isShort ? say('approval', body) : t('voice.confirm', currentManners());
  }
  // Where it comes from and what to do about it are to be read with care.
  if (kind === 'security') return say('security', inside(title));
  return say('other', `${inside(title)}. ${whole(body)}`.trimEnd());
}

/** Resolves when this is not being said any more. */
const whileSaid = (id: string) =>
  new Promise<void>((resolve) => {
    const leave = useSpeech.subscribe(({ messageId }) => {
      if (messageId === id) return;
      leave();
      resolve();
    });
  });

function look(): void {
  const now = Date.now();
  waiting = waiting.filter(({ notice, since, isUnread }) => {
    if (isShown(notice)) return false;
    if (now - since < NEWS_MS && isWelcome(notice.kind)) return true;
    if (isUnread) announce(textOf(notice));
    return false;
  });
  const [next] = waiting;
  if (!next) return rest();
  if (!isFree()) {
    quietSince = null;
    return;
  }
  quietSince ??= now;
  if (now - quietSince < PAUSE_MS) return;
  quietSince = null;
  const count = waiting.length;
  if (inARow >= MOST_IN_A_ROW && count > 1) {
    waiting = [];
    speakUp('notices', capitalized(t('spokenNotice.others', { ...currentManners(), count })));
    return;
  }
  waiting.shift();
  inARow += 1;
  saying = next.notice;
  const { id } = saying;
  speakUp(id, wordsOf(next));
  if (useSpeech.getState().messageId === id) next.show(whileSaid(id));
}

/** Nothing is left to say. */
function rest(): void {
  clearInterval(timer);
  timer = undefined;
  waiting = [];
  inARow = 0;
  quietSince = null;
}
onSessionEnd(rest);

/** For who has just silenced JARVIS: what he still had to say of his own accord stays written. */
export function dropNotices(): void {
  waiting = [];
}

/** Nobody needs to hear of these any more. */
function forget(isIt: (notice: Notification) => boolean): void {
  waiting = waiting.filter(({ notice }) => !isIt(notice));
  if (saying && isIt(saying) && useSpeech.getState().messageId === saying.id) stopSpeaking();
}
// It may have been decided on another device.
onUserEvent((event) => {
  if (event.type !== 'approval.resolved') return;
  forget(({ data }) => data.approvalId === event.approval.id);
});

/**
 * Tells the user what has just happened: in writing at once, unless it `isWritten` already, and aloud as
 * soon as nobody is talking. A touch leads where it says, and is enough to silence it.
 */
export async function tell(
  notice: Notification,
  { isWritten = false, open }: { isWritten?: boolean; open?: () => void } = {},
): Promise<void> {
  const { id, kind, data } = notice;
  let isRead = false;
  const onPress = () => {
    isRead = true;
    if (useSpeech.getState().messageId === id) dropNotices();
    forget((other) => other.id === id);
    open?.();
  };
  const willSay = isWelcome(kind) && canSpeak() && canStartAlone() && !isFloorHeld();
  const show = (until?: Promise<void>) =>
    showToast(textOf(notice), { onPress, isSaid: willSay || !!until, ...(until && { until }) });
  if (!isWritten) show();
  if (!isWelcome(kind)) return;
  const whose = () => useSession.getState().user?.id;
  const user = whose();
  const isDay = kind === 'reminder' && !!data.day && !data.appointmentId;
  const day = isDay ? (await call(API.getBriefing).catch(() => null))?.text : undefined;
  if (isRead || whose() !== user) return;
  waiting.push({ notice, day, since: Date.now(), isUnread: willSay && !isWritten, show });
  timer ??= setInterval(look, LOOK_MS);
}
