import { Bookmark } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Modal, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import { PageHeader } from '@/components/PageHeader';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import { Screen } from '@/components/Screen';
import { useWorkoutKeyboardInset } from '@/components/training/use-workout-position';
import { conditionChanges, conditionSummary, trainingMinutes } from '@/components/training/workout-condition-display';
import type { ShortStrategy } from '@/services/training-time-service';
import {
  isTrainingShortPresetSelectionCurrent, resolveTrainingShortPreset, useTrainingShortPresetStore,
  type TrainingShortPreset, type TrainingShortPresetSelection,
} from '@/stores/training-short-preset-store';
import { isTrainingVenueCurrent, useTrainingVenueStore, type TrainingVenue } from '@/stores/training-venue-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { WorkoutConditions } from '@/types/training';
import { AdjustmentChoice } from './TrainingConditionFields';
import { trainingShortStrategyLabel } from './TrainingShortStrategyChoice';

interface PresetPanelProps {
  minutesText: string;
  strategy: ShortStrategy;
  conditions: WorkoutConditions;
  venue: TrainingVenue | null;
  lockedCount?: number;
  disabled?: boolean;
  onUse: (selection: TrainingShortPresetSelection) => string | void;
}

type Mode = { kind: 'list' }
  | { kind: 'edit'; expected?: TrainingShortPreset; name: string; source: 'fixed' | 'venue' }
  | { kind: 'delete'; preset: TrainingShortPreset }
  | { kind: 'review'; selection: TrainingShortPresetSelection };

const { radii, spacing, typography } = appearanceTokens;

