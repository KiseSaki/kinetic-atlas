import { ChevronDown, ChevronRight } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Keyboard, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { StatePanel } from '@/components/StatePanel';
import {
  previewWorkoutLogRevision, resolveWorkoutVolumeTarget, workoutLogEditableRows, workoutLogRevisionDateError, workoutVolumeGaps,
  type WorkoutLogRevisionRequest, type WorkoutLogRevisionView, type WorkoutVolumeTarget,
} from '@/services/workout-log-revision-service';
import { parseWorkoutNumberInput, type WorkoutNumberField } from '@/services/workout-number-input';
import { formatWorkoutSetEffort, sameWorkoutSetEffort } from '@/services/workout-set-effort';
import { formatWorkoutSetSides, recordedWorkoutSetSides, WORKOUT_SET_SIDE_LABELS, WORKOUT_SET_SIDES } from '@/services/workout-set-sides';
import { summarizeWorkoutLogWithVolumeCoverage, WORKOUT_SET_TYPE_LABELS } from '@/services/training-cycle-service';
import { selectEffectiveWorkoutLogs, useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutLog, WorkoutLogSetCorrection, WorkoutSetEffort, WorkoutSetSide } from '@/types/training';
import { formatPersonalRecordPair } from './PersonalRecordRow';
import { useWorkoutKeyboardInset, useWorkoutPosition } from './use-workout-position';
import { formatEffectiveSets, formatWorkoutTimestamp, formatWorkoutVolume } from './workout-log-display';
import { WorkoutSetEffortEditor } from './WorkoutSetEffortMenu';

const { radii, spacing, touchTargets, typography } = appearanceTokens;
const displayNumber = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 });
const labels = { weightKg: '重量（kg）', reps: '次数', durationSeconds: '时长（秒）' } as const;
const units = { weightKg: ' kg', reps: ' 次', durationSeconds: ' 秒' } as const;
type Flow = 'edit' | 'branches' | 'audit' | 'undo';
type LocatedField = Extract<ReturnType<typeof resolveWorkoutVolumeTarget>, { status: 'ready' }>;
type Dialog = { kind: Flow; view: WorkoutLogRevisionView; located?: LocatedField } | { kind: 'blocked'; message: string };
type EditChanges = Extract<WorkoutLogRevisionRequest, { kind: 'edit' }>['changes'];
type FieldValue = { field: WorkoutNumberField; value: number | undefined; side?: WorkoutSetSide };
type EditorGroup = {
  key: string; exerciseKey: string; setId?: string; label: string; fields: FieldValue[];
  effort?: WorkoutSetEffort; unfinishedSide?: WorkoutSetSide;
};
type EditorValues = Record<string, string | undefined>;
type GroupPatch = Omit<WorkoutLogSetCorrection, 'exerciseKey' | 'setId' | 'side'>;

function fieldKey(group: EditorGroup, { field, side }: FieldValue) {
  return `${group.key}/${side ?? 'group'}/${field}`;
}

function fieldLabel({ field, side }: FieldValue) {
  return side ? `${WORKOUT_SET_SIDE_LABELS[side]}${field === 'weightKg' ? '单侧重量（kg）' : labels[field]}` : labels[field];
}

