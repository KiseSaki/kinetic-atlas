import { ChevronDown, ChevronUp } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import { WorkoutTargetReferencePanel } from '@/components/training/WorkoutTargetReference';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { recommendationNotice } from '@/services/recommendation-service';
import { trainingAdjustmentTargetBasis, type TrainingAdjustmentPreview, type TrainingAdjustmentRow } from '@/services/training-adjustment-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { ExercisePrescription } from '@/types/training';
import { equipmentLabel } from '@/utils/labels';

const { radii, spacing, typography, touchTargets } = appearanceTokens;

/** 仅在这份方案里有同名的不同公开动作时显示编号，不改动作对象或请求内容。 */
export function useAdjustmentNames(preview: TrainingAdjustmentPreview) {
  const { byId } = useExerciseCatalog();
  return useMemo(() => {
    const first = new Map<string, string>();
    const repeated = new Set<string>();
    const include = (id: string | undefined) => {
      const exercise = id ? byId.get(id) : undefined;
      if (!exercise || 'source' in exercise) return;
      const previous = first.get(exercise.chineseName);
      if (previous && previous !== exercise.id) repeated.add(exercise.chineseName);
      else first.set(exercise.chineseName, exercise.id);
    };
    for (const { rows, omittedRows } of preview.sessions) {
      for (const row of rows) {
        include(row.originalExerciseId);
        include(row.exerciseId);
        for (const option of row.alternatives) include(option.id);
      }
      for (const row of omittedRows) include(row.originalExerciseId);
    }
    return (id: string, withEquipment = false) => {
      const exercise = byId.get(id);
      if (!exercise) return '动作资料缺失';
      const numbered = !('source' in exercise) && repeated.has(exercise.chineseName);
      return [exercise.chineseName, withEquipment && equipmentLabel(exercise.equipment), numbered && `动作编号 ${id}`].filter(Boolean).join(' · ');
    };
  }, [byId, preview]);
}

export function adjustmentPrescription({ sets, repMin, repMax, durationSeconds, restSeconds }: ExercisePrescription, roundRest?: number) {
  const target = durationSeconds !== undefined ? `${durationSeconds} 秒` : repMin === undefined ? ''
    : repMax !== undefined && repMax !== repMin ? `${repMin}–${repMax} 次` : `${repMin} 次`;
  const rest = roundRest !== undefined ? `超级组轮休 ${roundRest} 秒` : restSeconds === undefined ? '' : `组间 ${restSeconds} 秒`;
  return [`${sets} 组`, target, rest].filter(Boolean).join(' · ');
}

function exactDuration(seconds: number) {
  return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}

export function AdjustmentEvidence({ row: { notice } }: { row: TrainingAdjustmentRow }) {
  const { theme: { colors } } = useAppearance();
  return notice ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>{notice}</Text> : null;
}