export function TrainingShortPresetPanel({ minutesText, strategy, conditions, venue, lockedCount = 0, disabled = false, onUse }: PresetPanelProps) {
  const { theme: { colors, scheme } } = useAppearance();
  const { presets, status, saving, error, load, save, remove } = useTrainingShortPresetStore();
  const { venues, load: loadVenues } = useTrainingVenueStore();
  const [mode, setMode] = useState<Mode>();
  const [failure, setFailure] = useState<string>();
  const [success, setSuccess] = useState<string>();
  const keyboard = useWorkoutKeyboardInset();
  const trigger = useRef<View>(null);
  const name = useRef<TextInput>(null);
  const minutes = trainingMinutes(minutesText);
  const canSave = !disabled && !!minutes && status === 'ready' && !saving;
  const canLink = !!venue && isTrainingVenueCurrent(venue);
  const differences = venue ? conditionChanges(venue, conditions) : [];

  const refresh = () => {
    void load();
    void loadVenues();
  };
  const open = () => {
    setMode({ kind: 'list' });
    setFailure(undefined);
    setSuccess(undefined);
    refresh();
  };
  const showList = () => { setMode({ kind: 'list' }); setFailure(undefined); };
  const back = () => {
    if (saving) return;
    Keyboard.dismiss();
    if (mode?.kind !== 'list') showList();
    else {
      setMode(undefined);
      if (Platform.OS === 'web') requestAnimationFrame(() => trigger.current?.focus());
    }
  };
  const edit = (expected?: TrainingShortPreset) => {
    setFailure(undefined);
    setSuccess(undefined);
    setMode({ kind: 'edit', ...(expected ? { expected } : {}), name: expected?.name ?? '', source: canLink && !differences.length ? 'venue' : 'fixed' });
  };
  const persist = async () => {
    if (mode?.kind !== 'edit' || !canSave || !minutes) return;
    if (!mode.name.trim()) { setFailure('请填写短练预设名称。'); name.current?.focus(); return; }
    if (mode.source === 'venue' && (!venue || !canLink)) { setFailure('关联场地已变化，请重新选择。'); return; }
    const result = await save({ name: mode.name, minutes, strategy,
      source: mode.source === 'venue' && venue ? { kind: 'venue', venue } : { kind: 'fixed', conditions },
    }, mode.expected);
    if (result.status === 'blocked') setFailure(result.message);
    else {
      Keyboard.dismiss();
      showList();
      setSuccess(`已保存「${result.preset.name}」。`);
    }
  };
  const preview = (preset: TrainingShortPreset) => {
    setFailure(undefined);
    setSuccess(undefined);
    const result = resolveTrainingShortPreset(preset);
    if (result.status === 'blocked') setFailure(result.message);
    else setMode({ kind: 'review', selection: result.value });
  };
  const apply = () => {
    if (mode?.kind !== 'review' || disabled) return;
    if (!isTrainingShortPresetSelectionCurrent(mode.selection)) {
      setFailure('预设或关联场地已变化，请重新核对。');
      return;
    }
    const message = onUse(mode.selection);
    if (message) setFailure(message);
    else setMode(undefined);
  };
  const deletePreset = async () => {
    if (mode?.kind !== 'delete' || saving) return;
    const result = await remove(mode.preset);
    if (result.status === 'blocked') setFailure(result.message);
    else { showList(); setSuccess(`已删除「${mode.preset.name}」。`); }
  };

  const detail = [typography.supporting, { color: colors.textSecondary }];
  const title = mode?.kind === 'edit' ? (mode.expected ? '更新短练预设' : '保存短练预设')
    : mode?.kind === 'review' ? '核对短练预设' : mode?.kind === 'delete' ? '删除短练预设' : '短练预设';
  const reviewed = mode?.kind === 'review' ? mode.selection : undefined;
  const checked = reviewed && isTrainingShortPresetSelectionCurrent(reviewed);

  return (
    <>
      <PlanAction buttonRef={trigger} icon={Bookmark} disabled={disabled} onPress={open}>短练预设</PlanAction>
      {mode && <Modal visible onRequestClose={back} presentationStyle="pageSheet">
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
          <Screen modal scroll style={{ marginBottom: keyboard }} contentStyle={styles.content}
            scrollProps={{ keyboardShouldPersistTaps: 'handled' }}>
            <PageHeader title={title} onBack={back} style={styles.header} />
            {failure ? <PlanFeedback error message={failure} /> : success ? <PlanFeedback message={success} /> : null}
            {mode.kind === 'list' && <>
              <Text style={detail}>预设保存时间、取舍和训练条件，只在本机使用。场地档案管器械和设施，训练组合保存动作和组次。</Text>
              {status === 'loading' ? <Text style={detail}>正在读取预设…</Text> : null}
              {status === 'error' && <><PlanFeedback error message={error ?? '无法读取短练预设。'} />
                <PlanAction onPress={refresh}>重新读取预设</PlanAction></>}
              {status === 'ready' && <>
                <PlanAction tone="primary" onPress={() => edit()} disabled={!canSave}>保存本次条件为预设</PlanAction>
                {!minutes && <Text style={detail}>请先在本次短练填写 1–240 分钟。</Text>}
                {!presets.length && <Text style={detail}>还没有短练预设。</Text>}
                {presets.map((preset) => <View key={preset.id} style={[styles.card, { backgroundColor: colors.surfaceInset }]}>
                  <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{preset.name}</Text>
                  <Text style={detail}>{preset.minutes} 分钟 · {trainingShortStrategyLabel(preset.strategy)}</Text>
                  <Text style={detail}>{preset.source.kind === 'fixed' ? conditionSummary(preset.source.conditions)
                    : `跟随场地 · ${venues.find(({ id }) => preset.source.kind === 'venue' && id === preset.source.venueId)?.name ?? '待核对'}`}</Text>
                  <View style={styles.actions}>
                    <PlanAction onPress={() => preview(preset)} disabled={disabled || saving} accessibilityLabel={`核对 ${preset.name}`}>核对并使用</PlanAction>
                    <PlanAction onPress={() => edit(preset)} disabled={!canSave} accessibilityLabel={`用本次条件更新 ${preset.name}`}>用本次条件更新</PlanAction>
                    <PlanAction tone="danger" onPress={() => { setFailure(undefined); setMode({ kind: 'delete', preset }); }} disabled={saving}
                      accessibilityLabel={`删除 ${preset.name}`}>删除</PlanAction>
                  </View>
                </View>)}
              </>}
              {status === 'ready' && presets.length > 0 && <PlanAction onPress={refresh} disabled={saving}>重新读取预设</PlanAction>}
            </>}
            {mode.kind === 'edit' && <>
              <Text style={detail}>{minutes ?? '—'} 分钟 · {trainingShortStrategyLabel(strategy)}</Text>
              <TextInput ref={name} accessibilityLabel="短练预设名称" value={mode.name} editable={!saving} keyboardAppearance={scheme}
                onChangeText={(text) => { setFailure(undefined); setMode({ ...mode, name: text }); }} placeholder="如午休 15 分钟"
                placeholderTextColor={colors.textTertiary} style={[styles.input, { color: colors.textPrimary, borderColor: colors.controlBorder }]} />
              {canLink && <View accessibilityRole="radiogroup" accessibilityLabel="预设的场地条件" style={styles.actions}>
                <AdjustmentChoice role="radio" checked={mode.source === 'fixed'} onPress={() => { if (!saving) setMode({ ...mode, source: 'fixed' }); }}>固定本次条件</AdjustmentChoice>
                <AdjustmentChoice role="radio" checked={mode.source === 'venue'} onPress={() => { if (!saving) setMode({ ...mode, source: 'venue' }); }}>跟随场地档案</AdjustmentChoice>
              </View>}
              <Text style={detail}>{mode.source === 'venue' && venue ? `跟随「${venue.name}」当前的器械和设施 · ${conditionSummary(venue)}` : conditionSummary(conditions)}</Text>
              {mode.source === 'venue' && differences.length > 0 && <Text style={detail}>本次临时条件变化不会存进场地关联；若要保留，请选择固定本次条件。</Text>}
              {lockedCount > 0 && <Text style={detail}>已锁定的 {lockedCount} 项只用于本次所选单元。</Text>}
              <PlanAction tone="primary" disabled={!canSave} onPress={() => { void persist(); }}>
                {saving ? '正在保存…' : mode.expected ? '确认更新' : '确认保存'}
              </PlanAction>
            </>}
            {mode.kind === 'delete' && <>
              <Text style={detail}>删除本机「{mode.preset.name}」。</Text>
              <PlanAction tone="danger" disabled={saving} onPress={() => { void deletePreset(); }}>确认删除</PlanAction>
              <PlanAction disabled={saving} onPress={back}>取消</PlanAction>
            </>}
            {reviewed && <>
              <Text accessibilityRole="header" style={[typography.section, { color: colors.textPrimary }]}>{reviewed.preset.name}</Text>
              <Text style={detail}>{reviewed.minutes} 分钟 · {trainingShortStrategyLabel(reviewed.strategy)}</Text>
              {reviewed.venueChanged && <Text style={detail}>关联场地档案已有变化。下面是现在的器械和设施，时长仍按预设。</Text>}
              <Text style={detail}>{reviewed.venue ? `场地 · ${reviewed.venue.name} · ` : ''}{conditionSummary(reviewed.conditions)}</Text>
              {conditionChanges(conditions, reviewed.conditions).map((change) => <Text key={change} style={detail}>{change}</Text>)}
              {lockedCount > 0 && <Text style={detail}>当前单元的 {lockedCount} 个锁定照常参加重新核对。</Text>}
              <Text style={detail}>使用这些条件后，仍需查看本练的动作和组数，再确认是否开练。</Text>
              {checked ? <PlanAction tone="primary" onPress={apply} disabled={disabled}>使用这些条件</PlanAction>
                : <PlanAction onPress={() => preview(reviewed.preset)}>重新核对</PlanAction>}
            </>}
          </Screen>
        </KeyboardAvoidingView>
      </Modal>}
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', gap: spacing.md, padding: spacing.lg },
  header: { marginBottom: spacing.sm },
  input: { ...typography.body, borderWidth: 1, borderRadius: radii.control, padding: spacing.md },
  card: { borderRadius: radii.panel, padding: spacing.md, gap: spacing.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs },
});
