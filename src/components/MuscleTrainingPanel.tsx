import { useRouter } from 'expo-router';
import { ChevronRight, X } from 'lucide-react-native';
import { useMemo, type Ref } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { exercises, type MuscleTaxonomyItem } from '@/data';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { availableMuscleExercises, hasMuscleTrainingMaterial, rankAvailableMuscleExercises } from '@/services/muscle-training';
import { recommendationNotice } from '@/services/recommendation-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { equipmentLabel, goalLabels } from '@/utils/labels';

const { layout, radii, spacing, typography, touchTargets } = appearanceTokens;

interface MuscleTrainingPanelProps {
  muscle: MuscleTaxonomyItem;
  maxHeight: number;
  onClose: () => void;
  onBrowse: () => void;
  closeRef: Ref<View>;
}

export function MuscleTrainingPanel({ muscle, maxHeight, onClose, onBrowse, closeRef }: MuscleTrainingPanelProps) {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const { selectable } = useExerciseCatalog();
  const profile = useUserStore((state) => state.profile);
  const customCount = selectable.filter((exercise) => 'source' in exercise && exercise.muscleId === muscle.id).length;
  const ranked = useMemo(() => rankAvailableMuscleExercises(exercises, muscle, profile.goal, profile, 3), [muscle, profile]);
  const hasMaterial = useMemo(() => hasMuscleTrainingMaterial(exercises, muscle), [muscle]);
  const canBrowse = !!(ranked.length || customCount || availableMuscleExercises(exercises, muscle, profile.goal, profile).length);

  return (
    <View
      onAccessibilityEscape={onClose}
      style={[styles.panel, { maxHeight, backgroundColor: colors.surfaceRaised, borderColor: colors.divider }]}
    >
      <View style={styles.header}>
        <View style={styles.heading}>
          <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{muscle.zh}</Text>
          <Text style={[typography.label, { color: colors.textSecondary }]}>{muscle.location}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭肌群面板" ref={closeRef} onPress={onClose} style={styles.close}>
          <X color={colors.textPrimary} size={20} />
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={styles.content} style={styles.scroller} keyboardShouldPersistTaps="handled">
        <View style={styles.links}>
          {canBrowse ? (
            <Pressable accessibilityRole="button" onPress={onBrowse} style={[styles.primaryLink, { backgroundColor: colors.actionPrimary }]}>
              <Text style={[styles.linkText, { color: colors.onActionPrimary }]}>在动作库查看</Text>
            </Pressable>
          ) : hasMaterial && (
            <Pressable accessibilityRole="button" onPress={() => router.push('/personalization')} style={[styles.primaryLink, { backgroundColor: colors.actionPrimary }]}>
              <Text style={[styles.linkText, { color: colors.onActionPrimary }]}>调整训练偏好</Text>
            </Pressable>
          )}
          <Pressable accessibilityRole="button" onPress={() => router.push(`/muscle/${muscle.id}`)} style={styles.detailLink}>
            <Text style={[styles.linkText, { color: colors.actionPrimary }]}>肌群详情</Text>
            <ChevronRight color={colors.actionPrimary} size={16} />
          </Pressable>
        </View>
        <Text accessibilityRole="header" style={[styles.available, { color: colors.textPrimary }]}>可用动作 · {goalLabels[profile.goal]}</Text>
        {ranked.length ? ranked.map(({ exercise }) => (
          <Pressable
            accessibilityRole="button" key={exercise.id} onPress={() => router.push(`/exercise/${exercise.id}`)}
            style={[styles.exercise, { borderTopColor: colors.divider }]}
          >
            <View style={styles.exerciseCopy}>
              <Text style={[typography.body, { color: colors.textPrimary }]}>{exercise.chineseName}</Text>
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                {[equipmentLabel(exercise.equipment), recommendationNotice(exercise, profile)].filter(Boolean).join(' · ')}
              </Text>
            </View>
            <ChevronRight color={colors.actionPrimary} size={16} />
          </Pressable>
        )) : (
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>
            {hasMaterial ? '当前目标、器械和训练地点没有匹配的动作。' : '暂无该部位的专项动作资料。'}
          </Text>
        )}
        {customCount ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>另有 {customCount} 个自定义动作</Text> : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { width: '100%', maxWidth: layout.contentWidth, alignSelf: 'center', borderRadius: radii.panel, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  header: { minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, paddingLeft: spacing.lg, paddingRight: spacing.xs, paddingTop: spacing.xs },
  heading: { flex: 1, minWidth: 0 },
  close: { width: touchTargets.minimum, height: touchTargets.minimum, justifyContent: 'center', alignItems: 'center', borderRadius: radii.control },
  scroller: { flexGrow: 0, flexShrink: 1 },
  content: { gap: spacing.xs, paddingHorizontal: spacing.lg, paddingTop: spacing.xs, paddingBottom: spacing.md },
  links: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.xs, marginBottom: spacing.sm },
  primaryLink: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, alignItems: 'center', justifyContent: 'center', borderRadius: radii.control },
  detailLink: { minHeight: touchTargets.minimum, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  linkText: { ...typography.supporting, fontWeight: '600', flexShrink: 1 },
  available: { ...typography.supporting, fontWeight: '600' },
  exercise: { minHeight: touchTargets.minimum, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: spacing.xs },
  exerciseCopy: { flex: 1, minWidth: 0 },
});
