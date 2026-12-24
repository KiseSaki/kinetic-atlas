import { useNavigation } from 'expo-router';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View,
  type GestureResponderEvent, type ScrollView,
} from 'react-native';
import { PageHeader } from '@/components/PageHeader';
import { Screen } from '@/components/Screen';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import {
  parseWorkoutBatchEntry, previewWorkoutBatchEntry, WORKOUT_BATCH_ENTRY_MAX_LENGTH, WORKOUT_BATCH_ENTRY_MAX_SETS,
  type WorkoutBatchEntryPreview, type WorkoutBatchEntryUndo, type WorkoutBatchEntryValue,
} from '@/services/workout-batch-entry-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutDraft, WorkoutDraftExercise } from '@/types/training';
import { useWorkoutFooterTap } from './use-workout-footer-tap';
import { useWorkoutKeyboardInset } from './use-workout-position';
import { readBatchEdit, startBatchEdit, WorkoutBatchEdit, WorkoutBatchRow } from './WorkoutBatchRows';
import type { ActiveTrial } from './WorkoutTrialAction';

const { typography, spacing, radii, touchTargets } = appearanceTokens;
const example = '60 公斤，8、8、7，最后余力 2 次';

interface BatchReview {
  values: readonly WorkoutBatchEntryValue[];
  preview: WorkoutBatchEntryPreview;
}

