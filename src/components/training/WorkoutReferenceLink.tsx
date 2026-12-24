import { useFocusEffect, useRouter } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { useCallback, useContext, useRef } from 'react';
import { AccessibilityInfo, Keyboard, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { FloatingTabBarContext } from '@/components/screen-layout';
import type { WorkoutExerciseReference, workoutSetReference, workoutSetSideReference } from '@/services/training-cycle-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutSetDraft } from '@/types/training';

const { spacing, touchTargets, typography } = appearanceTokens;
type SourceSet = NonNullable<ReturnType<typeof workoutSetReference> | ReturnType<typeof workoutSetSideReference>>;

export function workoutSourceLabel(source: SourceSet) {
  const row = `第 ${source.sourceIndex + 1} 组`;
  if (source.kind === 'reused-last') return `复用上次末组 · ${row}`;
  return `上次${row}${source.alignment === 'order' ? ' · 按实做顺序' : ''}`;
}

export function setValuesText({ type, durationSeconds, weightKg, reps }: Omit<WorkoutSetDraft, 'id'>) {
  if (type === 'timed') return durationSeconds === undefined ? '' : `${durationSeconds} 秒`;
  return [weightKg === undefined ? null : `${weightKg} kg`, reps === undefined ? null : `${reps} 次`].filter(Boolean).join(' × ');
}

export function workoutSummaryText({ summary }: WorkoutExerciseReference) {
  return [
    '上次仅有汇总',
    summary?.actualSets === undefined ? null : `${summary.actualSets} 组`,
    summary?.actualWeightKg === undefined ? null : `${summary.actualWeightKg} kg`,
    summary?.actualReps === undefined ? null : `${summary.actualReps} 次`,
  ].filter(Boolean).join(' · ');
}

/** 对照和目标依据提供的是原日志中的显示序号，路由定位从零开始。 */
export function WorkoutRecordLink({ title, logId, source }: {
  title: string;
  logId: string;
  source?: { exerciseNumber: number; setNumber?: number; setId?: string } | undefined;
}) {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const bar = useContext(FloatingTabBarContext);
  const link = useRef<View>(null);
  const returning = useRef<{ logId: string; overlay: number } | null>(null);
  useFocusEffect(useCallback(() => {
    const origin = returning.current;
    if (!origin) return;
    returning.current = null;
    if (origin.logId !== logId) return;
    // 只接回主动打开的原记录，普通聚焦、页面刷新和其他入口不改变滚动位置。
    const frame = requestAnimationFrame(() => {
      const node = link.current;
      if (!node) return;
      if (Platform.OS === 'web') {
        if (!(node instanceof HTMLElement)) return;
        node.focus({ preventScroll: true });
        const covered = origin.overlay && node.getBoundingClientRect().bottom > window.innerHeight - origin.overlay - spacing.sm;
        node.scrollIntoView({ block: covered ? 'center' : 'nearest', inline: 'nearest' });
      } else {
        node.focus();
        AccessibilityInfo.sendAccessibilityEvent(node, 'focus');
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [logId]));
  return (
    <Pressable ref={link} accessibilityRole="button" accessibilityLabel={title} accessibilityHint="查看训练原记录"
      style={({ pressed }) => [styles.link, pressed && styles.pressed]} onPress={() => {
        returning.current = { logId, overlay: bar?.overlayHeight ?? 0 };
        Keyboard.dismiss();
        router.push({ pathname: '/workout/log/[id]', params: {
          id: logId,
          ...(source ? { referenceExercise: String(source.exerciseNumber - 1) } : {}),
          ...(source?.setNumber !== undefined && source.setId ? { referenceRow: String(source.setNumber - 1), referenceSet: source.setId } : {}),
        } });
      }}>
      <Text style={[styles.label, { color: colors.actionPrimary }]}>{title}</Text>
      <ChevronRight size={16} color={colors.actionPrimary} accessible={false} />
    </Pressable>
  );
}

/** 路由只传定位信息，详情始终读取当前生效的成绩。 */
export function WorkoutReferenceLink({ reference, source, name, title, values, showDate = false }: {
  reference: WorkoutExerciseReference;
  source?: SourceSet | undefined;
  name: string;
  title?: string;
  values?: string;
  showDate?: boolean;
}) {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const label = title ?? (source ? workoutSourceLabel(source) : reference.summary ? workoutSummaryText(reference) : '查看上次记录');
  const open = () => {
    Keyboard.dismiss();
    router.push({
      pathname: '/workout/log/[id]',
      params: {
        id: reference.logId,
        ...(reference.exerciseIndex === undefined ? {} : { referenceExercise: String(reference.exerciseIndex) }),
        ...(source ? { referenceSet: source.sourceSetId, referenceRow: String(source.sourceIndex) } : {}),
      },
    });
  };
  return (
    <Pressable accessibilityRole="button" onPress={open} accessibilityLabel={[label, values, name, reference.localDate].filter(Boolean).join('，')}
      accessibilityHint="查看上次训练记录" style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
      <View style={styles.body}>
        <Text style={[styles.label, { color: colors.actionPrimary }]}>{label}</Text>
        {values ? <Text style={[styles.values, { color: colors.textPrimary }]}>{values}</Text> : null}
        {showDate && reference.localDate ? <Text style={[styles.label, { color: colors.textSecondary }]}>{reference.localDate}</Text> : null}
      </View>
      <ChevronRight size={16} color={colors.actionPrimary} accessible={false} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  link: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', maxWidth: '100%', gap: spacing.xs, minHeight: touchTargets.minimum },
  body: { flexShrink: 1, flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm, alignItems: 'baseline' },
  label: { ...typography.supporting, flexShrink: 1 },
  values: { ...typography.supporting, fontWeight: '600', fontVariant: typography.metric.fontVariant, flexShrink: 1 },
  pressed: { opacity: 0.76 },
});
