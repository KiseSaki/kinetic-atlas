import { useRouter } from 'expo-router';
import { ChevronRight, HardDrive, Trash2 } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { formatMediaBytes, OfflineMediaTask, useTeachingMediaCache } from '@/components/OfflineTeachingMedia';
import { PageHeader } from '@/components/PageHeader';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import { Screen } from '@/components/Screen';
import { PersonalMediaSettings } from '@/components/settings/PersonalMediaSettings';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { confirmPlanAction } from '@/hooks/use-plan-editor-navigation';
import { authorizedTeachingMedia, teachingMediaCache } from '@/services/media-resolver';
import { isPersonalMediaBuild } from '@/services/personal-media';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { spacing, touchTargets, typography } = appearanceTokens;

export default function OfflineMediaStorageScreen() {
  return isPersonalMediaBuild ? <PersonalMediaSettings /> : <AuthorizedMediaStorage />;
}

function AuthorizedMediaStorage() {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const { byId } = useExerciseCatalog();
  const { supported, entries, task } = useTeachingMediaCache();
  const [feedback, setFeedback] = useState<{ message: string; error: boolean } | null>(null);
  const [clearing, setClearing] = useState(false);
  const clearPending = useRef(false);
  const total = entries.reduce((bytes, entry) => bytes + entry.bytes, 0);

  const clear = async () => {
    if (clearPending.current) return;
    clearPending.current = true;
    setClearing(true);
    setFeedback(null);
    try {
      const cleared = await teachingMediaCache.clear();
      setFeedback(cleared ? { message: '已清除离线媒体。', error: false }
        : { message: '未能清除离线媒体，请稍后重试。', error: true });
    } catch {
      setFeedback({ message: '未能清除离线媒体，请稍后重试。', error: true });
    } finally {
      clearPending.current = false;
      setClearing(false);
    }
  };

  return (
    <Screen layout="standard">
      <FlatList
        contentContainerStyle={styles.content}
        data={entries}
        keyExtractor={({ key }) => key}
        ListHeaderComponent={(
          <View style={styles.section}>
            <PageHeader title="离线媒体存储" style={styles.heading} onBack={() => router.canGoBack() ? router.back() : router.replace('/(tabs)/profile')} />
            <SurfaceGroup style={styles.storage}>
              <View style={styles.summary}>
                <HardDrive size={21} color={colors.actionPrimary} accessible={false} />
                <Text style={[typography.section, { color: colors.textPrimary }]}>{entries.length} 项 · {formatMediaBytes(total)}</Text>
              </View>
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                在动作详情或计划的更多操作中，可保存获离线授权的静态图或 GIF。Gym visual 暂未开放离线保存。
              </Text>
            </SurfaceGroup>
            {supported === null ? (
              <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>正在检查本机存储能力。</Text>
            ) : !supported ? (
              <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>
                当前设备或浏览器无法持久保存离线媒体，仍可查看动作说明。
              </Text>
            ) : null}
            <OfflineMediaTask task={task} />
            {entries.length ? (
              <PlanAction icon={Trash2} tone="danger" disabled={clearing || task.status === 'running'} onPress={() => {
                confirmPlanAction('清除全部离线媒体？', '将移除力迹保存的教学图片和演示。训练记录、收藏与自定义动作会保留。', '清除媒体', () => void clear(), true);
              }}>{clearing ? '正在清除…' : '清除全部离线媒体'}</PlanAction>
            ) : null}
            {feedback ? <PlanFeedback error={feedback.error} message={feedback.message} /> : null}
          </View>
        )}
        ListEmptyComponent={supported ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>还没有已保存的离线媒体。</Text> : null}
        renderItem={({ item }) => {
          const exercise = byId.get(item.exerciseId);
          const currentSource = authorizedTeachingMedia(item.exerciseId, item.kind)?.key === item.key;
          const canOpen = Boolean(exercise && currentSource);
          return (
            <Pressable accessibilityRole={canOpen ? 'button' : undefined} disabled={!canOpen}
              onPress={() => router.push({ pathname: '/exercise/[id]', params: { id: item.exerciseId } })}
              style={[styles.entry, { borderColor: colors.divider }]}>
              <View style={styles.entryCopy}>
                <Text style={[typography.body, { color: colors.textPrimary }]}>{exercise?.chineseName ?? item.exerciseId}</Text>
                <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                  {item.kind === 'gif' ? 'GIF 演示' : '静态图'} · {formatMediaBytes(item.bytes)}
                </Text>
                {!currentSource ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>来源或授权已变化 · 仅可清理</Text> : null}
              </View>
              {canOpen ? <ChevronRight size={18} color={colors.actionPrimary} accessible={false} /> : null}
            </Pressable>
          );
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: spacing.lg },
  heading: { marginBottom: 0 },
  storage: { gap: spacing.sm, padding: spacing.lg },
  section: { gap: spacing.md, marginBottom: spacing.lg },
  summary: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  entry: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: spacing.sm },
  entryCopy: { flex: 1, minWidth: 0, gap: spacing.xs },
});