function editorGroups(log: WorkoutLog) {
  return workoutLogEditableRows(log).flatMap(({ exerciseKey, exercise, sets, canEditSummary }) => {
    const name = exercise.chineseNameSnapshot.trim() || exercise.englishNameSnapshot.trim() || exercise.exerciseId;
    const groups: EditorGroup[] = sets.map(({ setId, set }, index) => {
      const split = set.split;
      const unfinishedSide = split && WORKOUT_SET_SIDES.find((side) => !split[side].confirmed);
      const fields: FieldValue[] = split ? recordedWorkoutSetSides(set).flatMap(({ side, weightKg, reps }) => [
        { side, field: 'weightKg', value: weightKg }, { side, field: 'reps', value: reps },
      ]) : set.type === 'timed' ? [{ field: 'durationSeconds', value: set.durationSeconds }]
        : [{ field: 'weightKg', value: set.weightKg }, { field: 'reps', value: set.reps }];
      return {
        key: JSON.stringify([exerciseKey, setId]), exerciseKey, setId, fields,
        label: `第 ${(exercise.sets?.findIndex(({ id }) => id === setId) ?? index) + 1} 组 · ${WORKOUT_SET_TYPE_LABELS[set.type]}`,
        ...(set.effort ? { effort: set.effort } : {}),
        ...(unfinishedSide ? { unfinishedSide } : {}),
      };
    });
    if (canEditSummary) groups.push({
      key: JSON.stringify([exerciseKey]), exerciseKey, label: '旧记录汇总',
      fields: [{ field: 'weightKg', value: exercise.actualWeightKg }, { field: 'reps', value: exercise.actualReps }],
    });
    return groups.length ? [{ key: exerciseKey, name, groups }] : [];
  });
}

export function WorkoutLogCorrections({ view, target, onTargetExit }: {
  view: WorkoutLogRevisionView; target: WorkoutVolumeTarget | undefined; onTargetExit: () => void;
}) {
  const { theme: { colors } } = useAppearance();
  const logs = useUserStore(selectEffectiveWorkoutLogs);
  const pending = useUserStore((state) => !!(state.pendingWorkoutSave || state.pendingManualWorkoutSaveId
    || state.pendingWorkoutLogRevisionId || state.persistenceError));
  // 每次主动点入时只核对一次，编辑期间保留原版本，保存仍校验 expectedHeadId 和原记录。
  const [dialog, setDialog] = useState<Dialog | null>(() => {
    if (!target) return null;
    const located = resolveWorkoutVolumeTarget(view, target, pending, logs);
    if (located.status === 'ready') return { kind: 'edit', view, located };
    if (!pending && !view.duplicateLogId && view.branches.length > 1) return { kind: 'branches', view };
    return { kind: 'blocked', message: located.message };
  });
  const [feedback, setFeedback] = useState('');
  const conflicting = view.branches.length > 1;
  const canUndo = view.headId && view.head && !view.head.undoes && !view.head.resolves;
  const open = (kind: Flow) => { setFeedback(''); setDialog({ kind, view }); };
  const close = () => {
    setDialog(null);
    if (target) onTargetExit();
  };
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>记录更正</Text>
      {view.duplicateLogId && <Text style={[typography.supporting, { color: colors.textSecondary }]}>记录标识重复，无法唯一定位更正。</Text>}
      {conflicting && <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>
        有 {view.branches.length} 个更正分支待比较。目前按共同基线显示。
      </Text>}
      <View style={styles.actions}>
        {!view.duplicateLogId && <CorrectionButton title={conflicting ? '比较更正分支' : '更正训练记录'} onPress={() => open(conflicting ? 'branches' : 'edit')} />}
        {canUndo && !conflicting && !view.duplicateLogId && <CorrectionButton title="撤销上次更正" onPress={() => open('undo')} />}
        {(view.headId || conflicting) && <CorrectionButton title="查看原始记录" onPress={() => open('audit')} />}
      </View>
      {feedback && <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.success }]}>{feedback}</Text>}
      {dialog?.kind === 'blocked' ? (
        <Modal visible onRequestClose={close} presentationStyle="pageSheet">
          <Screen modal scroll><StatePanel title="暂时不能更正这项成绩" message={dialog.message} actionLabel="返回" onAction={close} /></Screen>
        </Modal>
      ) : dialog && <CorrectionDialog kind={dialog.kind} view={dialog.view} located={dialog.located} onClose={close} onSaved={(message) => {
        close();
        setFeedback(message);
      }} />}
    </View>
  );
}

