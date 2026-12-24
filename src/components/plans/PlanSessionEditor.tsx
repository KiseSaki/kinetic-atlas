import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Dumbbell, Pencil, Plus, Trash2 } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ExerciseImage } from '@/components/ExerciseImage';
import { ExercisePickerModal } from '@/components/ExercisePickerModal';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { exerciseTargetLabel } from '@/components/exercise-catalog-labels';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { canPickPlanExercise } from '@/services/exercise-picker-service';
import { appendPlanEditorExercises, normalizePlanEditorSessions, parsePlanEditorNumber, type PlanEditorIssue } from '@/services/plan-editor-service';
import { DEFAULT_REST_TARGET_SECONDS } from '@/services/training-cycle-service';
import { prunePlanSupersets } from '@/services/workout-superset-service';
import { useUserStore } from '@/stores/user-store';
import { appearanceThemes } from '@/theme/appearance';
import { useScreenTheme } from '@/theme/appearance-context';
import { radii, spacing, typography } from '@/theme/tokens';
import type { ExercisePrescription, PlanExercise, PlanSession, PlanSuperset } from '@/types/training';
import { PlanSupersetEditor, type PlanSupersetDraft } from './PlanSupersetEditor';

const numberFields = [
  { field: 'sets', label: '组数', placeholder: '1–20' },
  { field: 'repMin', label: '最少次数', placeholder: '—' },
  { field: 'repMax', label: '最多次数', placeholder: '—' },
  { field: 'durationSeconds', label: '每组时长（秒）', placeholder: '—' },
  { field: 'restSeconds', label: '组间休息（秒）', placeholder: `默认 ${DEFAULT_REST_TARGET_SECONDS}` },
] as const;

type NumberField = typeof numberFields[number]['field'];
type InvalidNumber = { raw: string; message: string };
type ExerciseLocation = { sessionId: string; exerciseId: string };

interface PlanSessionEditorProps {
  sessions: PlanSession[];
  onChange: (sessions: PlanSession[]) => void;
  expandedSessionId: string | null;
  onExpandedSessionChange: (sessionId: string | null) => void;
  onInputErrorChange: (issue: PlanEditorIssue | null) => void;
  error?: PlanEditorIssue;
}

function inputKey(sessionId: string, exerciseId: string, field: NumberField) {
  return JSON.stringify([sessionId, exerciseId, field]);
}

function findFirstInvalidNumber(sessions: readonly PlanSession[], invalidNumbers: ReadonlyMap<string, InvalidNumber>): PlanEditorIssue | null {
  for (const [sessionIndex, session] of sessions.entries()) {
    for (const [exerciseIndex, exercise] of session.exercises.entries()) {
      for (const { field } of numberFields) {
        const invalid = invalidNumbers.get(inputKey(session.id, exercise.id, field));
        if (invalid) return { field, message: invalid.message, sessionId: session.id, exerciseId: exercise.id, sessionIndex, exerciseIndex };
      }
    }
  }
  return null;
}

function describePrescription({ sets, repMin, repMax, durationSeconds, restSeconds }: ExercisePrescription) {
  const targets = [`${sets} 组`];
  if (repMin !== undefined && repMax !== undefined) targets.push(repMin === repMax ? `${repMin} 次` : `${repMin}–${repMax} 次`);
  if (durationSeconds !== undefined) targets.push(`每组 ${durationSeconds} 秒`);
  const rest = restSeconds ?? DEFAULT_REST_TARGET_SECONDS;
  targets.push(rest === 0 ? '无组间休息' : `休息 ${rest} 秒`);
  return targets.join(' · ');
}

