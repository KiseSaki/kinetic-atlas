import { useIsFocused } from 'expo-router';
import { Play, RotateCcw, Square } from 'lucide-react-native';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { usePersonalMediaSource } from '@/hooks/use-personal-media';
import { authorizedTeachingMedia, resolveGifUrl, resolveImageUrl, teachingMediaCache, type MediaCacheKind } from '@/services/media-resolver';
import { isPersonalMediaBuild } from '@/services/personal-media';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { NormalizedExercise } from '@/types/exercise';
import { ExerciseImage } from './ExerciseImage';

const { radii, spacing, typography, touchTargets } = appearanceTokens;
type MediaStatus = 'loading' | 'ready' | 'error';

export function ExerciseTeachingMedia({ exercise, height }: { exercise: NormalizedExercise; height: number }) {
  const { theme: { colors } } = useAppearance();
  const focused = useIsFocused();
  const [media, setMedia] = useState<{ kind: MediaCacheKind; request: number; reload: boolean }>({
    kind: 'image', request: 0, reload: false,
  });
  const [result, setResult] = useState<{ sourceKey: string; status: MediaStatus }>();
  const [local, setLocal] = useState<{ key: string; uri: string | null } | null>(null);
  const [failedLocal, setFailedLocal] = useState<string>();
  const authorizedKey = authorizedTeachingMedia(exercise.id, media.kind)?.key;
  const personal = usePersonalMediaSource(focused ? exercise.id : undefined, media.kind);
  const supported = useSyncExternalStore(teachingMediaCache.subscribe, () => teachingMediaCache.getSnapshot().supported, () => null);
  const cachedKey = useSyncExternalStore(teachingMediaCache.subscribe, () => authorizedKey !== undefined
    ? teachingMediaCache.getSnapshot().entries.find(({ key }) => key === authorizedKey)?.key
    : undefined, () => undefined);

  // 仅在教学详情查看获授权的当前媒体时读取离线索引和文件。
  useEffect(() => {
    if (focused && authorizedKey !== undefined && supported === null) void teachingMediaCache.refresh();
  }, [authorizedKey, focused, supported]);

  useEffect(() => {
    if (!focused || cachedKey === undefined) return;
    let active = true;
    let release: (() => void) | undefined;
    void teachingMediaCache.open(exercise.id, media.kind).then((asset) => {
      if (!active) {
        asset?.release?.();
        return;
      }
      release = asset?.release;
      if (asset) setFailedLocal(undefined);
      setLocal({ key: cachedKey, uri: asset?.uri ?? null });
    }, () => {
      if (active) setLocal({ key: cachedKey, uri: null });
    });
    return () => {
      active = false;
      release?.();
      setLocal((previous) => previous?.key === cachedKey ? null : previous);
    };
  }, [cachedKey, exercise.id, focused, media.kind]);

  const gif = media.kind === 'gif';
  const imageSource = resolveImageUrl(exercise);
  const gifSource = resolveGifUrl(exercise);
  const baseSource = gif ? gifSource : imageSource;
  const authorizedUri = local?.key === cachedKey && local?.uri !== failedLocal ? local?.uri : undefined;
  const cachedUri = personal.uri ?? authorizedUri;
  const checkingLocal = focused && authorizedKey !== undefined && (supported === null || (cachedKey !== undefined && local?.key !== cachedKey));
  const remoteSource = baseSource && media.reload && !isPersonalMediaBuild
    ? `${baseSource}${baseSource.includes('?') ? '&' : '?'}replay=${media.request}` : baseSource;
  const source = cachedUri || remoteSource || undefined;
  const sourceKey = `${media.request}:${source}`;
  const status = result?.sourceKey === sourceKey ? result.status : 'loading';
  const failed = status === 'error';
  const frameHeight = isPersonalMediaBuild || status === 'ready' ? height : 56;
  const unavailableText = gif ? '演示暂不可用。' : '静态图暂不可用。';

  if (!imageSource && !gifSource) {
    return <Text style={[typography.supporting, { color: colors.textSecondary }]}>此版本未提供该动作的示范图片和动图。</Text>;
  }

  const show = (kind: MediaCacheKind, reload = false) => setMedia((previous) => ({
    kind, request: previous.request + 1, reload,
  }));

  return (
    <View style={styles.panel}>
      {baseSource && (!failed || isPersonalMediaBuild) && <View style={styles.frame}>
        {focused && !checkingLocal && !failed ? <ExerciseImage
          key={sourceKey}
          exercise={exercise}
          sourceOverride={source}
          animated={gif}
          contentFit="contain"
          containerStyle={[styles.image, { height: frameHeight }]}
          onLoad={() => setResult({ sourceKey, status: 'ready' })}
          onFailure={() => {
            if (personal.uri) {
              personal.reject();
            } else if (authorizedUri) {
              setFailedLocal(authorizedUri);
            } else {
              setResult({ sourceKey, status: 'error' });
            }
          }}
        /> : <View style={[styles.image, styles.unavailable, { height: frameHeight, backgroundColor: colors.surfaceInset }]}>
          {failed ? <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>{unavailableText}</Text> : null}
        </View>}
        {focused && (checkingLocal || status === 'loading') && (
          <View accessibilityLiveRegion="polite" pointerEvents="none" style={[styles.loading, { backgroundColor: colors.surfaceInset }]}>
            <ActivityIndicator color={colors.actionPrimary} size="small" accessible={false} />
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>
              {checkingLocal ? '正在读取本机媒体' : gif ? '正在加载演示' : '正在加载静态图'}
            </Text>
          </View>
        )}
      </View>}
      {(!baseSource || (failed && !isPersonalMediaBuild)) && <Text accessibilityLiveRegion="polite"
        style={[typography.supporting, { color: colors.textSecondary }]}>{unavailableText}</Text>}
      <View style={styles.actions}>
        {failed ? (
          <Pressable accessibilityRole="button" onPress={() => show(media.kind, true)} style={[styles.primary, { backgroundColor: colors.actionPrimary }]}>
            <RotateCcw color={colors.onActionPrimary} size={17} accessible={false} />
            <Text style={[styles.actionLabel, { color: colors.onActionPrimary }]}>{gif ? '重试 GIF' : '重试静态图'}</Text>
          </Pressable>
        ) : !gif && gifSource && (
          <Pressable accessibilityRole="button" onPress={() => show('gif')} style={[styles.primary, { backgroundColor: colors.actionPrimary }]}>
            <Play color={colors.onActionPrimary} size={17} accessible={false} />
            <Text style={[styles.actionLabel, { color: colors.onActionPrimary }]}>播放 GIF</Text>
          </Pressable>
        )}
        {gif ? (
          <>
            {status === 'ready' && (
              <Pressable accessibilityRole="button" onPress={() => show('gif', true)} style={styles.secondary}>
                <RotateCcw color={colors.actionPrimary} size={16} accessible={false} />
                <Text style={[typography.supporting, { color: colors.actionPrimary }]}>重新播放</Text>
              </Pressable>
            )}
            <Pressable accessibilityRole="button" onPress={() => show('image')} style={styles.secondary}>
              <Square color={colors.actionPrimary} size={14} accessible={false} />
              <Text style={[typography.supporting, { color: colors.actionPrimary }]}>{failed && imageSource ? '查看静态图' : '停止演示'}</Text>
            </Pressable>
          </>
        ) : failed && gifSource && (
          <Pressable accessibilityRole="button" onPress={() => show('gif')} style={styles.secondary}>
            <Play color={colors.actionPrimary} size={17} accessible={false} />
            <Text style={[typography.supporting, { color: colors.actionPrimary }]}>播放 GIF</Text>
          </Pressable>
        )}
      </View>
      {isPersonalMediaBuild || cachedUri ? (
        <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>
          {personal.uri ? '本机更新' : cachedUri ? '本机离线媒体' : '内置媒体'}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: spacing.sm },
  frame: { position: 'relative', borderRadius: radii.panel, overflow: 'hidden' },
  image: { width: '100%' },
  unavailable: { alignItems: 'center', justifyContent: 'center', padding: spacing.md },
  loading: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.md },
  primary: {
    minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    borderRadius: radii.control, paddingHorizontal: spacing.md, paddingVertical: spacing.xs,
  },
  secondary: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  actionLabel: { ...typography.supporting, fontWeight: '600', flexShrink: 1 },
});
