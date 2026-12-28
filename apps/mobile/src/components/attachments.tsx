import type { Attachment, ImageAttachment } from '@jarvis/types';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { FileText, ImageOff, RotateCw, X } from '@/components/icons';
import type { Draft, DraftFile } from '@/hooks/use-draft';
import { useTranslation } from '@/i18n';
import { usePhoto } from '@/services/attachments';
import { colors, radius, space } from '@/theme';
import { tap } from './button';
import { PhotoViewer } from './photo-viewer';
import { Text } from './text';

/** A photo by itself, and one among others. */
const LARGE = 220;
const SMALL = 104;
/** A panorama, or the picture of a long page, must not fill the conversation. */
const NARROWEST = 0.62;
const WIDEST = 1.9;

/** The photos and the files of a message. */
export function Attachments({ items }: { items: Attachment[] }) {
  const router = useRouter();
  const { t } = useTranslation();
  const [open, setOpen] = useState<ImageAttachment | null>(null);
  const photos = items.filter((item) => item.kind === 'image');
  if (items.length === 0) return null;
  return (
    <>
      {photos.length > 0 && (
        <View style={styles.photos}>
          {photos.map((photo) => (
            <Pressable
              key={photo.id}
              accessibilityRole="button"
              accessibilityLabel={t('attachments.open', { name: photo.name })}
              onPress={() => setOpen(photo)}
              style={({ pressed }) => [
                styles.photo,
                photos.length === 1 ? shapeOf(photo) : styles.small,
                pressed && styles.pressed,
              ]}
            >
              <Photo id={photo.id} />
            </Pressable>
          ))}
        </View>
      )}
      {items.map(
        (item) =>
          item.kind === 'document' && (
            <Pressable
              key={item.id}
              accessibilityRole="link"
              accessibilityLabel={t('attachments.open', { name: item.name })}
              onPress={() => router.push({ pathname: '/documents/[id]', params: { id: item.id } })}
              style={({ pressed }) => [styles.document, pressed && styles.pressed]}
            >
              <FileText size={20} color={colors.cyan} />
              <Text variant="callout" numberOfLines={2} style={styles.name}>
                {item.name}
              </Text>
            </Pressable>
          ),
      )}
      {open && <PhotoViewer photo={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function shapeOf({ width, height }: ImageAttachment) {
  const ratio = Math.min(WIDEST, Math.max(NARROWEST, width / height));
  return ratio > 1
    ? { width: LARGE, height: LARGE / ratio }
    : { width: LARGE * ratio, height: LARGE };
}

function Photo({ id }: { id: string }) {
  const { data, isError } = usePhoto(id);
  if (data) return <Image source={{ uri: data }} resizeMode="cover" style={styles.fill} />;
  return isError ? (
    <ImageOff size={22} color={colors.faint} />
  ) : (
    <ActivityIndicator color={colors.cyan} />
  );
}

/** What will leave with the words that are being written. */
export function DraftFiles({ draft: { files, remove, retry } }: { draft: Draft }) {
  const row = useRef<ScrollViewInstance>(null);
  if (files.length === 0) return null;
  return (
    <ScrollView
      ref={row}
      horizontal
      // The last ones are those that the user has just chosen.
      onContentSizeChange={() => row.current?.scrollToEnd()}
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.draft}
    >
      {files.map((file) => (
        <DraftTile
          key={file.key}
          file={file}
          onRemove={() => remove(file)}
          onRetry={() => retry(file)}
        />
      ))}
    </ScrollView>
  );
}

function DraftTile({
  file: { kind, name, state, picked, attachment },
  onRemove,
  onRetry,
}: {
  file: DraftFile;
  onRemove: () => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const failed = state === 'failed';
  return (
    <View>
      <Pressable
        disabled={!failed}
        onPress={onRetry}
        accessibilityRole={failed ? 'button' : 'image'}
        accessibilityLabel={state === 'ready' ? name : t(`attachments.${state}`, { name })}
        aria-busy={state === 'sending'}
        style={[styles.tile, kind === 'document' && styles.wide, failed && styles.failed]}
      >
        {kind === 'image' ? (
          attachment ? (
            <Photo id={attachment.id} />
          ) : (
            picked && <Image source={{ uri: picked.uri }} style={[styles.fill, styles.waiting]} />
          )
        ) : (
          <>
            {state === 'ready' && <FileText size={20} color={colors.cyan} />}
            <Text variant="caption" numberOfLines={2} style={styles.name}>
              {name}
            </Text>
          </>
        )}
        {state === 'sending' && (
          <ActivityIndicator color={colors.cyan} style={kind === 'image' && styles.over} />
        )}
        {failed && (
          <View style={kind === 'image' && styles.over}>
            <RotateCw size={20} color={colors.danger} />
          </View>
        )}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('attachments.remove', { name })}
        hitSlop={4}
        onPress={() => {
          tap();
          onRemove();
        }}
        style={styles.remove}
      >
        <View style={styles.cross}>
          <X size={14} color={colors.text} />
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  photos: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.xs },
  photo: {
    maxWidth: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: colors.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.lineStrong,
  },
  small: { width: SMALL, height: SMALL },
  fill: { ...StyleSheet.absoluteFill, width: '100%', height: '100%' },
  pressed: { opacity: 0.7 },
  document: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    maxWidth: '100%',
    minHeight: 44,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  name: { flexShrink: 1 },
  draft: { gap: space.md, paddingTop: space.md, paddingHorizontal: space.md },
  tile: {
    width: 60,
    height: 60,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.raised,
    borderWidth: 1,
    borderColor: colors.line,
  },
  wide: { width: 172, paddingLeft: space.md, paddingRight: space.lg },
  waiting: { opacity: 0.45 },
  over: { position: 'absolute' },
  failed: { borderColor: colors.danger },
  // As large as a finger, around a small sign.
  remove: {
    position: 'absolute',
    top: -space.md,
    right: -space.md,
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cross: {
    width: 26,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 13,
    backgroundColor: colors.pressed,
    borderWidth: 1,
    borderColor: colors.lineStrong,
  },
});
