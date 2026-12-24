import { useIsFocused } from 'expo-router';
import { useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { PageHeader } from '@/components/PageHeader';
import { PlanAction, PlanFeedback } from '@/components/plans/PlanPage';
import { Screen } from '@/components/Screen';
import { conditionChanges, facilityKeys, facilityLabels, facilityState, locationLabels } from '@/components/training/workout-condition-display';
import { PreWorkoutTargetReference } from '@/components/training/WorkoutTargetReference';
import { exercises } from '@/data';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { exerciseFacilityLabels, type ExerciseFacility } from '@/services/exercise-facility-service';
import { useUserStore } from '@/stores/user-store';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { PlanSession, TrainingPlan, WorkoutConditions } from '@/types/training';
import { equipmentLabel } from '@/utils/labels';

const { radii, spacing, typography, touchTargets } = appearanceTokens;
const primaryEquipment = ['body weight', 'dumbbell', 'barbell', 'cable', 'leverage machine', 'band', 'kettlebell'];
const allEquipment = [...new Set(exercises.map((item) => item.equipment))];
const locations = Object.keys(locationLabels) as WorkoutConditions['location'][];
const statuses = Object.keys(facilityLabels) as (keyof typeof facilityLabels)[];
const toggle = (items: readonly string[], id: string) => items.includes(id) ? items.filter((item) => item !== id) : [...items, id];

export function AdjustmentChoice({ children, checked, onPress, role = 'checkbox', accessibilityLabel, compact }: {
  children: string;
  checked: boolean;
  onPress: () => void;
  role?: 'checkbox' | 'radio';
  accessibilityLabel?: string;
  compact?: boolean;
}) {
  const { theme: { colors } } = useAppearance();
  const [focused, setFocused] = useState(false);
  // 网页端 Pressable 已处理回车，额外支持单选与复选项的空格操作。
  const keys = Platform.OS === 'web' ? {
    onKeyDown: (event: { key: string; repeat: boolean; preventDefault: () => void }) => {
      if (event.key !== ' ' && event.key !== 'Spacebar') return;
      event.preventDefault();
      if (!event.repeat) onPress();
    },
  } : {};
  return (
    <Pressable {...keys} accessibilityRole={role} accessibilityLabel={accessibilityLabel} tabIndex={0}
      accessibilityState={{ checked }} aria-checked={checked} onPress={onPress} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      style={[styles.choice, compact && styles.compact, { borderColor: focused ? colors.focusRing : checked ? colors.actionPrimary : colors.controlBorder,
        backgroundColor: checked ? colors.actionPrimary : colors.surfaceRaised }]}>
      <Text style={[typography.supporting, styles.center, { color: checked ? colors.onActionPrimary : colors.textPrimary }]}>{children}</Text>
    </Pressable>
  );
}

export function TrainingConditionFields({ value, onChange, priority = [], equipmentError }: {
  value: WorkoutConditions;
  onChange: (value: WorkoutConditions) => void;
  priority?: readonly ExerciseFacility[];
  equipmentError?: string | undefined;
}) {
  const { theme: { colors } } = useAppearance();
  const custom = useUserStore((state) => state.customExercises);
  const excluded = useUserStore((state) => state.profile.excludedEquipment);
  const [moreEquipment, setMoreEquipment] = useState(false);
  const [moreFacilities, setMoreFacilities] = useState(false);
  const [common] = useState(() => [...new Set([...primaryEquipment, ...value.equipment])]);
  const [first] = useState(() => new Set<ExerciseFacility>([...priority, 'bench', 'rack', 'pull-up-bar',
    ...value.facilities.available ?? [], ...value.facilities.unavailable ?? []]));
  const equipment = moreEquipment ? [...new Set([...common, ...allEquipment, ...custom.filter((item) => !item.archivedAt).map((item) => item.equipment)])] : common;
  const facilities = [...first, ...facilityKeys.filter((key) => !first.has(key) && (moreFacilities || facilityState(value, key) !== 'unknown'))];
  const updateFacility = (key: ExerciseFacility, state: keyof typeof facilityLabels) => {
    const available = value.facilities.available?.filter((item) => item !== key) ?? [];
    const unavailable = value.facilities.unavailable?.filter((item) => item !== key) ?? [];
    if (state === 'available') available.push(key);
    if (state === 'unavailable') unavailable.push(key);
    onChange({ ...value, facilities: { available, unavailable } });
  };
  return (
    <>
      <View style={styles.section}>
        <Text style={[typography.section, { color: colors.textPrimary }]}>场地类型</Text>
        <View style={styles.choices}>
          {locations.map((type) => <AdjustmentChoice compact role="radio" key={type} checked={value.location === type}
            onPress={() => onChange({ ...value, location: type })}>{locationLabels[type]}</AdjustmentChoice>)}
        </View>
      </View>
      <View style={styles.section}>
        <Text style={[typography.section, { color: colors.textPrimary }]}>可用器械</Text>
        {equipmentError ? <PlanFeedback error message={equipmentError} /> : null}
        {excluded.length ? <Text style={[typography.supporting, { color: colors.textSecondary }]}>
          仍按训练偏好回避{excluded.map(equipmentLabel).join('、')}。
        </Text> : null}
        <View style={styles.choices}>
          {equipment.map((item) => <AdjustmentChoice key={item} checked={value.equipment.includes(item)}
            onPress={() => onChange({ ...value, equipment: toggle(value.equipment, item) })}>{equipmentLabel(item)}</AdjustmentChoice>)}
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: moreEquipment }} style={styles.more}
            onPress={() => setMoreEquipment(!moreEquipment)}>
            <Text style={[typography.supporting, { color: colors.actionPrimary }]}>{moreEquipment ? '收起器械' : '更多器械'}</Text>
          </Pressable>
        </View>
      </View>
      <View style={styles.section}>
        <Text style={[typography.section, { color: colors.textPrimary }]}>附属设施</Text>
        <Text style={[typography.supporting, { color: colors.textSecondary }]}>选「没有」会排除依赖该设施的动作。未确认时会在预览里提醒。</Text>
        {facilities.map((key) => (
          <View key={key} style={styles.section}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>{exerciseFacilityLabels[key]}</Text>
            <View style={styles.choices}>
              {statuses.map((state) => <AdjustmentChoice compact key={state} role="radio" checked={facilityState(value, key) === state}
                accessibilityLabel={`${exerciseFacilityLabels[key]}，${facilityLabels[state]}`} onPress={() => updateFacility(key, state)}>
                {facilityLabels[state]}
              </AdjustmentChoice>)}
            </View>
          </View>
        ))}
        {first.size < facilityKeys.length ? <Pressable accessibilityRole="button" style={styles.more}
          accessibilityState={{ expanded: moreFacilities }} onPress={() => setMoreFacilities(!moreFacilities)}>
          <Text style={[typography.supporting, { color: colors.actionPrimary }]}>{moreFacilities ? '收起设施' : '更多设施'}</Text>
        </Pressable> : null}
      </View>
    </>
  );
}

