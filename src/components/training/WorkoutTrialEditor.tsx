import { useIsFocused } from 'expo-router';
import { ChevronRight, Target } from 'lucide-react-native';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View,
  type GestureResponderEvent, type ScrollView,
} from 'react-native';
import { PageHeader } from '@/components/PageHeader';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import { Screen } from '@/components/Screen';
import { parseWorkoutNumberInput } from '@/services/workout-number-input';
import {
  workoutTrialSources, type WorkoutTrial, type WorkoutTrialContext, type WorkoutTrialSource, type WorkoutTrialValues,
} from '@/services/workout-trial-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { useWorkoutFooterTap } from './use-workout-footer-tap';
import { useWorkoutKeyboardInset } from './use-workout-position';
import { useWorkoutReferenceTime } from './use-workout-reference-time';
import { trialSourceLabel, trialValues, useWorkoutTrial } from './use-workout-trial';
import { editableTargetNumber } from './workout-set-input';
import { trialStorageNotice } from './WorkoutTrialPanel';

const { spacing, typography, radii, touchTargets } = appearanceTokens;

export function WorkoutTrialEditor({ logId }: { logId: string }) {
  const { theme: { colors } } = useAppearance();
  const trigger = useRef<View>(null);
  const { now } = useWorkoutReferenceTime();
  const { context, error: readError, pending, trial } = useWorkoutTrial(now);
  const options = useMemo(() => workoutTrialSources(context, logId), [context, logId]);
  const [editor, setEditor] = useState<{ expected: WorkoutTrial | null }>();
  const [saved, setSaved] = useState<WorkoutTrial>();
  if (readError) return <PlanFeedback error message={readError} />;
  const close = () => {
    setEditor(undefined);
    requestAnimationFrame(() => trigger.current?.focus());
  };
  return (
    <View>
      {options.reason ? <View ref={trigger} tabIndex={-1} style={styles.unavailable}>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>下次试一次 · 暂不可设置</Text>
        <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>{options.reason}</Text>
      </View> : <Pressable ref={trigger} accessibilityRole="button" accessibilityLabel="下次试一次" style={styles.row}
        onPress={() => { Keyboard.dismiss(); setSaved(undefined); setEditor({ expected: trial }); }}>
        <Target size={17} color={colors.actionPrimary} accessible={false} />
        <Text style={[styles.action, { color: colors.actionPrimary }]}>下次试一次</Text>
        <ChevronRight size={16} color={colors.actionPrimary} accessible={false} />
      </Pressable>}
      {saved && saved === trial && <PlanFeedback message={'已在本机约定 ' + trialValues(saved.target) + '，不会改动计划。'} />}
      {editor && <TrialDialog context={context} options={options} trial={trial} pending={pending} expected={editor.expected} onClose={close}
        onSaved={() => { setSaved(useUserStore.getState().workoutTrial ?? undefined); close(); }} />}
    </View>
  );
}

