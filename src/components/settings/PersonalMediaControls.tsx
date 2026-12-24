import { useState } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';
import { formatMediaBytes } from '@/components/OfflineTeachingMedia';
import { PageHeader } from '@/components/PageHeader';
import { PlanFeedback } from '@/components/plans/PlanPage';
import { Screen } from '@/components/Screen';
import { SectionHeader } from '@/components/SectionHeader';
import { ActionButton } from '@/components/shared/ActionButton';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { usePersonalMediaSnapshot } from '@/hooks/use-personal-media';
import { personalMedia } from '@/services/personal-media';
import { useScreenTheme } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { radii, spacing, typography } = appearanceTokens;
type MediaTask = ReturnType<typeof personalMedia.getSnapshot>['task'];
const taskLabels = {
  idle: '',
  running: '正在检查媒体',
  completed: '检查完成',
  canceled: '检查已取消',
  failed: '检查未完成',
};

export function PersonalMediaTask({ task }: { task: MediaTask }) {
  const { colors } = useScreenTheme();
  const [retryError, setRetryError] = useState(false);
  if (task.status === 'idle') return null;
  const progress = task.resourceCount > 0 ? Math.min(100, Math.floor(task.completedCount / task.resourceCount * 100)) : 0;
  const canRetry = task.status === 'canceled' || task.status === 'failed';

  return (
    <SurfaceGroup style={styles.group}>
      <View accessibilityLiveRegion="polite">
        <SectionHeader title={taskLabels[task.status]} />
      </View>
      {task.resourceCount > 0 ? (
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>
          已检查 {task.completedCount} / {task.resourceCount} 项
        </Text>
      ) : null}
      {task.status === 'running' ? (
        <View accessibilityRole="progressbar" accessibilityLabel="媒体检查进度" accessibilityValue={{ min: 0, max: 100, now: progress }}
          style={[styles.track, { backgroundColor: colors.divider }]}>
          <View style={[styles.fill, { backgroundColor: colors.progress, width: `${progress}%` }]} />
        </View>
      ) : null}
      {task.resourceCount > 0 ? (
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>
          已更新 {task.updatedCount} 项 · 无更新 {task.unchangedCount} 项 · 失败 {task.failedCount} 项
          {task.downloadedBytes > 0 ? ` · 已下载 ${formatMediaBytes(task.downloadedBytes)}` : ''}
        </Text>
      ) : null}
      {task.message ? <PlanFeedback message={task.message} error={task.status === 'failed'} /> : null}
      {retryError ? <PlanFeedback message="暂时无法重试，请稍后再试。" error /> : null}
      {task.status === 'running' ? <ActionButton onPress={() => personalMedia.cancel()}>取消本次检查</ActionButton> : null}
      {canRetry && task.requestedIds ? (
        <ActionButton onPress={() => {
          setRetryError(false);
          const previous = personalMedia.getSnapshot().task;
          void personalMedia.retry().then((ok) => {
            if (!ok && personalMedia.getSnapshot().task === previous) setRetryError(true);
          });
        }}>重试上次检查</ActionButton>
      ) : null}
    </SurfaceGroup>
  );
}

export function PersonalMediaCheckDialog({ exerciseId, name, onClose }: { exerciseId: string; name: string; onClose: () => void }) {
  const { colors } = useScreenTheme();
  const { ready, canUpdate, task } = usePersonalMediaSnapshot();
  const [error, setError] = useState(false);
  const ids = task.requestedIds;
  const ownTask = ids !== 'all' && ids?.length === 1 && ids[0] === exerciseId;
  const running = task.status === 'running';
  const start = () => {
    setError(false);
    const previous = personalMedia.getSnapshot().task;
    void personalMedia.start([exerciseId]).then((ok) => {
      if (!ok && personalMedia.getSnapshot().task === previous) setError(true);
    });
  };

  return (
    <Modal visible animationType="fade" presentationStyle="pageSheet" onRequestClose={onClose}>
      <Screen modal scroll layout="standard" contentStyle={styles.dialog}>
        <PageHeader title="检查本动作更新" description={name} onBack={onClose} style={styles.heading} />
        <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>
          {!ready ? '正在读取动作媒体设置…'
            : !canUpdate ? '媒体更新暂不可用。内置媒体可离线查看。'
              : running && !ownTask ? '另一项媒体检查正在进行。请在设置中的「动作媒体」查看进度。'
                : '检查本动作的静态图和 GIF。有更新时会保存到本机。'}
        </Text>
        {ownTask ? <PersonalMediaTask task={task} /> : null}
        {error ? <PlanFeedback message="暂时无法检查媒体，请稍后再试。" error /> : null}
        {!running && canUpdate ? <ActionButton tone="primary" disabled={!ready} onPress={start}>开始检查</ActionButton> : null}
        <ActionButton onPress={onClose}>{running ? '关闭，继续检查' : '关闭'}</ActionButton>
      </Screen>
    </Modal>
  );
}

const styles = StyleSheet.create({
  dialog: { gap: spacing.lg },
  heading: { marginBottom: 0 },
  group: { gap: spacing.sm, padding: spacing.lg },
  track: { width: '100%', height: 6, borderRadius: radii.pill, overflow: 'hidden' },
  fill: { height: '100%' },
});