export function TrainingConditionsEditor({ initial, baseline, priority, plan, session, now, lockedRowIds, onClose, onSave }: {
  initial: WorkoutConditions;
  baseline: WorkoutConditions;
  priority: readonly ExerciseFacility[];
  session: PlanSession | undefined;
  plan: TrainingPlan | undefined;
  now: string;
  lockedRowIds: string[];
  onClose: () => void;
  onSave: (conditions: WorkoutConditions, locked: string[]) => void;
}) {
  const { theme: { colors } } = useAppearance();
  const catalog = useExerciseCatalog();
  const focused = useIsFocused();
  const [value, setValue] = useState(initial);
  const [locked, setLocked] = useState(lockedRowIds);
  const changes = conditionChanges(baseline, value, true);
  const title = session ? '器械与锁定' : '可用器械';
  return (
    <Modal visible={focused} onRequestClose={onClose}>
      <Screen modal scroll contentStyle={styles.content}
        footer={<View style={[styles.footer, { borderColor: colors.divider }]}>
          <View style={styles.flex}><PlanAction onPress={onClose}>取消</PlanAction></View>
          <View style={styles.flex}><PlanAction tone="primary" onPress={() => onSave(value, locked)}>完成</PlanAction></View>
        </View>}>
        <PageHeader title={title} onBack={onClose} style={styles.heading} />
        <Text accessibilityLiveRegion="polite" style={[typography.supporting, { color: colors.textSecondary }]}>
          {changes.length ? changes.join(' · ') : '只影响这份方案，不修改场地或训练偏好。'}
        </Text>
        <TrainingConditionFields value={value} onChange={setValue} priority={priority} />
        {session?.exercises.length ? <>
          <View style={styles.section}>
            <Text style={[typography.section, { color: colors.textPrimary }]}>锁定动作</Text>
            <Text style={[typography.supporting, { color: colors.textSecondary }]}>锁定的动作和原组数会一起保留。</Text>
            <View style={styles.choices}>
              {session.exercises.map((row, index) => (
                <AdjustmentChoice key={row.id} checked={locked.includes(row.id)} onPress={() => setLocked(toggle(locked, row.id))}>
                  {`第 ${index + 1} 项 · ${catalog.byId.get(row.exerciseId)?.chineseName ?? '动作资料缺失'}`}
                </AdjustmentChoice>
              ))}
            </View>
          </View>
          {plan && <PreWorkoutTargetReference key={session.id} plan={plan} session={session} now={now} rulesOnly />}
        </> : null}
      </Screen>
    </Modal>
  );
}

const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', paddingTop: spacing.sm, paddingHorizontal: spacing.lg, gap: spacing.lg },
  footer: { width: '100%', maxWidth: 640, alignSelf: 'center', gap: spacing.sm, flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: spacing.sm, paddingHorizontal: spacing.lg },
  heading: { marginBottom: 0 },
  flex: { flex: 1 },
  section: { gap: spacing.sm },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  choice: { maxWidth: '100%', minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, paddingVertical: spacing.xs,
    borderWidth: 1, borderRadius: radii.control, justifyContent: 'center' },
  center: { textAlign: 'center' },
  compact: { flex: 1, minWidth: touchTargets.minimum, paddingHorizontal: spacing.xs },
  more: { minHeight: touchTargets.minimum, justifyContent: 'center', paddingHorizontal: spacing.sm },
});
