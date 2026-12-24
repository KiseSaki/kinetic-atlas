import { ArrowRightLeft, Plus } from 'lucide-react-native';
import { useMemo, useState, type ReactNode } from 'react';
import { FlatList, Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ExerciseImage } from '@/components/ExerciseImage';
import { Screen } from '@/components/Screen';
import { SearchField } from '@/components/SearchField';
import { StatePanel } from '@/components/StatePanel';
import { screenBottomPadding } from '@/components/screen-layout';
import { conditionSummary } from '@/components/training/workout-condition-display';
import { getExerciseSourceConflict } from '@/data';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { emptyFilters, filterExercises } from '@/services/filter-service';
import { findWorkoutExerciseCandidates, type WorkoutExercisePickerRequest } from '@/services/workout-exercise-eligibility';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { CatalogExercise } from '@/types/exercise';
import { equipmentLabel } from '@/utils/labels';

const { radii, spacing, touchTargets, typography } = appearanceTokens;

type WorkoutExercisePickerProps = WorkoutExercisePickerRequest & {
  visible: boolean;
  embedded?: boolean;
  manualEntry?: boolean;
  review?: ReactNode;
  onClose: () => void;
  onPick: (exerciseId: string, manual?: true) => string | undefined;
};

export function WorkoutExercisePicker(props: WorkoutExercisePickerProps) {
  if (!props.visible) return null;
  return <PickerContent key={props.kind === 'replace' ? props.originalExerciseId : 'add'} {...props} />;
}

