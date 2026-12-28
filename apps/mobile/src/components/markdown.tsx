import { addressKey } from '@jarvis/shared';
import { NO_CITATIONS, parseChart, parseOffers, type Citations } from '@jarvis/types';
import * as Clipboard from 'expo-clipboard';
import { Copy } from '@/components/icons';
import { marked, type Token, type Tokens } from 'marked';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text as NativeText,
  View,
  type TextProps,
} from 'react-native';
import { useTranslation } from '@/i18n';
import { openLink } from '@/services/links';
import { showToast } from '@/stores/feedback';
import { colors, radius, space, titleLine, typography } from '@/theme';
import { IconButton } from './button';
import { ChartView } from './chart';
import { DataTable } from './data-table';
import { OffersView } from './offers';
import { MAX_SCALE } from './text';

const Text = (props: TextProps) => <NativeText maxFontSizeMultiplier={MAX_SCALE} {...props} />;

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
};
const decode = (text: string) =>
  text.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (e) => ENTITIES[e]!);

interface Origin {
  citations: Citations;
  /** When it was written. */
  at: string | null;
}
const OriginContext = createContext<Origin>({ citations: NO_CITATIONS, at: null });

/**
 * The answers of JARVIS. HTML is shown as text and pictures as links: loading a picture chosen by
 * the model could carry data out of the conversation.
 */
export function Markdown({
  text,
  live = false,
  citations = NO_CITATIONS,
  at = null,
}: { text: string; live?: boolean } & Partial<Origin>) {
  const tokens = useMemo(() => marked.lexer(text), [text]);
  const origin = useMemo(() => ({ citations, at }), [citations, at]);
  // While an answer is being written its last block may be only a beginning.
  const last = live ? tokens.at(-1) : undefined;
  return (
    <OriginContext.Provider value={origin}>
      <View style={styles.blocks}>
        {tokens.map((token, index) => (
          <Block key={index} token={token} partial={token === last} />
        ))}
      </View>
    </OriginContext.Provider>
  );
}

const blocks = (tokens: Token[]): ReactNode[] =>
  tokens.map((token, index) => <Block key={index} token={token} />);

function Block({ token, partial = false }: { token: Token; partial?: boolean }): ReactNode {
  switch (token.type) {
    case 'space':
    case 'def':
      return null;
    case 'heading':
      return (
        <Text role="heading" selectable style={token.depth <= 2 ? styles.title : styles.heading}>
          {inline(token.tokens)}
        </Text>
      );
    case 'paragraph':
      return (
        <Text selectable style={styles.text}>
          {inline(token.tokens)}
        </Text>
      );
    case 'text':
      return (
        <Text selectable style={styles.text}>
          {token.tokens ? inline(token.tokens) : decode(token.text)}
        </Text>
      );
    case 'list':
      return <List token={token as Tokens.List} />;
    case 'code':
      if (token.lang === 'chart') return <ChartOf text={token.text} partial={partial} />;
      if (token.lang === 'offers') return <OffersOf text={token.text} partial={partial} />;
      return <Code text={token.text} />;
    case 'blockquote':
      return <View style={styles.quote}>{blocks(token.tokens ?? [])}</View>;
    case 'table':
      return <Table token={token as Tokens.Table} />;
    case 'hr':
      return <View style={styles.rule} />;
    default:
      return (
        <Text selectable style={styles.text}>
          {token.raw}
        </Text>
      );
  }
}

function List({ token }: { token: Tokens.List }) {
  const first = token.ordered ? Number(token.start) || 1 : 0;
  return (
    <View style={styles.list}>
      {token.items.map((item, index) => {
        const mark = item.task
          ? item.checked
            ? '☑'
            : '☐'
          : token.ordered
            ? `${first + index}.`
            : '•';
        return (
          <View key={index} style={styles.item}>
            <Text style={[styles.text, styles.mark, token.ordered && styles.number]}>{mark}</Text>
            <View style={styles.itemBody}>{blocks(item.tokens)}</View>
          </View>
        );
      })}
    </View>
  );
}

function ChartOf({ text, partial }: { text: string; partial: boolean }) {
  const { t } = useTranslation();
  const chart = useMemo(() => parseChart(text), [text]);
  if (chart) return <ChartView chart={chart} />;
  return <Undrawn text={text} coming={partial ? t('chart.coming') : null} />;
}

