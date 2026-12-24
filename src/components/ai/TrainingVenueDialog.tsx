import { ChevronRight } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View, type ScrollView } from 'react-native';
import { TrainingConditionFields } from '@/components/ai/TrainingConditionFields';
import { PageHeader } from '@/components/PageHeader';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import { Screen } from '@/components/Screen';
import { useWorkoutKeyboardInset } from '@/components/training/use-workout-position';
import { conditionChanges, conditionSummary, trainingMinutes } from '@/components/training/workout-condition-display';
import type { ExerciseFacility } from '@/services/exercise-facility-service';
import { isTrainingVenueCurrent, useTrainingVenueStore, type TrainingVenue, type TrainingVenueInput } from '@/stores/training-venue-store';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutConditions } from '@/types/training';

const { radii, spacing, typography, touchTargets } = appearanceTokens;
const privacy = '场地档案只保存在本机，不随备份或同步迁移。';

interface VenueSelection {
  venue: TrainingVenue | null;
  conditions: WorkoutConditions;
  minutes: string;
  changed: boolean;
  onSelect: (venue: TrainingVenue | null) => void;
}

type EditIssue = { field?: keyof TrainingVenueInput; message: string };

function VenueEditor({ original, priority, onFinish }: {
  original: TrainingVenue | null;
  priority: readonly ExerciseFacility[];
  onFinish: (saved?: TrainingVenue) => void;
}) {
  const { theme: { colors, scheme } } = useAppearance();
  const keyboardInset = useWorkoutKeyboardInset();
  const profile = useUserStore((state) => state.profile);
  const { save, saving } = useTrainingVenueStore();
  const [name, setName] = useState(original?.name ?? '');
  const [minutes, setMinutes] = useState(original?.minutes?.toString() ?? '');
  const [initial] = useState<WorkoutConditions>(() => original
    ? { location: original.location, equipment: original.equipment, facilities: original.facilities }
    : { location: profile.location, equipment: profile.availableEquipment, facilities: {} });
  const [conditions, setConditions] = useState(initial);
  const [issue, setIssue] = useState<EditIssue>();
  const [prompt, setPrompt] = useState<'discard' | 'overwrite'>();
  const nameInput = useRef<TextInput>(null);
  const minutesInput = useRef<TextInput>(null);
  const scroll = useRef<ScrollView>(null);
  const dirty = name !== (original?.name ?? '') || minutes !== (original?.minutes?.toString() ?? '') || conditionChanges(initial, conditions).length > 0;
  const back = () => {
    if (saving) return;
    if (prompt) setPrompt(undefined);
    else if (dirty) { Keyboard.dismiss(); setPrompt('discard'); }
    else onFinish();
  };

  const showIssue = (error: EditIssue) => {
    setPrompt(undefined);
    setIssue(error);
    requestAnimationFrame(() => {
      scroll.current?.scrollTo({ y: 0, animated: false });
      if (error.field === 'name') nameInput.current?.focus();
      if (error.field === 'minutes') minutesInput.current?.focus();
    });
  };
  const persist = async () => {
    if (saving) return;
    if (!name.trim()) return showIssue({ field: 'name', message: '请填写场地名称。' });
    const time = trainingMinutes(minutes);
    if (minutes.trim() && !time) return showIssue({ field: 'minutes', message: '请填写 1–240 的整数分钟，或留空。' });
    if (original && !prompt) { Keyboard.dismiss(); setPrompt('overwrite'); return; }
    const result = await save({ ...conditions, name, ...(time ? { minutes: time } : {}) }, original ?? undefined);
    if (result.status === 'blocked') showIssue(result);
    else onFinish(result.venue);
  };
  const inputStyle = (field: keyof TrainingVenueInput) => [styles.input, { color: colors.textPrimary, backgroundColor: colors.surfaceRaised,
    borderColor: issue?.field === field ? colors.danger : colors.controlBorder }];
  return (
    <Modal visible onRequestClose={back}>
      {prompt ? (
        <Screen modal scroll contentStyle={styles.content}>
          <PageHeader title={prompt === 'discard' ? '放弃未保存的修改？' : '覆盖场地档案？'} onBack={back} style={styles.heading} />
          <Text style={[typography.body, { color: colors.textPrimary }]}>
            {prompt === 'discard' ? '刚才输入的场地信息将不会保存。' : `将用当前设置覆盖「${original?.name}」。已开始的训练不变。`}
          </Text>
          <PlanAction disabled={saving} onPress={back}>{prompt === 'discard' ? '继续编辑' : '取消'}</PlanAction>
          {prompt === 'discard' ? <PlanAction tone="danger" onPress={() => onFinish()}>放弃修改</PlanAction>
            : <PlanAction tone="primary" disabled={saving} onPress={persist}>{saving ? '正在保存…' : '确认覆盖'}</PlanAction>}
        </Screen>
      ) : (
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Screen modal scroll scrollRef={scroll} style={{ marginBottom: keyboardInset }} contentStyle={styles.content}
            footer={<View style={[styles.footer, { borderColor: colors.divider }]}>
              <PlanAction tone="primary" disabled={saving} onPress={persist}>{saving ? '正在保存…' : '保存场地'}</PlanAction>
            </View>}>
            <PageHeader title={original ? '编辑场地' : '新建场地'} onBack={back} style={styles.heading} />
            {issue && issue.field !== 'name' && issue.field !== 'minutes' ? <PlanFeedback error message={issue.message} /> : null}
            <View style={styles.field}>
              <Text style={[typography.body, { color: colors.textPrimary }]}>场地名称</Text>
              <TextInput ref={nameInput} accessibilityLabel="场地名称" value={name} keyboardAppearance={scheme} editable={!saving}
                onChangeText={(value) => { setName(value); setIssue(undefined); }} onSubmitEditing={() => minutesInput.current?.focus()}
                placeholder="如公司健身房" placeholderTextColor={colors.textTertiary} returnKeyType="next" style={inputStyle('name')} />
              {issue?.field === 'name' ? <PlanFeedback error message={issue.message} /> : null}
            </View>
            <View style={styles.field}>
              <Text style={[typography.body, { color: colors.textPrimary }]}>常用时间（分钟，可选）</Text>
              <TextInput ref={minutesInput} accessibilityLabel="常用时间（分钟，可选）" value={minutes} keyboardAppearance={scheme} editable={!saving}
                onChangeText={(value) => { setMinutes(value); setIssue(undefined); }} inputMode="numeric" returnKeyType="done"
                placeholder="留空沿用训练偏好" placeholderTextColor={colors.textTertiary} style={inputStyle('minutes')} />
              {issue?.field === 'minutes' ? <PlanFeedback error message={issue.message} /> : null}
            </View>
            <View pointerEvents={saving ? 'none' : 'auto'} style={styles.fields}>
              <TrainingConditionFields value={conditions} onChange={(next) => { setConditions(next); setIssue(undefined); }} priority={priority}
                equipmentError={issue?.field === 'equipment' ? issue.message : undefined} />
            </View>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>{privacy}</Text>
            <PlanAction disabled={saving} onPress={back}>取消</PlanAction>
          </Screen>
        </KeyboardAvoidingView>
      )}
    </Modal>
  );
}

