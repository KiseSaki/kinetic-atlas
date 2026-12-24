import { ChevronDown, ChevronRight } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Chip } from '@/components/Chip';
import { exercises, muscleTaxonomy } from '@/data';
import { customExerciseNameKey, validateCustomExerciseInput, type CustomExerciseSaveResult } from '@/services/custom-exercise-service';
import { appearanceThemes } from '@/theme/appearance';
import { useScreenTheme } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { CustomExercise, CustomExerciseInput, ExerciseType, Laterality } from '@/types/exercise';
import { equipmentLabel, equipmentTaxonomy, exerciseTypeLabels, lateralityLabels } from '@/utils/labels';

const { radii, spacing, touchTargets, typography } = appearanceTokens;
const builtInNames = new Set(exercises.flatMap(({ name, chineseName }) => [name, chineseName]).map(customExerciseNameKey).filter(Boolean));
const builtInNameHint = '此名称与内置动作相同。保存的动作会单独显示为自定义动作。';
const muscleOptions = muscleTaxonomy.map(({ id, zh }) => ({ value: id, label: zh }));
const equipmentOptions = [...new Set([...Object.keys(equipmentTaxonomy), ...exercises.map(({ equipment }) => equipment)])]
  .map((value) => ({ value, label: equipmentLabel(value) }));
const typeOptions = (Object.keys(exerciseTypeLabels) as ExerciseType[]).map((value) => ({ value, label: exerciseTypeLabels[value] }));
const sideOptions = (Object.keys(lateralityLabels) as Laterality[]).map((value) => ({ value, label: lateralityLabels[value] }));

type Draft = Required<CustomExerciseInput>;
type Choice<T extends string> = { value: T; label: string };

interface CustomExerciseFormProps {
  initialValue?: CustomExercise;
  existingExercises: readonly CustomExercise[];
  onSubmit: (input: CustomExerciseInput) => CustomExerciseSaveResult | Promise<CustomExerciseSaveResult>;
  onCancel: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

function initialDraft(exercise?: CustomExercise): Draft {
  return {
    chineseName: exercise?.chineseName ?? '', englishName: exercise?.englishName ?? '',
    exerciseType: exercise?.exerciseType ?? 'compound', muscleId: exercise?.muscleId ?? '',
    equipment: exercise?.equipment ?? 'body weight', laterality: exercise?.laterality ?? 'bilateral', note: exercise?.note ?? '',
  };
}

function textForChoice<T extends string>(options: readonly Choice<T>[], value: T) {
  return options.find((option) => option.value === value)?.label ?? '请选择';
}

function ChoiceField<T extends string>({ label, options, value, onChange, message, expanded, onToggle, disabled }: {
  label: string;
  options: readonly Choice<T>[];
  value: T;
  onChange: (value: T) => void;
  message?: string | undefined;
  expanded?: boolean;
  onToggle?: () => void;
  disabled: boolean;
}) {
  const colors = useScreenTheme()?.colors ?? appearanceThemes.dark.colors;
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: colors.textPrimary }]}>{label}</Text>
      {onToggle && (
        <Pressable
          accessibilityRole="button" accessibilityLabel={`${label}，${textForChoice(options, value)}`} accessibilityState={{ expanded: Boolean(expanded), disabled }}
          disabled={disabled} onPress={onToggle}
          style={[styles.choiceTrigger, { borderColor: message ? colors.danger : colors.controlBorder, backgroundColor: colors.surfaceInset }]}
        >
          <Text style={[styles.choiceValue, { color: value ? colors.textPrimary : colors.textSecondary }]}>{textForChoice(options, value)}</Text>
          {expanded ? <ChevronDown size={18} color={colors.actionPrimary} /> : <ChevronRight size={18} color={colors.textSecondary} />}
        </Pressable>
      )}
      {(!onToggle || expanded) && (
        <View style={styles.choices}>
          {options.map((option) => (
            <Chip key={option.value} label={option.label} selected={value === option.value} disabled={disabled} onPress={() => onChange(option.value)} />
          ))}
        </View>
      )}
      {message && <FieldMessage message={message} />}
    </View>
  );
}

function FieldMessage({ message }: { message: string | undefined }) {
  const colors = useScreenTheme()?.colors ?? appearanceThemes.dark.colors;
  if (!message) return null;
  return <Text accessibilityLiveRegion="polite" style={[styles.supporting, { color: colors.danger }]}>{message}</Text>;
}