function OffersOf({ text, partial }: { text: string; partial: boolean }) {
  const { t } = useTranslation();
  const origin = useContext(OriginContext);
  const compared = useMemo(() => parseOffers(text), [text]);
  if (compared) return <OffersView compared={compared} {...origin} />;
  return <Undrawn text={text} coming={partial ? t('offers.coming') : null} />;
}

/** What cannot be drawn is shown as it was written, so that nothing is lost. */
function Undrawn({ text, coming }: { text: string; coming: string | null }) {
  return coming ? <Text style={[styles.text, styles.coming]}>{coming}</Text> : <Code text={text} />;
}

function Code({ text }: { text: string }) {
  const { t } = useTranslation();
  return (
    <View style={styles.codeBlock}>
      <ScrollView horizontal contentContainerStyle={styles.codeContent}>
        <Text selectable style={styles.code}>
          {text}
        </Text>
      </ScrollView>
      <IconButton
        icon={Copy}
        size={16}
        color={colors.muted}
        label={t('common.copy')}
        style={styles.copy}
        onPress={() => {
          void Clipboard.setStringAsync(text);
          showToast(t('common.copied'));
        }}
      />
    </View>
  );
}

function Table({ token }: { token: Tokens.Table }) {
  return (
    <DataTable
      rows={[token.header, ...token.rows].map((cells) =>
        cells.map(({ text, tokens }) => ({ text, content: inline(tokens) })),
      )}
      align={token.header.map(({ align }) => align)}
    />
  );
}

function Link({ href, children }: { href: string; children: ReactNode }) {
  const { unverifiedLinks } = useContext(OriginContext).citations;
  const key = addressKey(href);
  const doubtful = key !== null && unverifiedLinks.some((url) => addressKey(url) === key);
  return (
    <Text
      role="link"
      style={[styles.link, doubtful && styles.doubtful]}
      onPress={() => void openLink(href, { doubtful })}
    >
      {children}
      {doubtful && ' ⚠\uFE0E'}
    </Text>
  );
}

function inline(tokens: Token[] | undefined): ReactNode[] {
  return (tokens ?? []).map((token, index): ReactNode => {
    switch (token.type) {
      case 'strong':
        return (
          <Text key={index} style={styles.strong}>
            {inline(token.tokens)}
          </Text>
        );
      case 'em':
        return (
          <Text key={index} style={styles.emphasis}>
            {inline(token.tokens)}
          </Text>
        );
      case 'del':
        return (
          <Text key={index} style={styles.deleted}>
            {inline(token.tokens)}
          </Text>
        );
      case 'codespan':
        return (
          <Text key={index} style={styles.codeInline}>
            {decode(token.text)}
          </Text>
        );
      case 'br':
        return '\n';
      case 'link':
      case 'image':
        return (
          <Link key={index} href={token.href}>
            {token.type === 'link' ? inline(token.tokens) : token.text || token.href}
          </Link>
        );
      default:
        return 'tokens' in token && token.tokens
          ? inline(token.tokens)
          : decode('text' in token ? String(token.text) : token.raw);
    }
  });
}

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });
const styles = StyleSheet.create({
  blocks: { gap: space.md },
  text: { ...typography.body, color: colors.text },
  title: { ...typography.title, ...titleLine(19), color: colors.text, marginTop: space.xs },
  heading: { ...typography.heading, color: colors.text, marginTop: space.xs },
  strong: { fontWeight: '700' },
  emphasis: { fontStyle: 'italic' },
  deleted: { textDecorationLine: 'line-through', color: colors.muted },
  link: { color: colors.cyan, textDecorationLine: 'underline' },
  doubtful: { color: colors.warning },
  list: { gap: 6 },
  item: { flexDirection: 'row' },
  itemBody: { flex: 1, minWidth: 0, gap: 6 },
  mark: { minWidth: 20, color: colors.cyan },
  number: { minWidth: 28, paddingRight: 6, fontVariant: ['tabular-nums'] },
  quote: { borderLeftWidth: 2, borderLeftColor: colors.lineStrong, paddingLeft: space.md, gap: 6 },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: colors.lineStrong },
  codeBlock: {
    borderRadius: radius.sm,
    backgroundColor: '#080E1B',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  codeContent: { padding: space.md, paddingRight: 48 },
  code: { fontFamily: mono, fontSize: 13.5, lineHeight: 20, color: '#CFE3FF' },
  codeInline: { fontFamily: mono, fontSize: 14.5, color: '#A9E9FB' },
  copy: { position: 'absolute', top: 0, right: 0 },
  coming: { color: colors.muted },
});