export function PlanSessionEditor({
  sessions, onChange, expandedSessionId, onExpandedSessionChange, onInputErrorChange, error,
}: PlanSessionEditorProps) {
  const catalog = useExerciseCatalog();
  const { byId: exerciseById } = catalog;
  const profile = useUserStore((state) => state.profile);
  const colors = useScreenTheme()?.colors ?? appearanceThemes.dark.colors;
  const [pickingSessionId, setPickingSessionId] = useState<string | null>(null);
  const [editing, setEditing] = useState<ExerciseLocation | null>(null);
  const [invalidNumbers, setInvalidNumbers] = useState(() => new Map<string, InvalidNumber>());
  const [supersetDraft, setSupersetDraft] = useState<{ sessionId: string; draft: PlanSupersetDraft } | null>(null);
  const pickingSession = sessions.find(({ id }) => id === pickingSessionId);
  const pickable = useMemo(() => pickingSessionId ? catalog.selectable.filter((item) => canPickPlanExercise(item, profile)) : [],
    [catalog, pickingSessionId, profile]);

  useEffect(() => {
    const pending = supersetDraft && sessions.find(({ id }) => id === supersetDraft.sessionId);
    onInputErrorChange(findFirstInvalidNumber(sessions, invalidNumbers) ?? (pending ? {
      field: 'supersets', sessionId: pending.id, message: '请先应用或取消该训练单元的超级组编排。',
    } : null));
  }, [sessions, invalidNumbers, supersetDraft, onInputErrorChange]);

  const updateSession = (session: PlanSession, patch: Partial<Pick<PlanSession, 'name' | 'exercises'>>) => {
    onChange(sessions.map((item) => item.id === session.id ? { ...item, ...patch } : item));
  };

  const updateExercises = (session: PlanSession, exercises: PlanExercise[], supersets: PlanSuperset[] | undefined = session.supersets) => {
    const updated = { ...session, exercises };
    if (supersets?.length) updated.supersets = supersets;
    else delete updated.supersets;
    onChange(normalizePlanEditorSessions(sessions.map((item) => item.id === session.id ? updated : item)));
  };

  const moveSession = (index: number, step: -1 | 1) => {
    const target = index + step;
    const session = sessions[index];
    const adjacent = sessions[target];
    if (!session || !adjacent) return;
    const ordered = sessions.slice();
    ordered[index] = adjacent;
    ordered[target] = session;
    onChange(normalizePlanEditorSessions(ordered));
  };

  const removeExercise = (session: PlanSession, exercise: PlanExercise) => {
    setInvalidNumbers((previous) => {
      const next = new Map(previous);
      for (const { field } of numberFields) next.delete(inputKey(session.id, exercise.id, field));
      return next.size !== previous.size ? next : previous;
    });
    if (editing?.sessionId === session.id && editing.exerciseId === exercise.id) setEditing(null);
    const remaining = session.exercises.filter(({ id }) => id !== exercise.id);
    updateExercises(session, remaining, prunePlanSupersets(session.supersets, remaining.map(({ id }) => id)));
  };

  const moveExercise = (session: PlanSession, index: number, step: -1 | 1) => {
    const target = index + step;
    const exercise = session.exercises[index];
    const adjacent = session.exercises[target];
    if (!exercise || !adjacent) return;
    const ordered = session.exercises.slice();
    ordered[index] = adjacent;
    ordered[target] = exercise;
    updateExercises(session, ordered);
  };

  const pickExercises = (ids: readonly string[]) => {
    if (!pickingSession) return '训练单元已变化，请重新选择。';
    const result = appendPlanEditorExercises(pickingSession, ids, catalog, profile);
    if (result.status === 'blocked') return result.message;
    if (result.session !== pickingSession) {
      onChange(normalizePlanEditorSessions(sessions.map((item) => item.id === pickingSession.id ? result.session : item)));
    }
    return undefined;
  };

  const updateNumber = (session: PlanSession, exercise: PlanExercise, field: NumberField, raw: string) => {
    const rangeResult = parsePlanEditorNumber(field, raw);
    const key = inputKey(session.id, exercise.id, field);
    setInvalidNumbers((previous) => {
      if (rangeResult.kind !== 'invalid' && !previous.has(key)) return previous;
      const next = new Map(previous);
      if (rangeResult.kind === 'invalid') next.set(key, { raw, message: rangeResult.reason });
      else next.delete(key);
      return next;
    });
    if (rangeResult.kind === 'invalid') return;
    const prescription = { ...exercise.prescription };
    if (rangeResult.kind === 'value') prescription[field] = rangeResult.value;
    else if (field !== 'sets') delete prescription[field];
    if (prescription[field] === exercise.prescription[field]) return;
    updateSession(session, { exercises: session.exercises.map((item) => item.id === exercise.id ? { ...item, prescription } : item) });
  };

  return (
    <SurfaceGroup>
      <ExercisePickerModal
        visible={Boolean(pickingSession)} title={`为「${pickingSession?.name.trim() || '训练单元'}」选择动作`}
        batch={{ existingIds: pickingSession?.exercises.map(({ exerciseId }) => exerciseId) ?? [], onConfirm: pickExercises }}
        exerciseOptions={pickable} onClose={() => setPickingSessionId(null)}
      />
      {sessions.map((session, sessionIndex) => {
        const expanded = session.id === expandedSessionId;
        const position = `第 ${sessionIndex + 1} 练`;
        const name = session.name.trim() || position;
        const issue = error?.sessionId === session.id ? error : undefined;
        return (
          <View key={session.id} style={sessionIndex > 0 && [styles.divided, { borderColor: colors.divider }]}>
            <Pressable
              accessibilityRole="button" accessibilityState={{ expanded }} aria-expanded={expanded}
              accessibilityLabel={`${position}${name === position ? '' : ` ${name}`}`} accessibilityHint={`${session.exercises.length} 个动作`}
              onPress={() => onExpandedSessionChange(expanded ? null : session.id)} style={styles.sessionHeader}
            >
              <View style={styles.grow}>
                <Text style={[styles.sessionTitle, { color: colors.textPrimary }]}>{name}</Text>
                <Text style={[styles.support, { color: colors.textSecondary }]}>
                  {name !== position ? `${position} · ` : ''}{session.exercises.length} 个动作
                </Text>
              </View>
              {expanded ? <ChevronDown color={colors.actionPrimary} size={20} /> : <ChevronRight color={colors.textSecondary} size={20} />}
            </Pressable>
            {expanded && (
              <View style={styles.sessionBody}>
                <View style={styles.nameRow}>
                  <View style={styles.nameField}>
                    <Text style={[styles.label, { color: colors.textSecondary }]}>单元名称</Text>
                    <TextInput
                      accessibilityLabel={`${position}单元名称`} placeholder={position} placeholderTextColor={colors.textTertiary}
                      onChangeText={(text) => updateSession(session, { name: text })} value={session.name}
                      style={[styles.input, { color: colors.textPrimary, backgroundColor: colors.surfaceInset, borderColor: colors.controlBorder }]}
                    />
                  </View>
                  <Pressable accessibilityRole="button" accessibilityLabel={`上移单元${name}`} disabled={sessionIndex === 0} accessibilityState={{ disabled: sessionIndex === 0 }} onPress={() => moveSession(sessionIndex, -1)} style={styles.iconButton}>
                    <ArrowUp size={20} color={sessionIndex === 0 ? colors.textDisabled : colors.actionPrimary} />
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={`下移单元${name}`} disabled={sessionIndex === sessions.length - 1} accessibilityState={{ disabled: sessionIndex === sessions.length - 1 }} onPress={() => moveSession(sessionIndex, 1)} style={styles.iconButton}>
                    <ArrowDown size={20} color={sessionIndex === sessions.length - 1 ? colors.textDisabled : colors.actionPrimary} />
                  </Pressable>
                </View>
                {issue && !issue.exerciseId && <Text accessibilityLiveRegion="polite" style={[styles.support, { color: colors.danger }]}>{issue.message}</Text>}
                {session.exercises.map((exercise, index) => {
                  const item = exerciseById.get(exercise.exerciseId);
                  const exerciseName = item?.chineseName ?? '未知动作';
                  const currentIssue = issue?.exerciseId === exercise.id ? issue : undefined;
                  const isEditing = editing?.sessionId === session.id && editing.exerciseId === exercise.id;
                  const showPrescription = isEditing || Boolean(currentIssue);
                  const canMoveUp = index > 0;
                  const canMoveDown = index < session.exercises.length - 1;
                  return (
                    <View key={exercise.id} style={[styles.exercise, { borderTopColor: colors.divider }]}>
                      <View style={styles.exerciseMain}>
                        {item ? <ExerciseImage exercise={item} containerStyle={styles.thumbnail} fallbackIconSize={18} /> : (
                          <View style={[styles.thumbnail, styles.iconButton, { backgroundColor: colors.surfaceInset }]}><Dumbbell size={18} color={colors.textSecondary} /></View>
                        )}
                        <View style={styles.grow}>
                          <Text style={[styles.exerciseTitle, { color: colors.textPrimary }]}>{exerciseName}</Text>
                          {item && <Text style={[styles.support, { color: colors.textSecondary }]}>{[exerciseTargetLabel(item), item.name, 'source' in item && item.archivedAt ? '已归档' : ''].filter(Boolean).join(' · ')}</Text>}
                          {!showPrescription && <Text style={[styles.support, { color: colors.textSecondary }]}>{describePrescription(exercise.prescription)}</Text>}
                        </View>
                      </View>
                      <View style={styles.exerciseActions}>
                        <Pressable
                          accessibilityRole="button" accessibilityState={{ expanded: showPrescription, disabled: Boolean(currentIssue) }} aria-expanded={showPrescription}
                          accessibilityLabel={`${showPrescription ? '收起' : '打开'}${exerciseName}设置`} disabled={Boolean(currentIssue)}
                          onPress={() => setEditing(isEditing ? null : { sessionId: session.id, exerciseId: exercise.id })} style={styles.editButton}
                        >
                          <Pencil color={colors.actionPrimary} size={16} />
                          <Text style={[styles.actionText, { color: currentIssue ? colors.danger : colors.actionPrimary }]}>{currentIssue ? '检查处方' : showPrescription ? '收起动作设置' : '动作设置'}</Text>
                        </Pressable>
                        {showPrescription && <>
                          <Pressable accessibilityRole="button" accessibilityLabel={`上移${exerciseName}`} accessibilityState={{ disabled: !canMoveUp }} disabled={!canMoveUp} onPress={() => moveExercise(session, index, -1)} style={styles.iconButton}>
                            <ArrowUp size={19} color={canMoveUp ? colors.actionPrimary : colors.textDisabled} />
                          </Pressable>
                          <Pressable accessibilityRole="button" accessibilityLabel={`下移${exerciseName}`} accessibilityState={{ disabled: !canMoveDown }} disabled={!canMoveDown} onPress={() => moveExercise(session, index, 1)} style={styles.iconButton}>
                            <ArrowDown size={19} color={canMoveDown ? colors.actionPrimary : colors.textDisabled} />
                          </Pressable>
                          <Pressable accessibilityRole="button" accessibilityLabel={`移除${exerciseName}`} onPress={() => removeExercise(session, exercise)} style={styles.iconButton}>
                            <Trash2 size={18} color={colors.danger} />
                          </Pressable>
                        </>}
                      </View>
                      {showPrescription && (
                        <View style={styles.prescription}>
                          {numberFields.map(({ field, label, placeholder }) => {
                            const invalid = invalidNumbers.get(inputKey(session.id, exercise.id, field));
                            const message = invalid?.message ?? (currentIssue?.field === field ? currentIssue.message : undefined);
                            const value = exercise.prescription[field];
                            return (
                              <View key={field} style={styles.numberField}>
                                <Text style={[styles.label, { color: colors.textSecondary }]}>{label}</Text>
                                <TextInput
                                  accessibilityLabel={`${exerciseName}${label}`} value={invalid?.raw ?? (value === undefined ? '' : String(value))}
                                  placeholder={placeholder} placeholderTextColor={colors.textTertiary} inputMode="numeric" selectTextOnFocus
                                  onChangeText={(raw) => updateNumber(session, exercise, field, raw)}
                                  style={[styles.input, { color: colors.textPrimary, backgroundColor: colors.surfaceInset, borderColor: message ? colors.danger : colors.controlBorder }]}
                                />
                                {message && <Text accessibilityLiveRegion="polite" style={[styles.support, { color: colors.danger }]}>{message}</Text>}
                              </View>
                            );
                          })}
                          {currentIssue && !numberFields.some(({ field }) => field === currentIssue.field) && (
                            <Text accessibilityLiveRegion="polite" style={[styles.exerciseError, { color: colors.danger }]}>{currentIssue.message}</Text>
                          )}
                        </View>
                      )}
                    </View>
                  );
                })}
                <Pressable accessibilityRole="button" accessibilityLabel={`向${name}添加动作`} onPress={() => setPickingSessionId(session.id)} style={[styles.addButton, { borderColor: colors.controlBorder }]}>
                  <Plus color={colors.actionPrimary} size={18} />
                  <Text style={[styles.actionText, { color: colors.actionPrimary }]}>添加动作</Text>
                </Pressable>
                {session.exercises.length >= 2 || supersetDraft?.sessionId === session.id ? (
                  <PlanSupersetEditor session={session} draft={supersetDraft?.sessionId === session.id ? supersetDraft.draft : null}
                    editingElsewhere={Boolean(supersetDraft && supersetDraft.sessionId !== session.id && sessions.some(({ id }) => id === supersetDraft.sessionId))}
                    onDraftChange={(draft) => setSupersetDraft(draft ? { sessionId: session.id, draft } : null)}
                    onChange={(groups) => updateExercises(session, session.exercises, groups)}
                  />
                ) : null}
              </View>
            )}
          </View>
        );
      })}
    </SurfaceGroup>
  );
}