function PickerContent(props: WorkoutExercisePickerProps) {
  const { theme: { colors } } = useAppearance();
  const catalog = useExerciseCatalog();
  const { profile, conditions, review, onClose, onPick } = props;
  const originalId = props.kind === 'replace' ? props.originalExerciseId : null;
  const original = originalId === null ? undefined : catalog.byId.get(originalId);
  const replacing = originalId !== null;
  const manual = !replacing && props.manualEntry === true;
  const title = replacing ? '仅本次替换' : '临时添加动作';
  const actionLabel = replacing ? '替换为' : props.embedded && !manual ? '选用' : '添加';
  const Icon = replacing || (props.embedded && !manual) ? ArrowRightLeft : Plus;
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string>();
  const searching = query.trim().length > 0;
  const { candidates, blockedMatch } = useMemo(() => manual
    ? { candidates: filterExercises(catalog.selectable, query, emptyFilters).map((exercise) => ({
      exercise, reason: getExerciseSourceConflict(exercise.id) ? '动作资料冲突待复核' : '',
    })), blockedMatch: undefined }
    : findWorkoutExerciseCandidates(
      { profile, ...(conditions ? { conditions } : {}), ...(originalId === null ? { kind: 'add' as const }
        : { kind: 'replace' as const, originalExerciseId: originalId }) }, query, catalog,
    ), [catalog, conditions, manual, originalId, profile, query]);

  const changeQuery = (value: string) => {
    setQuery(value);
    setError(undefined);
  };

  const pick = (exercise: CatalogExercise) => {
    const message = onPick(exercise.id, replacing && searching ? true : undefined);
    setError(message);
    if (message === undefined) Keyboard.dismiss();
  };

  const noMatchMessage = searching
    ? blockedMatch ? `「${blockedMatch.exercise.chineseName}」${blockedMatch.reason}` : '试试更短的动作、肌群或器械名称。'
    : replacing && original && 'source' in original
      ? '输入动作名称或主练肌群，手动查找替换动作。'
      : replacing && !original?.movementPatterns.some((pattern) => pattern !== '其他')
      ? '原动作没有可核对的动作模式。'
      : '在当前的器械、场地和动作限制下没有可选项。';

  const content = review ? (
    <ScrollView contentContainerStyle={styles.review} keyboardShouldPersistTaps="handled">
      {review}
    </ScrollView>
  ) : (
    <>
      <View style={styles.searchArea}>
        <Text style={[styles.context, { color: colors.textSecondary }]}>
          {conditions ? `${replacing && original ? '替换' + original.chineseName : '本次条件'} · ${conditionSummary(conditions)}`
            : replacing && original ? `为「${original.chineseName}」找替换动作。输入名称可手动查找，选前请留意资料提示。`
            : manual ? '从动作库选择当时做过的动作。' : '按当前可用器械、场地和回避偏好筛选。'}
        </Text>
        <SearchField value={query} onChangeText={changeQuery} />
        <Text accessibilityLiveRegion="polite" style={[styles.count, { color: colors.textSecondary }]}>{candidates.length} 个可选动作</Text>
        {error ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.context, { color: colors.danger }]}>{error}</Text> : null}
      </View>
      <FlatList
        automaticallyAdjustContentInsets={false}
        data={candidates}
        initialNumToRender={10}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        keyExtractor={({ exercise }) => exercise.id}
        contentContainerStyle={styles.list}
        ListEmptyComponent={<StatePanel title="没有找到可选动作" message={noMatchMessage}
          {...(searching ? { actionLabel: '清空搜索', onAction: () => changeQuery('') } : {})} />}
        renderItem={({ item: { exercise, reason } }) => {
          const metadata = [equipmentLabel(exercise.equipment), 'source' in exercise ? `自定义 · ${exercise.muscleName}` : '', reason].filter(Boolean);
          return <Pressable
            accessibilityRole="button"
            accessibilityLabel={[`${actionLabel}${exercise.chineseName}`, ...metadata].join('，')}
            onPress={() => pick(exercise)}
            style={({ pressed }) => [styles.row, { borderBottomColor: colors.divider }, pressed && { backgroundColor: colors.surfaceInset }]}
          >
            <ExerciseImage containerStyle={styles.thumbnail} exercise={exercise} contentFit="contain" fallbackIconSize={20} />
            <View style={styles.rowCopy}>
              <Text style={[styles.exerciseName, { color: colors.textPrimary }]}>{exercise.chineseName}</Text>
              <Text style={[styles.reason, { color: colors.textSecondary }]}>{metadata.join(' · ')}</Text>
            </View>
            <Icon size={18} color={colors.actionPrimary} accessible={false} />
          </Pressable>;
        }}
        windowSize={5}
      />
    </>
  );

  if (props.embedded) return <View style={styles.embedded}>{content}</View>;

  return (
    <Modal animationType="slide" onRequestClose={onClose} presentationStyle="pageSheet" visible>
      <Screen modal contentStyle={styles.content}>
        <View accessibilityViewIsModal role="dialog" accessibilityLabel={title} style={styles.dialog}>
          <View style={[styles.header, { borderBottomColor: colors.divider }]}>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>{title}</Text>
            <Pressable accessibilityLabel={review ? '返回搜索结果' : `取消${replacing ? '替换' : '添加'}`} accessibilityRole="button" onPress={onClose}
              style={({ pressed }) => [styles.cancel, { backgroundColor: colors.surfaceRaised }, pressed && styles.pressed]}>
              <Text style={[styles.cancelLabel, { color: colors.actionPrimary }]}>取消</Text>
            </Pressable>
          </View>
          {content}
        </View>
      </Screen>
    </Modal>
  );
}

const styles = StyleSheet.create({
  content: { alignItems: 'center' },
  embedded: { flex: 1, minHeight: 0 },
  dialog: { flex: 1, width: '100%', maxWidth: 560, minHeight: 0 },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { ...typography.section, flex: 1, minWidth: 0 },
  cancel: { minHeight: touchTargets.android, minWidth: touchTargets.android, borderRadius: radii.control,
    paddingHorizontal: spacing.md, paddingVertical: spacing.xs, alignItems: 'center', justifyContent: 'center' },
  cancelLabel: { ...typography.body, fontWeight: '600' },
  pressed: { opacity: 0.75 },
  searchArea: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.xs, gap: spacing.sm },
  context: typography.supporting,
  count: typography.label,
  review: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: screenBottomPadding() },
  list: { paddingHorizontal: spacing.lg, paddingBottom: screenBottomPadding() },
  row: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth },
  thumbnail: { width: 48, height: 48, borderRadius: radii.control },
  rowCopy: { flex: 1, minWidth: 0, gap: spacing.xs },
  exerciseName: { ...typography.body, fontWeight: '600' },
  reason: typography.supporting,
});