export function WorkoutBatchEntry({ source, exercise, trial, check, onClose, onSaved }: {
  source: WorkoutDraft;
  exercise: WorkoutDraftExercise;
  trial: ActiveTrial | undefined;
  check: (ids: readonly string[]) => string | undefined;
  onClose: () => void;
  onSaved: (preview: WorkoutBatchEntryPreview, undo: WorkoutBatchEntryUndo) => void;
}) {
  const { theme: { colors, scheme } } = useAppearance();
  const navigation = useNavigation();
  const catalog = useExerciseCatalog();
  const keyboard = useWorkoutKeyboardInset();
  const tap = useWorkoutFooterTap();
  const current = useUserStore((state) => state.activeWorkout);
  const pending = useUserStore((state) => state.pendingWorkoutTrial || state.pendingWorkoutBatchEntry);
  const [raw, setRaw] = useState('');
  const [shown, setShown] = useState(false);
  const [confirmKg, setConfirmKg] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [review, setReview] = useState<BatchReview>();
  const [edit, setEdit] = useState<ReturnType<typeof startBatchEdit>>();
  const list = useRef<ScrollView>(null);
  const input = useRef<TextInput>(null);
  const primary = useRef<View>(null);
  const heading = useRef<View>(null);
  const rowButtons = useRef(new Map<number, View>());
  const offset = useRef(0);
  const restore = useRef<{ index: number; offset: number } | null>(null);
  const stale = !saving && current !== source;
  const busy = saving || pending;
  const row = edit && review?.preview.rows[edit.index];
  const count = review?.preview.rows.length ?? 0;
  const confirmed = exercise.sets.filter((set) => set.confirmedAt !== undefined).length;
  const title = row ? '修改第 ' + row.setNumber + ' 组' : review ? '核对这几组' : '一次填几组';

  useEffect(() => navigation.addListener('blur', () => { if (!saving) onClose(); }), [navigation, saving, onClose]);
  useLayoutEffect(() => {
    if (!shown || review) return;
    // 弹窗显示前 Web 会将焦点交给首个按钮。等焦点范围生效后，只在进入原文时定位一次。
    const frame = requestAnimationFrame(() => {
      const field = input.current;
      if (!field || field.isFocused()) return;
      field.focus();
      if (Platform.OS === 'web' && field instanceof HTMLTextAreaElement) {
        field.setSelectionRange(field.value.length, field.value.length);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [shown, review]);
  useLayoutEffect(() => {
    if (!review || edit) return;
    const frame = requestAnimationFrame(() => {
      const previous = restore.current;
      restore.current = null;
      const node = previous ? rowButtons.current.get(previous.index) : heading.current;
      list.current?.scrollTo({ y: previous?.offset ?? 0, animated: false });
      if (!node) return;
      if (Platform.OS === 'web' && node instanceof HTMLElement) {
        node.focus({ preventScroll: true });
        node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } else {
        node.focus();
        AccessibilityInfo.sendAccessibilityEvent(node, 'focus');
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [review, edit]);

  const back = () => {
    if (busy) return;
    Keyboard.dismiss();
    setError('');
    if (edit) setEdit(undefined);
    else if (review) setReview(undefined);
    else onClose();
  };
  const rebuild = (values: readonly WorkoutBatchEntryValue[]) => {
    const next = previewWorkoutBatchEntry(source, exercise.exerciseInstanceId, values);
    if (next.status === 'blocked') { setError(next.message); return; }
    const issue = check(next.preview.rows.map((item) => item.setId));
    if (issue) { setError(issue); return; }
    setError('');
    setConfirmKg('');
    Keyboard.dismiss();
    setReview({ values, preview: next.preview });
    setEdit(undefined);
  };
  const replace = (index: number, value: WorkoutBatchEntryValue) => {
    if (review) rebuild(review.values.map((original, i) => i === index ? value : original));
  };
  const submit = async (event: GestureResponderEvent) => {
    if (busy || stale || tap.isRepeat(event)) return;
    const release = tap.hold(event);
    if (!review) {
      const parsed = parseWorkoutBatchEntry(raw, !!confirmKg, exercise, catalog);
      if (parsed.status === 'ready') rebuild(parsed.values);
      else if (parsed.status === 'confirm-unit') {
        // 只更新同一按钮的文案，单位须由用户再次主动确认。
        setConfirmKg(parsed.message);
        setError('');
        if (Platform.OS === 'web') primary.current?.focus();
      } else {
        setConfirmKg('');
        setError('第 ' + parsed.position + ' 个字符 · ' + parsed.message);
        const field = input.current;
        field?.focus();
        if (Platform.OS === 'web' && field instanceof HTMLTextAreaElement) {
          const position = Math.max(0, parsed.position - 1);
          field.setSelectionRange(position, position);
        }
      }
      return;
    }
    if (edit) {
      const change = readBatchEdit(edit, review.values[edit.index]!);
      if ('error' in change) setError(change.error);
      else replace(edit.index, change.value);
      return;
    }
    const issue = check(review.preview.rows.map((item) => item.setId));
    if (issue) { setError(issue); return; }
    setSaving(true);
    setError('');
    // 原地保留弹窗到本次点按结束，连续点按不能落到下层「确认第 N 组」。
    const [result] = await Promise.all([useUserStore.getState().applyWorkoutBatchEntry(review.preview), release]);
    if (result.status === 'saved') onSaved(review.preview, result.undo);
    else { setSaving(false); setError(result.message); }
  };
  const button = edit ? '更新预览' : review ? '填入 ' + count + ' 组，稍后逐组确认' : confirmKg ? '按公斤预览' : '预览组数';
  const muted = [typography.supporting, { color: colors.textSecondary }];
  const notice = stale ? '训练已变化，不能套用旧预览。请返回当前动作重新核对。' : error;
  return (
    <Modal visible onShow={() => setShown(true)} onRequestClose={back} presentationStyle="pageSheet">
      <KeyboardAvoidingView style={[styles.flex, { marginBottom: keyboard }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Screen modal scroll scrollRef={list} contentStyle={styles.body}
          scrollProps={{ scrollEventThrottle: 16, onScroll: (event) => { offset.current = event.nativeEvent.contentOffset.y; } }}
          header={<PageHeader title={title} onBack={back} style={styles.header} />}
          footer={<View style={[styles.footer, { borderTopColor: colors.divider }]}>
            {notice ? <Text accessibilityRole="alert" style={[typography.supporting, { color: colors.danger }]}>{notice}</Text>
              : confirmKg ? <Text accessibilityLiveRegion="polite" style={muted}>{confirmKg}</Text> : null}
            <View style={styles.controls}>
              <Pressable accessibilityRole="button" onPress={back} disabled={busy} style={styles.secondary}>
                <Text style={[styles.action, { color: colors.actionPrimary }]}>{edit ? '取消修改' : review ? '修改原文' : '改用手填'}</Text>
              </Pressable>
              <Pressable ref={primary} key={edit ? 'edit' : review ? 'review' : 'input'}
                accessibilityRole="button" accessibilityState={{ busy, disabled: busy || stale }}
                disabled={busy || stale} onPress={(event) => void submit(event)}
                style={({ pressed }) => [styles.primary, { backgroundColor: busy || stale ? colors.surfaceInset : colors.actionPrimary }, pressed && styles.pressed]}>
                <Text style={[styles.action, { color: busy || stale ? colors.textSecondary : colors.onActionPrimary }]}>{saving ? '正在保存' : button}</Text>
              </Pressable>
            </View>
          </View>}>
          <View ref={heading} tabIndex={-1} accessibilityRole="header">
            <Text style={[typography.section, { color: colors.textPrimary }]}>{exercise.chineseNameSnapshot}</Text>
            <Text style={muted}>已确认 {confirmed} 组{review ? ' · 待填 ' + count + ' 组' : ''}</Text>
          </View>
          {!review ? <>
            <TextInput ref={input} multiline autoCorrect={false} spellCheck={false} keyboardAppearance={scheme}
              accessibilityLabel="连续几组的重量和次数" value={raw} placeholder={example} placeholderTextColor={colors.textSecondary}
              onChangeText={(value) => { setError(''); setConfirmKg(''); setRaw(value); }}
              style={[styles.input, { backgroundColor: colors.surfaceRaised, borderColor: error ? colors.danger : colors.controlBorder, color: colors.textPrimary }]} />
            <Text style={muted}>1–{WORKOUT_BATCH_ENTRY_MAX_SETS} 组 · {raw.length}/{WORKOUT_BATCH_ENTRY_MAX_LENGTH} 字 · 仅本机识别</Text>
            <Text style={muted}>可用系统键盘听写。只说次数会把重量留为未知。</Text>
            <Text style={muted}>可说「60 公斤做了三组，每组 8 次」，也可写「60kg×8，57.5kg×7」。</Text>
          </> : edit && row ? <WorkoutBatchEdit row={row} edit={edit} onChange={(value) => { setError(''); setEdit(value); }} />
            : <>
              {trial && trial.assessment.status !== 'skipped' && <Text style={muted}>{trial.assessment.status === 'adopted'
                ? '本组已带入约定，填入后以手改的实做为准。' : '手填不会自动采用本组的约定。'}</Text>}
              {review.preview.rows.map((item, index) => (
                <WorkoutBatchRow key={item.setId} row={item} busy={busy || stale}
                  register={(node) => { if (node) rowButtons.current.set(index, node); else rowButtons.current.delete(index); }}
                  onEdit={() => {
                    restore.current = { index, offset: offset.current };
                    list.current?.scrollTo({ y: 0, animated: false });
                    setError('');
                    setEdit(startBatchEdit(item, index));
                  }}
                  onKeep={() => {
                    restore.current = { index, offset: offset.current };
                    const { weightKg, reps } = review.values[index]!;
                    replace(index, { weightKg, reps });
                  }} />
              ))}
            </>}
        </Screen>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { paddingHorizontal: spacing.lg, marginTop: spacing.sm, marginBottom: spacing.xs },
  body: { alignSelf: 'center', width: '100%', maxWidth: 640, padding: spacing.lg, gap: spacing.md },
  footer: { width: '100%', maxWidth: 640, alignSelf: 'center', paddingHorizontal: spacing.lg, paddingVertical: spacing.sm,
    gap: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  controls: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  input: { ...typography.body, minHeight: 94, maxHeight: 160, padding: spacing.md,
    borderWidth: 1, borderRadius: radii.control, textAlignVertical: 'top' },
  action: { ...typography.supporting, fontWeight: '600', textAlign: 'center' },
  secondary: { minHeight: touchTargets.minimum, justifyContent: 'center', maxWidth: '34%' },
  primary: { minHeight: touchTargets.android, flex: 1, padding: spacing.sm, borderRadius: radii.button, justifyContent: 'center', alignItems: 'center' },
  pressed: { opacity: 0.72 },
});
