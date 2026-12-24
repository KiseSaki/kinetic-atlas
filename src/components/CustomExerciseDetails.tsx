import { useRouter } from 'expo-router';
import { Archive, History, Pencil, RotateCcw, ScanLine } from 'lucide-react-native';
import { useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { PlanFeedback } from '@/components/plans/PlanPage';
import { ActionButton } from '@/components/shared/ActionButton';
import { SimpleMenuRow } from '@/components/shared/SimpleMenuRow';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { confirmPlanAction } from '@/hooks/use-plan-editor-navigation';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { CustomExerciseCatalogItem } from '@/types/exercise';
import { equipmentLabel, exerciseTypeLabels, lateralityLabels } from '@/utils/labels';

const { spacing, typography } = appearanceTokens;

export function CustomExerciseDetails({ exercise, onOpenHistory, record }: {
  exercise: CustomExerciseCatalogItem;
  onOpenHistory: () => void;
  record: ReactNode;
}) {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const { customById } = useExerciseCatalog();
  const current = customById.get(exercise.id);
  const archived = Boolean(exercise.archivedAt);
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const changeArchive = async () => {
    if (!current || pending.current) return;
    pending.current = true;
    setSaving(true);
    setError('');
    try {
      const store = useUserStore.getState();
      const result = await (archived ? store.restoreCustomExercise(current) : store.archiveCustomExercise(current));
      if (result.status === 'blocked') setError(result.message);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  return (
    <View style={styles.content}>
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={[typography.title, { color: colors.textPrimary }]}>{exercise.chineseName}</Text>
        {exercise.name ? <Text style={[typography.body, { color: colors.textSecondary }]}>{exercise.name}</Text> : null}
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>
          {[archived ? '已归档' : '自定义', exerciseTypeLabels[exercise.exerciseType], equipmentLabel(exercise.equipment), lateralityLabels[exercise.laterality]].join(' · ')}
        </Text>
      </View>
      {record}
      <SurfaceGroup>
        <SimpleMenuRow icon={ScanLine} label="主练肌群" value={exercise.muscleName}
          onPress={() => router.push({ pathname: '/muscle/[id]', params: { id: exercise.muscleId } })}
        />
        <SimpleMenuRow icon={History} label="动作历史" onPress={onOpenHistory} last />
      </SurfaceGroup>
      {current?.note ? (
        <SurfaceGroup style={styles.note}>
          <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>私有备注</Text>
          <Text style={[typography.body, { color: colors.textPrimary }]}>{current.note}</Text>
        </SurfaceGroup>
      ) : null}
      <View style={styles.actions}>
        <ActionButton icon={Pencil} disabled={saving} onPress={() => router.push({ pathname: '/exercise/custom/edit', params: { id: exercise.id } })}>编辑动作</ActionButton>
        <ActionButton icon={archived ? RotateCcw : Archive} disabled={saving} onPress={() => {
          if (archived) void changeArchive();
          else confirmPlanAction('归档自定义动作？', '归档后将从新动作选择器中隐藏，已有计划、组合和训练记录会保留。', '归档动作', () => void changeArchive());
        }}>{saving ? '正在保存…' : archived ? '恢复动作' : '归档动作'}</ActionButton>
        {error ? <PlanFeedback error message={error} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  heading: { gap: spacing.xs },
  note: { gap: spacing.sm, padding: spacing.lg },
  actions: { gap: spacing.sm },
});
