import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Plus } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { parsePlanEditorNumber } from '@/services/plan-editor-service';
import { DEFAULT_REST_TARGET_SECONDS } from '@/services/training-cycle-service';
import { isPlanSupersets } from '@/services/workout-superset-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { PlanSession, PlanSuperset } from '@/types/training';

const { radii, spacing, touchTargets, typography } = appearanceTokens;
const emptySupersets: readonly PlanSuperset[] = [];

export interface PlanSupersetDraft {
  base: PlanSuperset | null;
  exerciseIds: string[];
  restText: string;
}

export function PlanSupersetSummary({ index, names, restSeconds }: { index: number; names: readonly string[]; restSeconds: number }) {
  const { theme: { colors } } = useAppearance();
  return (
    <View style={styles.summary}>
      <Text style={[styles.label, { color: colors.textPrimary }]}>超级组 {index + 1}</Text>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>{names.join(' → ')}</Text>
      <Text style={[typography.supporting, { color: colors.textSecondary }]}>
        {restSeconds > 0 ? `轮间休息 ${restSeconds} 秒` : '轮间不休息'}
      </Text>
    </View>
  );
}

export function PlanSupersetEditor({ session, draft, editingElsewhere, onDraftChange, onChange }: {
  session: PlanSession;
  draft: PlanSupersetDraft | null;
  editingElsewhere: boolean;
  onDraftChange: (draft: PlanSupersetDraft | null) => void;
  onChange: (groups: PlanSuperset[]) => void;
}) {
  const { theme: { colors, scheme } } = useAppearance();
  const { byId } = useExerciseCatalog();
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState('');
  const groups = session.supersets ?? emptySupersets;
  const used = new Set(groups.flatMap((group) => group === draft?.base ? [] : group.exerciseIds));
  const available = session.exercises.filter(({ id }) => !used.has(id));
  const orderedChoices = draft ? [
    ...draft.exerciseIds.filter((id) => available.some((exercise) => exercise.id === id)),
    ...available.filter(({ id }) => !draft.exerciseIds.includes(id)).map(({ id }) => id),
  ] : [];
  const names = new Map(session.exercises.map(({ id, exerciseId }) => [id, byId.get(exerciseId)?.chineseName ?? exerciseId]));
  const open = expanded || draft !== null;

  const update = (next: PlanSupersetDraft | null) => {
    setError('');
    onDraftChange(next);
  };
  const begin = (base: PlanSuperset | null) => update({
    base, exerciseIds: base?.exerciseIds ?? [], restText: String(base?.restSeconds ?? DEFAULT_REST_TARGET_SECONDS),
  });
  const move = (index: number, by: -1 | 1) => {
    if (!draft) return;
    const exerciseIds = [...draft.exerciseIds];
    const other = index + by;
    const item = exerciseIds[index];
    const neighbor = exerciseIds[other];
    if (item === undefined || neighbor === undefined) return;
    exerciseIds[index] = neighbor;
    exerciseIds[other] = item;
    update({ ...draft, exerciseIds });
  };
  const apply = () => {
    if (!draft) return;
    if (draft.base && !groups.includes(draft.base)) {
      setError('这组编排已变化，请取消后重新打开。');
      return;
    }
    const parsed = parsePlanEditorNumber('restSeconds', draft.restText);
    if (parsed.kind !== 'value') {
      setError(parsed.kind === 'invalid' ? parsed.reason : '请填写轮间休息秒数，填 0 表示不休息。');
      return;
    }
    const exerciseIds = draft.exerciseIds.filter((id) => available.some((exercise) => exercise.id === id));
    if (exerciseIds.length < 2) {
      setError('请选择至少两个不同动作。');
      return;
    }
    const nextGroup = { exerciseIds, restSeconds: parsed.value };
    const next = draft.base ? groups.map((group) => group === draft.base ? nextGroup : group) : [...groups, nextGroup];
    if (!isPlanSupersets(next, session.exercises.map(({ id }) => id))) {
      setError('请检查动作顺序与归属，每个动作只能加入一个超级组。');
      return;
    }
    onChange(next);
    update(null);
  };

  return (
    <View style={[styles.editor, { borderColor: colors.divider }]}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open, disabled: draft !== null }} disabled={draft !== null}
        onPress={() => setExpanded(!expanded)} style={styles.toggle}>
        <Text style={[styles.label, styles.grow, { color: colors.actionPrimary }]}>
          {groups.length ? `超级组 · ${groups.length} 个` : '超级组（可选）'}
        </Text>
        {open ? <ChevronDown color={colors.actionPrimary} size={17} /> : <ChevronRight color={colors.actionPrimary} size={17} />}
      </Pressable>
      {open ? (
        <View style={styles.section}>
          {draft ? (
            <>
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>按要执行的顺序选至少两个动作，也可用箭头调整。</Text>
              {orderedChoices.map((id) => {
                const name = names.get(id) ?? id;
                const order = draft.exerciseIds.indexOf(id);
                const checked = order >= 0;
                return (
                  <View key={id} style={[styles.member, { borderColor: colors.divider }]}>
                    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked }} accessibilityLabel={checked ? `${name}，第 ${order + 1} 项` : name}
                      onPress={() => update({ ...draft, exerciseIds: checked ? draft.exerciseIds.filter((member) => member !== id) : [...draft.exerciseIds, id] })}
                      style={[styles.choice, styles.grow]}>
                      <Text style={[typography.body, { color: checked ? colors.actionPrimary : colors.textPrimary }]}>
                        {checked ? `${order + 1} · ${name}` : name}
                      </Text>
                    </Pressable>
                    {checked ? (
                      <>
                        <Pressable accessibilityRole="button" accessibilityLabel={`上移超级组动作 ${name}`} accessibilityState={{ disabled: order === 0 }}
                          disabled={order === 0} onPress={() => move(order, -1)} style={styles.icon}>
                          <ArrowUp color={order === 0 ? colors.textDisabled : colors.actionPrimary} size={17} />
                        </Pressable>
                        <Pressable accessibilityRole="button" accessibilityLabel={`下移超级组动作 ${name}`} accessibilityState={{ disabled: order === draft.exerciseIds.length - 1 }}
                          disabled={order === draft.exerciseIds.length - 1} onPress={() => move(order, 1)} style={styles.icon}>
                          <ArrowDown color={order === draft.exerciseIds.length - 1 ? colors.textDisabled : colors.actionPrimary} size={17} />
                        </Pressable>
                      </>
                    ) : null}
                  </View>
                );
              })}
              <View style={styles.summary}>
                <Text style={[typography.supporting, { color: colors.textSecondary }]}>轮间休息（秒），填 0 表示不休息</Text>
                <TextInput accessibilityLabel="超级组轮间休息（秒）" inputMode="numeric" keyboardAppearance={scheme} value={draft.restText}
                  onChangeText={(restText) => update({ ...draft, restText })}
                  style={[styles.input, { color: colors.textPrimary, borderColor: colors.controlBorder, backgroundColor: colors.surfaceRaised }]}
                />
              </View>
              {error ? <PlanFeedback message={error} error /> : null}
              <PlanAction tone="primary" onPress={apply}>应用超级组编排</PlanAction>
              <PlanAction onPress={() => update(null)}>取消编排</PlanAction>
            </>
          ) : (
            <>
              {groups.map((group, index) => (
                <View key={JSON.stringify(group.exerciseIds)} style={[styles.group, { backgroundColor: colors.surfaceInset }]}>
                  <PlanSupersetSummary index={index} restSeconds={group.restSeconds} names={group.exerciseIds.map((id) => names.get(id) ?? id)} />
                  <View style={styles.actions}>
                    <Pressable accessibilityRole="button" accessibilityLabel={`调整超级组 ${index + 1}`} disabled={editingElsewhere}
                      accessibilityState={{ disabled: editingElsewhere }} onPress={() => begin(group)} style={styles.choice}>
                      <Text style={[styles.label, { color: editingElsewhere ? colors.textDisabled : colors.actionPrimary }]}>调整超级组</Text>
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={`解组超级组 ${index + 1}`} disabled={editingElsewhere}
                      accessibilityState={{ disabled: editingElsewhere }} onPress={() => onChange(groups.filter((item) => item !== group))} style={styles.choice}>
                      <Text style={[styles.label, { color: editingElsewhere ? colors.textDisabled : colors.actionPrimary }]}>解组</Text>
                    </Pressable>
                  </View>
                </View>
              ))}
              {editingElsewhere ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>请先应用或取消另一训练单元的编排。</Text>
                : available.length >= 2 ? <PlanAction icon={Plus} onPress={() => begin(null)}>添加超级组</PlanAction>
                  : <Text style={[typography.supporting, { color: colors.textSecondary }]}>至少两个未编组的动作才能添加超级组。</Text>}
            </>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  editor: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.xs },
  toggle: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  summary: { gap: spacing.xs },
  grow: { flex: 1, minWidth: 0 },
  label: { ...typography.body, fontWeight: '600' },
  section: { gap: spacing.sm },
  member: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  choice: { minHeight: touchTargets.minimum, justifyContent: 'center', paddingVertical: spacing.xs },
  icon: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: 'center', justifyContent: 'center' },
  input: { ...typography.body, minHeight: touchTargets.android, borderWidth: 1, borderRadius: radii.control, paddingHorizontal: spacing.sm },
  group: { padding: spacing.sm, borderRadius: radii.control, gap: spacing.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
});