function TrialDialog({ context, options, trial, pending, expected, onClose, onSaved }: {
  context: WorkoutTrialContext;
  options: ReturnType<typeof workoutTrialSources>;
  trial: WorkoutTrial | null;
  pending: boolean;
  expected: WorkoutTrial | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { theme: { colors, scheme } } = useAppearance();
  const focused = useIsFocused();
  const keyboard = useWorkoutKeyboardInset();
  const [selected, setSelected] = useState<{ source: WorkoutTrialSource; name: string; number: number }>();
  const [values, setValues] = useState({ weightKg: '', reps: '' });
  const [target, setTarget] = useState<WorkoutTrialValues>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const list = useRef<ScrollView>(null);
  const offset = useRef(0);
  const previousButton = useRef<View>(null);
  const [previousRow, setPreviousRow] = useState<{ setId: string; offset: number }>();
  const [field, setField] = useState<keyof typeof values>('weightKg');
  const repsInput = useRef<TextInput>(null);
  const footerTap = useWorkoutFooterTap();
  const busy = saving || pending;
  const currentChoice = selected && options.choices.find(({ source }) => source?.setId === selected.source.setId
    && source.headId === selected.source.headId && source.weightKg === selected.source.weightKg && source.reps === selected.source.reps);
  const sourceChanged = selected !== undefined && !currentChoice;
  // 只在主动返回选组时接回原按钮。长列表先恢复视口，再让读屏和键盘落在同一组。
  useLayoutEffect(() => {
    if (selected || !previousRow || !focused) return;
    const frame = requestAnimationFrame(() => {
      const button = previousButton.current;
      if (!button) return;
      list.current?.scrollTo({ y: previousRow.offset, animated: false });
      if (Platform.OS === 'web' && button instanceof HTMLElement) {
        button.focus({ preventScroll: true });
        button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } else {
        button.focus();
        AccessibilityInfo.sendAccessibilityEvent(button, 'focus');
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [focused, previousRow, selected]);
  const back = () => {
    if (busy) return;
    Keyboard.dismiss();
    setError('');
    if (target) setTarget(undefined);
    else if (selected) setSelected(undefined);
    else onClose();
  };
  const review = (event?: GestureResponderEvent) => {
    if (sourceChanged) return;
    const weight = parseWorkoutNumberInput(values.weightKg, 'weightKg');
    const reps = parseWorkoutNumberInput(values.reps, 'reps');
    if (weight.kind !== 'value' || weight.value <= 0) {
      setError(weight.kind === 'invalid' ? weight.reason : '约定重量须大于 0。');
      return;
    }
    if (reps.kind !== 'value') {
      setError(reps.kind === 'invalid' ? reps.reason : '请填写约定次数。');
      return;
    }
    Keyboard.dismiss();
    setError('');
    void footerTap.hold(event);
    setTarget({ weightKg: weight.value, reps: reps.value });
  };
  const save = async (event: GestureResponderEvent) => {
    if (!selected || !target || busy || sourceChanged || footerTap.isRepeat(event)) return;
    setError('');
    setSaving(true);
    const [result] = await Promise.all([
      useUserStore.getState().saveWorkoutTrial(expected, selected.source, target), footerTap.hold(event),
    ]);
    setSaving(false);
    if (result.status === 'blocked') setError(result.message);
    else onSaved();
  };
  const choose = (source: WorkoutTrialSource, name: string, number: number) => {
    const previous = expected?.source.logId === source.logId && expected.source.setId === source.setId ? expected.target : source;
    setPreviousRow({ setId: source.setId, offset: offset.current });
    setField('weightKg');
    list.current?.scrollTo({ y: 0, animated: false });
    setValues({ weightKg: editableTargetNumber.format(previous.weightKg), reps: String(previous.reps) });
    setSelected({ source, name, number });
  };
  const muted = [typography.supporting, { color: colors.textSecondary }];
  const primary = [typography.body, { color: colors.textPrimary }];
  const button = target ? expected ? '确认替换约定' : '保存约定' : '核对约定';
  return (
    <Modal visible={focused} onRequestClose={back} presentationStyle="pageSheet">
      <KeyboardAvoidingView style={[styles.flex, { marginBottom: keyboard }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Screen modal scroll contentStyle={styles.content} scrollRef={list}
          scrollProps={{ scrollEventThrottle: 16, onScroll: (event) => { offset.current = event.nativeEvent.contentOffset.y; } }}
          header={<PageHeader title="下次试一次" onBack={back} style={styles.header} />}
          footer={selected && <View style={[styles.footer, { borderTopColor: colors.divider }]}>
            <Pressable accessibilityRole="button" disabled={busy} onPress={onClose} style={styles.row}>
              <Text style={[styles.action, { color: colors.actionPrimary }]}>取消</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={busy || sourceChanged} accessibilityState={{ busy, disabled: busy || sourceChanged }}
              onPress={(event) => { if (target) void save(event); else review(event); }}
              style={({ pressed }) => [styles.primary, { backgroundColor: busy || sourceChanged ? colors.surfaceInset : colors.actionPrimary }, pressed && styles.pressed]}>
              <Text style={[styles.action, { color: busy || sourceChanged ? colors.textSecondary : colors.onActionPrimary }]}>{busy ? '正在保存' : button}</Text>
            </Pressable>
          </View>}>
          {!selected ? <>
            <Text style={muted}>{trialStorageNotice}</Text>
            <Text style={[typography.section, { color: colors.textPrimary }]}>选择一组</Text>
            {options.reason && !options.choices.length ? <Text style={muted}>{options.reason}</Text> : null}
            {options.choices.map(({ source, exerciseName, exerciseNumber, setNumber, reason }, index) => {
              const label = '第 ' + exerciseNumber + ' 项 · ' + exerciseName + (setNumber ? ' · 第 ' + setNumber + ' 组' : '');
              const row = [styles.choice, { borderTopColor: colors.divider }];
              return source ? (
                <Pressable key={index} accessibilityRole="button" accessibilityLabel={label + '，' + trialValues(source)}
                  ref={source.setId === previousRow?.setId ? previousButton : undefined}
                  onPress={() => choose(source, exerciseName, setNumber)} style={({ pressed }) => [row, pressed && styles.pressed]}>
                  <View style={[styles.copy, styles.flex]}>
                    <Text style={primary}>{label}</Text>
                    <Text style={[styles.action, { color: colors.actionPrimary }]}>{trialValues(source)}</Text>
                  </View>
                  <ChevronRight size={16} color={colors.actionPrimary} accessible={false} />
                </Pressable>
              ) : <View key={index} style={row}>
                <View style={styles.copy}><Text style={primary}>{label}</Text><Text style={muted}>{reason}</Text></View>
              </View>;
            })}
          </> : <>
            {target && expected && <View style={[styles.panel, { backgroundColor: colors.surfaceInset }]}>
              <Text style={primary}>原约定 · {trialSourceLabel(context, expected)}</Text>
              <Text style={muted}>{expected.source.localDate} · {trialValues(expected.target)}</Text>
              <Text style={muted}>替换后只保留新约定，原有训练记录不变。</Text>
            </View>}
            <View style={styles.copy}>
              <Text style={[typography.section, { color: colors.textPrimary }]}>
                {target && expected ? '新约定 · ' : ''}{selected.name} · 第 {selected.number} 组
              </Text>
              <Text style={muted}>原实做 · {selected.source.localDate} · {trialValues(selected.source)}</Text>
              {currentChoice?.prescriptionUnknown && <Text style={muted}>旧记录缺少开练处方。请对照原组和当前计划，再决定这次目标。</Text>}
            </View>
            {target ? <>
              <Text style={primary}>下次约定 · {trialValues(target)}</Text>
              <Text style={muted}>只在同一练的对应组提示。带入前不会改写输入，仍需自己确认实做。</Text>
              <Text style={muted}>{trialStorageNotice}</Text>
              <PlanAction onPress={back} disabled={busy}>修改数值</PlanAction>
            </> : <>
              <View style={styles.inputs}>
                {(['weightKg', 'reps'] as const).map((key) => {
                  const weight = key === 'weightKg';
                  const label = weight ? '约定重量（kg）' : '约定次数';
                  return <View key={key} style={styles.field}>
                    <Text style={muted}>{label}</Text>
                    <TextInput ref={weight ? undefined : repsInput} inputMode={weight ? 'decimal' : 'numeric'}
                      autoFocus={field === key} onFocus={() => setField(key)}
                      keyboardAppearance={scheme} autoCorrect={false} selectTextOnFocus accessibilityLabel={label}
                      enterKeyHint={weight ? 'next' : 'done'} value={values[key]}
                      onChangeText={(text) => { setError(''); setValues({ ...values, [key]: text }); }}
                      onSubmitEditing={() => { if (weight) repsInput.current?.focus(); else review(); }}
                      style={[styles.fieldInput, { backgroundColor: colors.surfaceRaised, borderColor: colors.controlBorder, color: colors.textPrimary }]} />
                  </View>;
                })}
              </View>
              <PlanAction onPress={back}>重新选择组</PlanAction>
            </>}
            {sourceChanged ? <PlanFeedback error message={options.reason ?? '来源组已变化，请重新选择组。'} /> : error ? <PlanFeedback error message={error} /> : trial !== expected && !busy ?
              <PlanFeedback error message="约定已变化，请关闭后重新选择。" /> : null}
          </>}
        </Screen>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { paddingHorizontal: spacing.lg, marginTop: spacing.sm, marginBottom: spacing.xs },
  content: { alignSelf: 'center', width: '100%', maxWidth: 640, padding: spacing.lg, gap: spacing.md },
  footer: { flexDirection: 'row', gap: spacing.lg, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm,
    alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth },
  primary: { minHeight: touchTargets.android, flex: 1, padding: spacing.sm, justifyContent: 'center', alignItems: 'center', borderRadius: radii.button },
  row: { flexDirection: 'row', minHeight: touchTargets.minimum, alignItems: 'center', gap: spacing.sm },
  unavailable: { gap: spacing.xs, paddingVertical: spacing.sm },
  choice: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  action: { ...typography.supporting, fontWeight: '600' },
  copy: { flexShrink: 1, gap: spacing.xs },
  inputs: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  field: { flexGrow: 1, flexBasis: 116, gap: spacing.xs },
  fieldInput: { ...typography.body, minHeight: touchTargets.android, paddingHorizontal: spacing.sm, borderWidth: 1, borderRadius: radii.control },
  panel: { borderRadius: radii.control, padding: spacing.md, gap: spacing.xs },
  pressed: { opacity: 0.72 },
});