export function TrainingVenueDialog({ selection, priority = [], onClose }: {
  selection?: VenueSelection;
  priority?: readonly ExerciseFacility[];
  onClose: () => void;
}) {
  const { theme: { colors } } = useAppearance();
  const { venues, status, error, saving, load, remove } = useTrainingVenueStore();
  const profile = useUserStore((state) => state.profile);
  const [manage, setManage] = useState(!selection);
  const [editing, setEditing] = useState<TrainingVenue | null>();
  const [deleting, setDeleting] = useState<TrainingVenue>();
  const [switching, setSwitching] = useState<{ target: TrainingVenue | null; changes: string[] }>();
  const [failure, setFailure] = useState<string>();
  const [saved, setSaved] = useState<TrainingVenue>();
  const selectedStale = !!selection?.venue && !isTrainingVenueCurrent(selection.venue);
  const selectedRef = useRef<View>(null);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!saved || manage || editing !== undefined) return;
    const frame = requestAnimationFrame(() => selectedRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [saved, manage, editing]);

  const back = () => {
    if (saving) return;
    setFailure(undefined);
    if (deleting) setDeleting(undefined);
    else if (switching) setSwitching(undefined);
    else if (manage && selection) setManage(false);
    else onClose();
  };
  const choose = (target: TrainingVenue | null) => {
    if (!selection) return;
    if (target && !isTrainingVenueCurrent(target)) {
      setSwitching(undefined);
      setFailure('场地已修改或删除，请重新选择。');
      return;
    }
    if (!switching && selection.changed) {
      const changes = conditionChanges(selection.conditions, target ?? { location: profile.location, equipment: profile.availableEquipment, facilities: {} });
      const time = (target?.minutes ?? profile.preferredSessionDurationMin)?.toString() ?? '';
      if (selection.minutes !== time) changes.unshift(`时间 ${selection.minutes || '未填'} → ${time ? time + ' 分钟' : '未填'}`);
      if (changes.length) { setSwitching({ target, changes }); return; }
    }
    selection.onSelect(target);
  };
  const deleteVenue = async (target: TrainingVenue) => {
    const result = await remove(target);
    if (result.status === 'blocked') setFailure(result.message);
    else { setDeleting(undefined); setFailure(undefined); setSaved(undefined); }
  };
  if (editing !== undefined) return <VenueEditor original={editing} priority={priority} onFinish={(item) => {
    setEditing(undefined);
    setSaved(item);
    if (item && selection) setManage(false);
  }} />;

  const title = deleting ? '删除场地？' : switching ? '切换场地？' : manage ? '管理场地' : '选择场地';
  const venueRow = (item: TrainingVenue | null) => {
    const name = item?.name ?? '沿用训练偏好';
    const time = item?.minutes ?? profile.preferredSessionDurationMin;
    const selected = !manage && selection?.venue === item;
    return (
      <View key={item?.id ?? 'preferences'} style={[styles.row, { borderColor: selected ? colors.actionPrimary : colors.controlBorder, backgroundColor: colors.surfaceRaised }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={manage ? `编辑场地，${name}` : name} accessibilityState={{ selected }}
          ref={item && saved === item ? selectedRef : undefined} style={styles.rowBody} onPress={() => manage ? setEditing(item) : choose(item)}>
          <View style={styles.flex}>
            <Text style={[typography.body, { color: selected ? colors.actionPrimary : colors.textPrimary }]}>{name}</Text>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>
              {conditionSummary(item ?? { location: profile.location, equipment: profile.availableEquipment, facilities: {} })}{time ? ` · ${time} 分钟` : ''}
            </Text>
          </View>
          {manage ? <Text style={[typography.supporting, { color: colors.actionPrimary }]}>编辑</Text> : <ChevronRight color={colors.actionPrimary} size={18} />}
        </Pressable>
        {manage && item ? <Pressable accessibilityRole="button" accessibilityLabel={`删除场地，${name}`} style={styles.delete} onPress={() => setDeleting(item)}>
          <Text style={[typography.supporting, { color: colors.danger }]}>删除</Text>
        </Pressable> : null}
      </View>
    );
  };

  return (
    <Modal visible onRequestClose={back}>
      <Screen key={title} modal scroll contentStyle={styles.content}>
        <PageHeader title={title} onBack={back} style={styles.heading} />
        {failure ? <PlanFeedback error message={failure} /> : null}
        {deleting ? <>
          <Text style={[typography.body, { color: colors.textPrimary }]}>将从本机删除「{deleting.name}」。已开始的训练不变。</Text>
          <PlanAction disabled={saving} onPress={back}>取消</PlanAction>
          <PlanAction disabled={saving} tone="danger" onPress={() => deleteVenue(deleting)}>{saving ? '正在删除…' : '确认删除'}</PlanAction>
        </> : switching ? <>
          <Text style={[typography.body, { color: colors.textPrimary }]}>选择「{switching.target?.name ?? '沿用训练偏好'}」将覆盖以下本次修改。动作锁定保留。</Text>
          {switching.changes.map((change) => <Text key={change} style={[typography.supporting, { color: colors.textSecondary }]}>{change}</Text>)}
          <PlanAction onPress={back}>取消</PlanAction>
          <PlanAction tone="primary" onPress={() => choose(switching.target)}>确认切换</PlanAction>
        </> : <>
          {!manage && selectedStale ? <PlanFeedback error message="原场地已修改或删除，请重新选择。" /> : null}
          {saved ? <PlanFeedback message={manage ? '场地已保存。' : '场地已保存，选择后才用于本次。'} /> : null}
          {!manage ? venueRow(null) : null}
          {status === 'ready' ? <>
            {manage ? <PlanAction tone="primary" onPress={() => setEditing(null)}>新建场地</PlanAction> : null}
            {venues.map(venueRow)}
            {!manage ? <PlanAction onPress={() => setManage(true)}>管理场地</PlanAction> : null}
          </> : status === 'error' ? <>
            <PlanFeedback error message={error ?? '场地档案暂时不可用。'} />
            <PlanAction onPress={() => void load()}>重新读取</PlanAction>
            {selection ? <PlanAction onPress={onClose}>返回手动设置</PlanAction> : null}
          </> : <Text style={[typography.supporting, { color: colors.textSecondary }]}>正在读取场地…</Text>}
          <Text style={[typography.supporting, { color: colors.textSecondary }]}>{privacy}场地名称不会发送给模型。</Text>
          <PlanAction onPress={back}>{manage && selection ? '返回选择' : manage ? '完成' : '取消'}</PlanAction>
        </>}
      </Screen>
    </Modal>
  );
}

const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', paddingTop: spacing.sm, paddingHorizontal: spacing.lg, gap: spacing.md },
  footer: { width: '100%', maxWidth: 640, alignSelf: 'center', borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: spacing.sm, paddingHorizontal: spacing.lg },
  heading: { marginBottom: 0 },
  flex: { flex: 1, minWidth: 0 },
  field: { gap: spacing.xs },
  fields: { gap: spacing.lg },
  input: { ...typography.body, minHeight: touchTargets.android, borderWidth: 1, borderRadius: radii.control, paddingHorizontal: spacing.md },
  row: { borderWidth: 1, borderRadius: radii.control },
  rowBody: { flexDirection: 'row', alignItems: 'center', padding: spacing.md, minHeight: touchTargets.android, gap: spacing.sm },
  delete: { minHeight: touchTargets.minimum, justifyContent: 'center', alignSelf: 'flex-end', paddingHorizontal: spacing.md },
});