const styles = StyleSheet.create({
  divided: { borderTopWidth: StyleSheet.hairlineWidth },
  sessionHeader: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  grow: { flex: 1, minWidth: 0 },
  sessionTitle: { ...typography.title, fontSize: 17, lineHeight: 24 },
  support: { ...typography.body, fontSize: 13, lineHeight: 18, flexShrink: 1 },
  sessionBody: { paddingHorizontal: spacing.md, paddingBottom: spacing.md, gap: spacing.md },
  nameRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: spacing.xs },
  nameField: { flexGrow: 1, flexBasis: '55%', minWidth: 132, gap: spacing.xs },
  label: { ...typography.label, fontSize: 13, lineHeight: 18 },
  input: { minHeight: 44, borderWidth: 1, borderRadius: radii.sm, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, fontSize: 16 },
  exercise: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.md, gap: spacing.xs },
  exerciseMain: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  thumbnail: { width: 44, height: 44, borderRadius: radii.sm },
  exerciseTitle: { ...typography.label, fontSize: 16, lineHeight: 22 },
  exerciseActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs },
  editButton: { minHeight: 44, flexGrow: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.xs },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  prescription: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: spacing.sm, paddingBottom: spacing.xs },
  numberField: { gap: spacing.xs, flexBasis: '29%', flexGrow: 1, minWidth: 76 },
  exerciseError: { ...typography.body, fontSize: 13, lineHeight: 18, width: '100%' },
  addButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, borderWidth: 1, borderStyle: 'dashed', borderRadius: radii.md, paddingVertical: spacing.sm },
  actionText: { ...typography.label, fontSize: 14, lineHeight: 20 },
});