export function CustomExerciseForm({ initialValue, existingExercises, onSubmit, onCancel, onDirtyChange }: CustomExerciseFormProps) {
  const colors = useScreenTheme()?.colors ?? appearanceThemes.dark.colors;
  const [initial, setInitial] = useState(() => initialDraft(initialValue));
  const [draft, setDraft] = useState(initial);
  const [openChoice, setOpenChoice] = useState<'muscleId' | 'equipment' | null>(null);
  const [showIssues, setShowIssues] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const name = useRef<TextInput>(null);
  const dirty = (Object.keys(initial) as (keyof Draft)[]).some((field) => initial[field] !== draft[field]);
  const issue = showIssues ? validateCustomExerciseInput(draft, existingExercises, initialValue?.id) : null;
  const builtInChineseMatch = builtInNames.has(customExerciseNameKey(draft.chineseName));
  const builtInEnglishMatch = builtInNames.has(customExerciseNameKey(draft.englishName));

  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

  const change = <K extends keyof Draft>(field: K, value: Draft[K]) => {
    setDraft((previous) => ({ ...previous, [field]: value }));
    setSubmitError('');
  };

  const fieldMessage = (field: keyof Draft) => issue?.field === field ? issue.message : undefined;
  const inputColors = (field: keyof Draft) => ({
    color: colors.textPrimary,
    backgroundColor: colors.surfaceInset,
    borderColor: fieldMessage(field) ? colors.danger : colors.controlBorder,
  });

  const submit = async () => {
    if (saving.current) return;
    const invalid = validateCustomExerciseInput(draft, existingExercises, initialValue?.id);
    setShowIssues(true);
    if (invalid) {
      if (invalid.field === 'chineseName') name.current?.focus();
      if (invalid.field === 'muscleId' || invalid.field === 'equipment') setOpenChoice(invalid.field);
      return;
    }
    saving.current = true;
    setBusy(true);
    setSubmitError('');
    try {
      const result = await onSubmit(draft);
      if (result.status === 'blocked') setSubmitError(result.message);
      else setInitial(draft);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : '暂时无法保存动作，请重试。');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  return (
    <View style={styles.form}>
      <View style={styles.field}>
        <Text style={[styles.label, { color: colors.textPrimary }]}>中文名称</Text>
        <TextInput
          ref={name} accessibilityLabel="中文名称" editable={!busy} value={draft.chineseName} onChangeText={(text) => change('chineseName', text)}
          placeholder="输入动作名称" placeholderTextColor={colors.textTertiary} style={[styles.input, inputColors('chineseName')]}
        />
        <FieldMessage message={fieldMessage('chineseName')} />
        {builtInChineseMatch && <Text style={[styles.supporting, { color: colors.textSecondary }]}>{builtInNameHint}</Text>}
      </View>
      <View style={styles.field}>
        <Text style={[styles.label, { color: colors.textPrimary }]}>英文名称（可选）</Text>
        <TextInput
          accessibilityLabel="英文名称" editable={!busy} autoCorrect={false} value={draft.englishName} onChangeText={(text) => change('englishName', text)}
          placeholder="输入英文名称" placeholderTextColor={colors.textTertiary} style={[styles.input, inputColors('englishName')]}
        />
        <FieldMessage message={fieldMessage('englishName')} />
        {builtInEnglishMatch && !builtInChineseMatch && <Text style={[styles.supporting, { color: colors.textSecondary }]}>{builtInNameHint}</Text>}
      </View>
      <ChoiceField label="动作类型" options={typeOptions} value={draft.exerciseType} onChange={(value) => change('exerciseType', value)} message={fieldMessage('exerciseType')} disabled={busy} />
      <ChoiceField
        label="主肌群" options={muscleOptions} value={draft.muscleId} disabled={busy} message={fieldMessage('muscleId')}
        expanded={openChoice === 'muscleId'} onToggle={() => setOpenChoice(openChoice === 'muscleId' ? null : 'muscleId')}
        onChange={(value) => { change('muscleId', value); setOpenChoice(null); }}
      />
      <ChoiceField
        label="器械" options={equipmentOptions} value={draft.equipment} disabled={busy} message={fieldMessage('equipment')}
        expanded={openChoice === 'equipment'} onToggle={() => setOpenChoice(openChoice === 'equipment' ? null : 'equipment')}
        onChange={(value) => { change('equipment', value); setOpenChoice(null); }}
      />
      <ChoiceField label="侧别" options={sideOptions} value={draft.laterality} onChange={(value) => change('laterality', value)} message={fieldMessage('laterality')} disabled={busy} />
      <View style={styles.field}>
        <Text style={[styles.label, { color: colors.textPrimary }]}>私有备注（可选）</Text>
        <TextInput
          accessibilityLabel="私有备注" editable={!busy} multiline value={draft.note} onChangeText={(text) => change('note', text)}
          style={[styles.input, styles.note, inputColors('note')]}
        />
        <Text style={[styles.supporting, { color: colors.textSecondary }]}>仅保存在当前设备。</Text>
        <FieldMessage message={fieldMessage('note')} />
      </View>
      <FieldMessage message={submitError} />
      <View style={styles.buttons}>
        <Pressable
          accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={onCancel}
          style={[styles.button, { borderWidth: 1, borderColor: colors.controlBorder, backgroundColor: colors.surfaceRaised }]}
        >
          <Text style={[styles.label, { color: colors.textPrimary }]}>取消</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button" accessibilityState={{ busy, disabled: busy }} disabled={busy} onPress={() => void submit()}
          style={[styles.button, { backgroundColor: busy ? colors.surfaceInset : colors.actionPrimary }]}
        >
          <Text style={[styles.label, { color: busy ? colors.textSecondary : colors.onActionPrimary }]}>{busy ? '保存中…' : '保存动作'}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.xl },
  field: { gap: spacing.sm },
  label: { ...typography.body, fontWeight: '600' },
  supporting: { ...typography.supporting },
  choices: { flexDirection: 'row', alignItems: 'flex-start', flexWrap: 'wrap', gap: spacing.sm },
  choiceTrigger: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
    minHeight: touchTargets.android, borderWidth: 1, borderRadius: radii.control,
  },
  choiceValue: { ...typography.body, flex: 1, minWidth: 0 },
  input: {
    ...typography.body, minHeight: touchTargets.android, paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
    borderWidth: 1, borderRadius: radii.control,
  },
  note: { minHeight: 88, textAlignVertical: 'top' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  button: {
    flexGrow: 1, flexBasis: '40%', minHeight: touchTargets.android, alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radii.button,
  },
});