export function TrainingAdjustmentReview({ preview, disabled, onChoose, now }: {
  preview: TrainingAdjustmentPreview;
  now: string | undefined;
  disabled: boolean;
  onChoose: (slotId: string, exerciseId: string) => string | undefined;
}) {
  const { theme: { colors } } = useAppearance();
  const nameOf = useAdjustmentNames(preview);
  const [expandedSlotId, setExpandedSlotId] = useState<string | null>(null);
  const [choiceError, setChoiceError] = useState<string | null>(null);
  const [showAssumptions, setShowAssumptions] = useState(false);
  const profile = { ...preview.baseProfile, location: preview.location, goal: preview.goal, availableEquipment: [...preview.equipment] };
  const plan = preview.basePlan;
  const supersets = plan?.sessions[plan.currentSessionIndex]?.supersets;
  return (
    <View style={styles.section}>
      <View style={styles.intro}>
        <Text style={[typography.body, styles.exercise, { color: colors.textPrimary }]}>
          {preview.name} · {preview.kind === 'session' ? '本次' : '每练'} {preview.minutes} 分钟
        </Text>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>
          {preview.kind === 'session' ? '只改本次，打卡后推进下一练。' : '另存为新计划，当前计划和草稿不变。'}
        </Text>
        {preview.warnings.map((warning, index) => (
          <Text key={index} accessibilityLiveRegion="polite" style={[typography.supporting, { color: preview.canApply ? colors.textSecondary : colors.danger }]}>
            {warning}
          </Text>
        ))}
      </View>
      {preview.sessions.map((session, index) => {
        const count = session.rows.reduce((sets, row) => sets + row.prescription.sets, 0);
        const difference = session.originalSets - count;
        return (
          <View key={index} style={[styles.card, { backgroundColor: colors.surfaceRaised }]}>
            <View accessibilityLiveRegion="polite" style={styles.intro}>
              <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>
                {preview.kind === 'template' ? `第 ${index + 1} 练 · ` : ''}{session.name}{session.isDeload ? ' · 减量' : ''}
              </Text>
              <Text style={[styles.estimate, { color: session.estimatedSeconds > preview.minutes * 60 ? colors.danger : colors.actionPrimary }]}>
                {count ? `预估 ${exactDuration(session.estimatedSeconds)} · ${session.rows.length} 项 · ${preview.kind === 'session' ? '本次 ' : ''}${count} 组` : '暂无可安排的动作'}
              </Text>
              <Text style={[styles.before, { color: colors.textSecondary }]}>
                原安排 {exactDuration(session.originalSeconds)} · 原定 {session.originalSets} 组{difference > 0 ? ` · 少 ${difference} 组` : ''}
              </Text>
            </View>
            {session.rows.map((row) => {
              const basis = now && preview.kind === 'session' ? trainingAdjustmentTargetBasis(preview, row) : undefined;
              const roundRest = supersets?.find((group) => row.sourceRowId && group.exerciseIds.includes(row.sourceRowId))?.restSeconds;
              const after = adjustmentPrescription(row.prescription, roundRest);
              const setsChanged = row.originalSets !== row.prescription.sets;
              const expanded = row.slotId === expandedSlotId;
              const Chevron = expanded ? ChevronUp : ChevronDown;
              const canChoose = preview.canApply && !row.locked && row.alternatives.some((exercise) => exercise.id !== row.exerciseId);
              return (
                <View key={row.slotId} style={[styles.row, { borderTopColor: colors.divider }]}>
                  <View style={styles.identity}>
                    <Text style={[typography.body, styles.exercise, { color: colors.textPrimary }]}>{nameOf(row.exerciseId)}</Text>
                    {row.locked ? <Text style={[typography.supporting, { color: colors.actionPrimary }]}>已锁定</Text> : null}
                  </View>
                  {row.originalExerciseId && row.originalExerciseId !== row.exerciseId ? (
                    <Text style={[typography.supporting, { color: colors.textSecondary }]}>替换了{nameOf(row.originalExerciseId)}{row.replacementReason ? ` · ${row.replacementReason}` : ''}</Text>
                  ) : null}
                  <Text style={[styles.before, { color: colors.textSecondary }]}>
                    {setsChanged ? <Text style={[styles.change, { color: colors.actionPrimary }]}>原定 {row.originalSets} 组 → </Text> : null}{after}
                  </Text>
                  <AdjustmentEvidence row={row} />
                  {now && basis && <WorkoutTargetReferencePanel key={row.exerciseId} basis={basis} now={now} preview />}
                  {canChoose ? (
                    <Pressable accessibilityRole="button" accessibilityState={{ expanded, disabled }} disabled={disabled}
                      accessibilityLabel={`为${nameOf(row.exerciseId)}挑选替代动作`}
                      onPress={() => {
                        setExpandedSlotId(expanded ? null : row.slotId);
                        setChoiceError(null);
                      }} style={styles.choose}>
                      <Text style={[typography.supporting, { color: colors.actionPrimary }]}>挑选替代动作</Text>
                      <Chevron color={colors.actionPrimary} size={16} />
                    </Pressable>
                  ) : null}
                  {expanded && canChoose ? (
                    <View style={styles.options}>
                      {choiceError ? <PlanFeedback error message={choiceError} /> : null}
                      {row.alternatives.filter((exercise) => exercise.id !== row.exerciseId).map((exercise) => (
                        <PlanAction key={exercise.id} disabled={disabled} onPress={() => {
                          const message = onChoose(row.slotId, exercise.id);
                          setChoiceError(message ?? null);
                          if (!message) setExpandedSlotId(null);
                        }}>{[nameOf(exercise.id, true), recommendationNotice(exercise, profile, preview.facilities)].filter(Boolean).join(' · ')}</PlanAction>
                      ))}
                    </View>
                  ) : null}
                </View>
              );
            })}
            {session.omittedRows.length ? (
              <View style={[styles.row, { borderTopColor: colors.divider }]}>
                <Text style={[typography.body, styles.exercise, { color: colors.textPrimary }]}>
                  未安排的动作
                </Text>
                {session.omittedRows.map((row) => (
                  <Text key={row.slotId} style={[typography.supporting, { color: colors.textSecondary }]}>
                    {row.originalExerciseId ? nameOf(row.originalExerciseId) : row.label} · 原定 {row.originalSets} 组 · {row.reason}
                  </Text>
                ))}
              </View>
            ) : null}
          </View>
        );
      })}
      <View style={styles.notes}>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>
          可用器械 · {preview.equipment.map(equipmentLabel).join('、') || '未选器械'}
        </Text>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: showAssumptions }} onPress={() => setShowAssumptions(!showAssumptions)} style={styles.choose}>
          <Text style={[typography.supporting, { color: colors.actionPrimary }]}>用时如何估算</Text>
          {showAssumptions ? <ChevronUp size={16} color={colors.actionPrimary} accessible={false} />
            : <ChevronDown size={16} color={colors.actionPrimary} accessible={false} />}
        </Pressable>
        {showAssumptions && preview.assumptions.map((assumption, index) => (
          <Text key={index} style={[typography.supporting, { color: colors.textSecondary }]}>{assumption}</Text>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.md },
  intro: { gap: spacing.xs },
  identity: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  estimate: { ...typography.section, fontVariant: typography.metric.fontVariant },
  before: { ...typography.supporting, fontVariant: typography.metric.fontVariant },
  change: { fontWeight: '600' },
  card: { borderRadius: radii.panel, padding: spacing.md, gap: spacing.sm },
  row: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.sm, gap: spacing.xs },
  exercise: { fontWeight: '600', flexShrink: 1 },
  choose: { minHeight: touchTargets.minimum, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: spacing.xs },
  options: { gap: spacing.xs },
  notes: { gap: spacing.xs, paddingHorizontal: spacing.xs },
});
