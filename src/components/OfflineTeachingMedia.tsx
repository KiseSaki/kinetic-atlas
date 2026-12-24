import { useEffect, useState, useSyncExternalStore } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { PlanAction, PlanFeedback, PlanPageHeading } from '@/components/plans/PlanPage';
import { Screen } from '@/components/Screen';
import { authorizedTeachingMedia, teachingMediaCache, type MediaCacheKind } from '@/services/media-resolver';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { radii, spacing, touchTargets, typography } = appearanceTokens;
const kinds = ['image', 'gif'] as const;
const kindNames = { image: '静态图', gif: 'GIF 演示' } as const;
const bytesNumber = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
type CacheTask = ReturnType<typeof teachingMediaCache.getSnapshot>['task'];

export function useTeachingMediaCache() {
  const snapshot = useSyncExternalStore(teachingMediaCache.subscribe, teachingMediaCache.getSnapshot, teachingMediaCache.getSnapshot);
  useEffect(() => { void teachingMediaCache.refresh(); }, []);
  return snapshot;
}

export function formatMediaBytes(bytes: number) {
  const units = ['B', 'KB', 'MB', 'GB'] as const;
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${bytesNumber.format(value)} ${units[index]}`;
}

export function OfflineMediaTask({ task }: { task: CacheTask }) {
  const { theme: { colors } } = useAppearance();
  const [error, setError] = useState<string>();
  if (task.status === 'idle') return null;
  const running = task.status === 'running';
  const progress = task.status === 'completed' ? 100 : Math.min(100, Math.floor(task.totalBytes > 0
    ? task.downloadedBytes / task.totalBytes * 100
    : task.resourceCount > 0 ? task.completedCount / task.resourceCount * 100 : 0));
  const text = task.status === 'completed' ? '保存完成' : task.status === 'canceled' ? '已取消'
    : task.status === 'failed' ? '保存中断' : '正在保存';
  return (
    <View style={[styles.panel, { backgroundColor: colors.surfaceInset }]}>
      <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={[typography.section, { color: colors.textPrimary }]}>{text}</Text>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>
        已保存 {task.completedCount} / {task.resourceCount} 项 · 已传输 {formatMediaBytes(task.downloadedBytes)} / {formatMediaBytes(task.totalBytes)}
      </Text>
      <View accessibilityRole="progressbar" accessibilityLabel="离线媒体保存进度" accessibilityValue={{ min: 0, max: 100, now: progress }}
        style={[styles.track, { backgroundColor: colors.divider }]}>
        <View style={[styles.fill, { backgroundColor: colors.progress, width: `${progress}%` }]} />
      </View>
      {task.message ? task.status === 'failed' ? <PlanFeedback error message={task.message} />
        : <Text style={[typography.supporting, { color: colors.textSecondary }]}>{task.message}</Text> : null}
      {error ? <PlanFeedback error message={error} /> : null}
      {running ? <PlanAction onPress={() => teachingMediaCache.cancel()}>取消本次保存</PlanAction> : null}
      {task.status === 'failed' || task.status === 'canceled' ? (
        <PlanAction onPress={() => {
          setError(undefined);
          void teachingMediaCache.retry().catch(() => setError('暂时无法重试，请稍后再试。'));
        }}>重试上次保存</PlanAction>
      ) : null}
    </View>
  );
}

export function OfflineMediaSaveDialog({ name, exerciseIds, onClose }: {
  name: string;
  exerciseIds: readonly string[];
  onClose: () => void;
}) {
  const { theme: { colors } } = useAppearance();
  const { supported, task } = useTeachingMediaCache();
  const [selected, setSelected] = useState<MediaCacheKind[]>([]);
  const [error, setError] = useState<string>();
  const eligible = kinds.filter((kind) => exerciseIds.some((id) => authorizedTeachingMedia(id, kind) !== undefined));
  const estimate = selected.length ? teachingMediaCache.estimate(exerciseIds, selected) : undefined;
  const required = estimate ? estimate.resourceCount - estimate.cachedCount : 0;
  const running = task.status === 'running';

  const start = () => {
    setError(undefined);
    void teachingMediaCache.start(exerciseIds, selected).catch(() => setError('暂时无法保存，请稍后重试。'));
  };

  return (
    <Modal visible animationType="fade" presentationStyle="pageSheet" onRequestClose={onClose}>
      <Screen modal scroll contentStyle={styles.content}>
        <PlanPageHeading title="保存离线媒体" description={name} onBack={onClose} />
        {supported === null ? (
          <Text accessibilityLiveRegion="polite" style={[typography.body, { color: colors.textSecondary }]}>正在检查本机存储能力。</Text>
        ) : !supported ? (
          <Text accessibilityLiveRegion="polite" style={[typography.body, { color: colors.textSecondary }]}>
            当前设备或浏览器无法持久保存离线媒体，动作说明仍可查看。
          </Text>
        ) : null}
        {!eligible.length ? (
          <Text style={[typography.body, { color: colors.textSecondary }]}>所选动作暂无获独立离线授权的媒体。Gym visual 素材暂未开放离线保存。</Text>
        ) : (
          <View style={styles.section}>
            <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>选择媒体类型</Text>
            <View style={styles.options}>
              {kinds.map((kind) => {
                const checked = selected.includes(kind);
                const disabled = running || !eligible.includes(kind);
                return (
                  <Pressable key={kind} accessibilityRole="checkbox" accessibilityState={{ checked, disabled }} disabled={disabled}
                    onPress={() => setSelected((previous) => checked ? previous.filter((value) => value !== kind) : [...previous, kind])}
                    style={[styles.option, { borderColor: checked ? colors.actionPrimary : colors.controlBorder,
                      backgroundColor: checked ? colors.actionPrimary : colors.surfaceRaised }]}>
                    <Text style={[styles.optionLabel, { color: checked ? colors.onActionPrimary : disabled ? colors.textDisabled : colors.textPrimary }]}>
                      {kindNames[kind]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {estimate ? (
              <View style={[styles.panel, { backgroundColor: colors.surfaceInset }]}>
                <Text style={[typography.body, { color: colors.textPrimary }]}>
                  {required ? `预计新增 ${required} 项 · ${formatMediaBytes(Math.max(0, estimate.bytes - estimate.cachedBytes))}`
                    : estimate.cachedCount ? '选中的授权媒体均已保存。' : '所选类型暂无可保存的媒体。'}
                </Text>
                {estimate.cachedCount ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                  已保存 {estimate.cachedCount} 项 · {formatMediaBytes(estimate.cachedBytes)}
                </Text> : null}
                {estimate.unavailableCount ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                  {estimate.unavailableCount} 项暂无可离线保存的授权资源。
                </Text> : null}
              </View>
            ) : null}
            <PlanAction tone="primary" disabled={supported !== true || !required || running} onPress={start}>确认保存到本机</PlanAction>
          </View>
        )}
        <OfflineMediaTask task={task} />
        {error ? <PlanFeedback error message={error} /> : null}
        <PlanAction onPress={onClose}>{running ? '关闭，继续保存' : '关闭'}</PlanAction>
      </Screen>
    </Modal>
  );
}

const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: spacing.page, paddingTop: spacing.sm, gap: spacing.lg },
  section: { gap: spacing.sm },
  panel: { gap: spacing.sm, padding: spacing.md, borderRadius: radii.panel },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  option: { minHeight: touchTargets.android, borderWidth: 1, borderRadius: radii.control, paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm, alignItems: 'center', justifyContent: 'center' },
  optionLabel: { ...typography.body, fontWeight: '600' },
  track: { width: '100%', height: 6, borderRadius: radii.pill, overflow: 'hidden' },
  fill: { height: '100%' },
});