function CorrectionDialog({ kind, view, located, onClose, onSaved }: {
  kind: Flow;
  view: WorkoutLogRevisionView;
  located: LocatedField | undefined;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { theme: { colors } } = useAppearance();
  const persistRevision = useUserStore((state) => state.saveWorkoutLogRevision);
  const [request, setRequest] = useState<WorkoutLogRevisionRequest | null>(() =>
    kind === 'undo' && view.headId ? { kind: 'undo', logId: view.effective.id, expectedHeadId: view.headId } : null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saving = useRef(false);
  const { scrollRef, contentRef, onViewportLayout, onScroll, onAnchorLayout, registerAnchor, reveal, cancel } = useWorkoutPosition();
  const fieldRef = useRef<TextInput>(null);
  const webTarget = Platform.OS === 'web' && !!located;
  const focusMissing = useCallback(() => {
    if (located) reveal('missing', () => fieldRef.current?.focus());
  }, [located, reveal]);
  const keyboardInset = useWorkoutKeyboardInset();
  const reviewed = useMemo(() => request ? previewWorkoutLogRevision(view, request) : null, [request, view]);
  useEffect(() => {
    if (!request) return;
    cancel();
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [request, cancel, scrollRef]);
  const header = request ? request.kind === 'undo' ? '撤销更正预览'
    : request.kind === 'resolve' ? '分支决议预览' : '更正差异预览'
    : kind === 'audit' ? '原始训练记录' : kind === 'branches' ? '比较更正分支'
      : located ? located.target.field === 'weightKg' ? '补记重量' : '补记次数' : '更正训练记录';

  const back = () => {
    if (saving.current) return;
    if (request && kind !== 'undo') {
      setRequest(null);
      setError('');
      focusMissing();
    } else {
      cancel();
      onClose();
    }
  };
  const submit = async () => {
    if (!request || reviewed?.status !== 'ready' || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await persistRevision(request, reviewed.before);
      if (result.status === 'blocked') setError(result.message);
      else onSaved(request.kind === 'undo' ? '已撤销上次更正。' : request.kind === 'resolve' ? '已保存分支决议。' : '更正已保存。');
    } catch {
      setError('更正未能保存，请重试。');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  const choose = (chooseRevisionId: string | null) => {
    setRequest({ kind: 'resolve', logId: view.effective.id, expectedHeads: view.branches.map(({ revisionId }) => revisionId), chooseRevisionId });
    setError('');
  };

  return (
    <Modal visible animationType={located ? 'none' : 'slide'} presentationStyle="pageSheet" onRequestClose={back} onShow={focusMissing}>
      <Screen modal scroll scrollRef={scrollRef} style={{ marginBottom: keyboardInset }} contentStyle={styles.dialog}
        scrollProps={{ automaticallyAdjustKeyboardInsets: true, onScroll, onScrollBeginDrag: cancel,
          // Web 的 on-drag 也会在程序滚动结束时清空焦点。手动滚动只取消尚未执行的定位。
          keyboardDismissMode: webTarget ? 'none' : 'on-drag',
          ...(webTarget ? { onWheel: cancel, onTouchMove: cancel } : {}),
          onLayout: (event) => {
            onViewportLayout(event);
            if (!request && fieldRef.current?.isFocused()) reveal('missing-field');
          },
        }}
        header={(
          <View style={[styles.header, { borderBottomColor: colors.divider }]}>
            <Text accessibilityRole="header" style={[styles.headerTitle, { color: colors.textPrimary }]}>{header}</Text>
            <CorrectionButton title={request && kind !== 'undo' ? '返回' : located ? '保留未知' : '关闭'} disabled={busy} onPress={back} />
          </View>
        )}>
        {kind === 'edit' && (
          <View ref={contentRef} collapsable={false} onLayout={onAnchorLayout}
            style={request ? styles.hidden : undefined} accessibilityElementsHidden={request !== null}
            importantForAccessibility={request ? 'no-hide-descendants' : 'auto'}>
            <RevisionEditor view={view} onPreview={setRequest} located={located} inputRef={fieldRef}
              registerAnchor={registerAnchor} onAnchorLayout={onAnchorLayout} />
          </View>
        )}
        {!request && kind === 'audit' && (
          <View style={styles.section}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>原始训练日 {view.original.localDate}</Text>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>
              {view.original.source === 'manual' ? `原录入时间 ${formatWorkoutTimestamp(view.original.recordedAt)}`
                : `原开始时间 ${formatWorkoutTimestamp(view.original.startedAt)} · 原完成时间 ${formatWorkoutTimestamp(view.original.completedAt)}`}
            </Text>
            <OriginalGroupDetails log={view.original} />
            <DifferenceDetails before={view.original} after={view.effective} />
          </View>
        )}
        {!request && kind === 'branches' && (
          <View style={styles.section}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>共同基线 · {view.effective.localDate}</Text>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>各分支均与当前生效的共同基线比较。</Text>
            <CorrectionButton title="预览保留共同基线" onPress={() => choose(view.headId)} />
            {view.branches.map((branch, index) => (
              <View key={branch.revisionId} style={[styles.editRow, { backgroundColor: colors.surfaceRaised }]}>
                <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>分支 {index + 1}</Text>
                <Text style={[typography.supporting, { color: colors.textSecondary }]}>{formatWorkoutTimestamp(branch.createdAt)}</Text>
                <DifferenceDetails before={view.effective} after={branch.log} />
                <CorrectionButton title={`预览采用分支 ${index + 1}`} onPress={() => choose(branch.revisionId)} />
              </View>
            ))}
          </View>
        )}
        {reviewed?.status === 'blocked' && <Text accessibilityRole="alert" style={[typography.body, { color: colors.danger }]}>{reviewed.message}</Text>}
        {reviewed?.status === 'ready' && (
          <>
            {located && (
              <Text style={[typography.supporting, { color: colors.textSecondary }]}>
                {located.gap.localDate} · {located.gap.sessionLabel}
              </Text>
            )}
            <DifferenceDetails before={reviewed.before} after={reviewed.after} />
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>
              保存后会更新统计和上次参考。已填的训练草稿、计划进度和成就保持不变。
            </Text>
            <CorrectionButton title={busy ? '保存中…' : request?.kind === 'resolve' ? '保存分支决议' : request?.kind === 'undo' ? '确认撤销更正' : '确认保存更正'}
              primary disabled={busy} onPress={() => { void submit(); }} />
          </>
        )}
        {error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.danger }]}>{error}</Text>}
      </Screen>
    </Modal>
  );
}

function RevisionEditor({ view, onPreview, located, inputRef, registerAnchor, onAnchorLayout }: {
  view: WorkoutLogRevisionView; onPreview: (request: WorkoutLogRevisionRequest) => void;
  located: LocatedField | undefined; inputRef: RefObject<TextInput | null>;
  registerAnchor: (id: string, node: View | null) => void; onAnchorLayout: () => void;
}) {
  const { theme: { colors } } = useAppearance();
  const [date, setDate] = useState(view.effective.localDate);
  const [values, setValues] = useState<EditorValues>({});
  const [efforts, setEfforts] = useState<Record<string, WorkoutSetEffort | null | undefined>>({});
  const [expanded, setExpanded] = useState(located?.target.exerciseKey);
  const [editingEffort, setEditingEffort] = useState<string>();
  const [error, setError] = useState('');
  const rows = useMemo(() => editorGroups(view.effective), [view.effective]);

  const preview = () => {
    const localDate = date.trim();
    const dateError = workoutLogRevisionDateError(localDate, view.effective.localDate);
    if (dateError) {
      setError(dateError);
      return;
    }
    const sets: NonNullable<EditChanges['sets']> = [];
    const summaries: NonNullable<EditChanges['summaries']> = [];
    for (const row of rows) {
      for (const group of row.groups) {
        const changes = new Map<WorkoutSetSide | undefined, GroupPatch>();
        for (const slot of group.fields) {
          const { field, value, side } = slot;
          const raw = values[fieldKey(group, slot)];
          if (raw === undefined) continue;
          const parsed = parseWorkoutNumberInput(raw, field);
          if (parsed.kind === 'invalid') {
            setExpanded(row.key);
            setError(`${row.name} · ${group.label} · ${fieldLabel(slot)}：${parsed.reason}`);
            return;
          }
          if (parsed.kind === 'value' ? parsed.value !== value : value !== undefined) {
            changes.set(side, { ...changes.get(side), [field]: parsed.kind === 'value' ? parsed.value : null });
          }
        }
        const proposed = efforts[group.key];
        const effort = proposed !== undefined && !sameWorkoutSetEffort(proposed ?? undefined, group.effort) ? proposed : undefined;
        if (group.setId) {
          if (effort !== undefined) changes.set(undefined, { ...changes.get(undefined), effort });
          for (const [side, patch] of changes) {
            sets.push({ exerciseKey: group.exerciseKey, setId: group.setId, ...(side ? { side } : {}), ...patch });
          }
        } else {
          const summary = changes.get(undefined);
          if (summary) {
            const { weightKg, reps } = summary;
            summaries.push({ exerciseKey: group.exerciseKey, ...(weightKg === undefined ? {} : { weightKg }), ...(reps === undefined ? {} : { reps }) });
          }
        }
      }
    }
    const dateChanged = localDate !== view.effective.localDate;
    if (!dateChanged && !sets.length && !summaries.length) {
      setError('调整日期、成绩或主观强度后，即可预览更正。');
      return;
    }
    Keyboard.dismiss();
    setError('');
    if (located) setExpanded(located.target.exerciseKey);
    onPreview({
      kind: 'edit', logId: view.effective.id, expectedHeadId: view.headId,
      changes: {
        ...(dateChanged ? { localDate } : {}),
        ...(sets.length ? { sets } : {}),
        ...(summaries.length ? { summaries } : {}),
      },
    });
  };

  const previewActions = (
    <View style={styles.section}>
      {error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.danger }]}>{error}</Text>}
      <CorrectionButton title="预览更正" primary disabled={editingEffort !== undefined} onPress={preview} />
    </View>
  );
  return (
    <View style={styles.section}>
      <CorrectionField label="本地训练日" value={date} onChange={(value) => { setDate(value); setError(''); }} />
      {rows.length > 0 ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>展开实际训练的动作，选择要更正的组或旧汇总。</Text>
        : <Text style={[typography.supporting, { color: colors.textSecondary }]}>这条记录仅可更正本地训练日。</Text>}
      {rows.map((row) => {
        const selected = row.key === expanded;
        const Icon = selected ? ChevronDown : ChevronRight;
        return (
          <View key={row.key} style={[styles.editRow, { backgroundColor: colors.surfaceRaised }]}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: selected }} aria-expanded={selected} style={styles.disclosure}
              onPress={() => { setExpanded(selected ? undefined : row.key); setEditingEffort(undefined); }}>
              <Text style={[styles.growLabel, { color: colors.textPrimary }]}>{row.name}</Text>
              <Icon size={16} color={colors.actionPrimary} accessible={false} />
            </Pressable>
            {selected && row.groups.map((group) => {
              const pending = efforts[group.key];
              const effort = pending === undefined ? group.effort : pending ?? undefined;
              const scoreOpen = editingEffort === group.key;
              const match = located && group.exerciseKey === located.target.exerciseKey && group.setId === located.target.setId;
              return (
                <View key={group.key} collapsable={false} ref={match ? (node) => registerAnchor('missing', node) : undefined}
                  onLayout={match ? onAnchorLayout : undefined} style={[styles.inputs, match && styles.located]}>
                  {match && (
                    <Text style={[styles.fieldHeading, { color: colors.textPrimary }]}>
                      {located.gap.localDate} · {located.gap.sessionLabel}{'\n'}动作 {located.gap.exerciseNumber} · {located.gap.exerciseName}
                    </Text>
                  )}
                  <Text style={[styles.fieldHeading, { color: colors.textSecondary }]}>{group.label}</Text>
                  {group.fields.map((slot) => {
                    const key = fieldKey(group, slot);
                    const focused = match && slot.field === located.target.field && slot.side === located.target.side;
                    return <CorrectionField key={key} label={fieldLabel(slot)} identification={`${row.name}，${group.label}`}
                      {...(focused ? { inputRef, onAnchor: (node: View | null) => registerAnchor('missing-field', node) } : {})}
                      inputMode={slot.field === 'weightKg' ? 'decimal' : 'numeric'}
                      value={values[key] ?? (slot.value === undefined ? '' : String(slot.value))}
                      onChange={(next) => {
                        setValues((prior) => ({ ...prior, [key]: next }));
                        setError('');
                      }} />;
                  })}
                  {match && <View style={styles.fullWidth}>{previewActions}</View>}
                  {group.unfinishedSide ? <Text style={[styles.fieldHeading, { color: colors.textSecondary }]}>{WORKOUT_SET_SIDE_LABELS[group.unfinishedSide]}未完成</Text> : null}
                  {group.setId ? (
                    <View style={styles.effortField}>
                      <Pressable accessibilityRole="button" accessibilityState={{ expanded: scoreOpen }}
                        accessibilityLabel={`${row.name}，${group.label}，${effort ? '更正主观强度' : '添加主观强度'}`}
                        onPress={() => setEditingEffort(scoreOpen ? undefined : group.key)} style={styles.disclosure}>
                        <Text style={[styles.effortLabel, { color: colors.actionPrimary }]}>
                          {effort ? `主观强度 · ${formatWorkoutSetEffort(effort)}` : '添加主观强度'}
                        </Text>
                        {scoreOpen ? <ChevronDown size={16} color={colors.actionPrimary} /> : <ChevronRight size={16} color={colors.actionPrimary} />}
                      </Pressable>
                      {scoreOpen ? (
                        <WorkoutSetEffortEditor title={group.label} initial={effort} saveLabel="应用到更正"
                          onClose={() => setEditingEffort(undefined)}
                          onSave={(next) => {
                            setEfforts((prior) => ({ ...prior, [group.key]: next }));
                            setError('');
                            return undefined;
                          }}
                        />
                      ) : null}
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        );
      })}
      {(!located || expanded !== located.target.exerciseKey) && previewActions}
    </View>
  );
}

function OriginalGroupDetails({ log }: { log: WorkoutLog }) {
  const { theme: { colors } } = useAppearance();
  const scores = log.exercises.flatMap((exercise, exerciseIndex) => {
    const name = exercise.chineseNameSnapshot.trim() || exercise.englishNameSnapshot.trim() || exercise.exerciseId;
    return exercise.sets?.flatMap((set, index) => {
      const split = formatWorkoutSetSides(set);
      const effort = set.effort ? formatWorkoutSetEffort(set.effort) : null;
      return split || effort ? [{
        key: `${exerciseIndex}/${index}`, split,
        text: [name, `第 ${index + 1} 组`, split, effort].filter(Boolean).join(' · '),
      }] : [];
    }) ?? [];
  });
  if (!scores.length) return null;
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>
        {scores.some(({ split }) => split) ? '原始逐组记录' : '原始主观强度'}
      </Text>
      {scores.map(({ key, text }) => <Text key={key} style={[typography.supporting, { color: colors.textSecondary }]}>{text}</Text>)}
    </View>
  );
}

function DifferenceDetails({ before, after }: { before: WorkoutLog; after: WorkoutLog }) {
  const { theme: { colors } } = useAppearance();
  const differences: { key: string; label: string; from: string; to: string }[] = [];
  if (before.localDate !== after.localDate) differences.push({
    key: 'date', label: '本地训练日', from: before.localDate, to: after.localDate,
  });
  const beforeRows = new Map(editorGroups(before).flatMap(({ groups }) => groups.map((group) => [group.key, group] as const)));
  for (const row of editorGroups(after)) {
    for (const group of row.groups) {
      const earlier = beforeRows.get(group.key);
      if (!earlier) continue;
      for (const slot of group.fields) {
        const { field, value, side } = slot;
        const prior = earlier.fields.find((item) => item.field === field && item.side === side)?.value;
        if (prior === value) continue;
        const [priorLabel, nextLabel] = prior !== undefined && value !== undefined ? formatPersonalRecordPair(prior, value)
          : [prior === undefined ? undefined : displayNumber.format(prior), value === undefined ? undefined : displayNumber.format(value)];
        differences.push({
          key: fieldKey(group, slot), label: `${row.name} · ${group.label} · ${fieldLabel(slot)}`,
          from: priorLabel === undefined ? '未记录' : priorLabel + units[field],
          to: nextLabel === undefined ? '未记录' : nextLabel + units[field],
        });
      }
      if (!sameWorkoutSetEffort(earlier.effort, group.effort)) differences.push({
        key: `${group.key}/effort`, label: `${row.name} · ${group.label} · 主观强度`,
        from: earlier.effort ? formatWorkoutSetEffort(earlier.effort) : '未记录',
        to: group.effort ? formatWorkoutSetEffort(group.effort) : '未记录',
      });
    }
  }
  const original = summarizeWorkoutLogWithVolumeCoverage(before);
  const updated = summarizeWorkoutLogWithVolumeCoverage(after);
  const priorGaps = workoutVolumeGaps([before]);
  const remaining = workoutVolumeGaps([after]);
  return (
    <View style={styles.section}>
      {differences.length === 0 && <Text style={[typography.supporting, { color: colors.textSecondary }]}>日期、成绩和主观强度与比较基准一致。</Text>}
      {differences.map(({ key, label, from, to }) => (
        <View key={key} style={[styles.diff, { borderBottomColor: colors.divider }]}>
          <Text style={[typography.body, { color: colors.textPrimary }]}>{label}</Text>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>更正前 {from} · 更正后 {to}</Text>
        </View>
      ))}
      {(original.totalSets !== updated.totalSets || original.groupCountsKnown !== updated.groupCountsKnown
        || original.hasKnownGroupCount !== updated.hasKnownGroupCount) && (
        <View style={styles.diff}>
          <Text style={[typography.body, { color: colors.textPrimary }]}>有效组</Text>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>
            更正前 {formatEffectiveSets(original.totalSets, original.groupCountsKnown, original.hasKnownGroupCount, true)}
            {' · '}更正后 {formatEffectiveSets(updated.totalSets, updated.groupCountsKnown, updated.hasKnownGroupCount, true)}
          </Text>
        </View>
      )}
      {original.timedSeconds !== updated.timedSeconds && (
        <View style={styles.diff}>
          <Text style={[typography.body, { color: colors.textPrimary }]}>计时组累计</Text>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>更正前 {original.timedSeconds} 秒 · 更正后 {updated.timedSeconds} 秒</Text>
        </View>
      )}
      {(original.totalVolumeKg !== updated.totalVolumeKg || original.volumeComplete !== updated.volumeComplete
        || priorGaps.fieldCount !== remaining.fieldCount) && (
        <View style={styles.diff}>
          <Text style={[typography.body, { color: colors.textPrimary }]}>训练容量</Text>
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>
            更正前 {formatWorkoutVolume(original.totalVolumeKg, original.volumeComplete, displayNumber)}
            {' · '}更正后 {formatWorkoutVolume(updated.totalVolumeKg, updated.volumeComplete, displayNumber)}
          </Text>
        </View>
      )}
      {priorGaps.fieldCount + remaining.fieldCount > 0 && (
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>
          本场更正前缺 {priorGaps.fieldCount} 项（{priorGaps.groupCount} 组） · 更正后剩余 {remaining.fieldCount} 项（{remaining.groupCount} 组）
        </Text>
      )}
      {remaining.legacyCount > 0 && (
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>另有 {remaining.legacyCount} 项旧记录没有逐组数据。</Text>
      )}
      {before.localDate !== after.localDate && <Text style={[typography.supporting, { color: colors.textSecondary }]}>
        日历与按日期统计将归入 {after.localDate}。
      </Text>}
    </View>
  );
}

function CorrectionField({ label, identification, value, onChange, inputMode, inputRef, onAnchor }: {
  label: string;
  identification?: string;
  inputRef?: RefObject<TextInput | null>;
  onAnchor?: (node: View | null) => void;
  value: string;
  onChange: (value: string) => void;
  inputMode?: 'numeric' | 'decimal';
}) {
  const { theme: { colors, scheme } } = useAppearance();
  return (
    <View ref={onAnchor} collapsable={!onAnchor} style={inputMode ? styles.inputField : styles.dateField}>
      <Text style={[typography.supporting, { color: inputRef ? colors.actionPrimary : colors.textSecondary }]}>{label}</Text>
      <TextInput ref={inputRef} accessibilityLabel={identification ? `${identification}，${label}` : label} value={value} onChangeText={onChange}
        inputMode={inputMode ?? 'text'} keyboardAppearance={scheme} placeholder={inputMode ? undefined : 'YYYY-MM-DD'}
        placeholderTextColor={colors.textTertiary} style={[styles.input, { color: colors.textPrimary,
          backgroundColor: colors.surfaceInset, borderColor: inputRef ? colors.actionPrimary : colors.controlBorder }]} />
    </View>
  );
}

function CorrectionButton({ title, onPress, primary = false, disabled = false }: {
  title: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
}) {
  const { theme: { colors } } = useAppearance();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: primary && !disabled ? colors.actionPrimary : colors.surfaceRaised },
        pressed && styles.pressed]}>
      <Text style={[styles.buttonLabel, { color: disabled ? colors.textDisabled : primary ? colors.onActionPrimary : colors.actionPrimary }]}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  header: { width: '100%', maxWidth: 560, alignSelf: 'center', minHeight: touchTargets.android,
    padding: spacing.sm, paddingHorizontal: spacing.lg, flexDirection: 'row', alignItems: 'center',
    gap: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  headerTitle: { ...typography.section, flex: 1, minWidth: 0 },
  dialog: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingTop: spacing.md, paddingHorizontal: spacing.lg, gap: spacing.md },
  hidden: { display: 'none' },
  editRow: { borderRadius: radii.control, padding: spacing.sm, gap: spacing.sm },
  disclosure: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: touchTargets.minimum },
  growLabel: { ...typography.body, flex: 1, minWidth: 0 },
  inputs: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  located: { paddingVertical: spacing.xs },
  fullWidth: { flexBasis: '100%' },
  fieldHeading: { ...typography.supporting, flexBasis: '100%' },
  effortField: { flexBasis: '100%', minWidth: 0 },
  effortLabel: { ...typography.supporting, flexShrink: 1 },
  inputField: { flexGrow: 1, flexBasis: 100, minWidth: 0, gap: spacing.xs },
  dateField: { gap: spacing.xs },
  input: { ...typography.body, minHeight: touchTargets.minimum, borderRadius: radii.control, borderWidth: 1,
    paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  diff: { paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, gap: spacing.xs },
  button: { minHeight: touchTargets.minimum, minWidth: touchTargets.minimum, borderRadius: radii.control,
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm, justifyContent: 'center', alignItems: 'center' },
  buttonLabel: { ...typography.supporting, fontWeight: '600', textAlign: 'center' },
  pressed: { opacity: 0.76 },
});
