import { ChevronDown, ChevronRight, X } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Chip } from './Chip';
import { Screen } from './Screen';
import { ActionButton } from '@/components/shared/ActionButton';
import { emptyFilters, libraryQuickFilters } from '@/services/filter-service';
import { useScreenTheme } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import type { Difficulty, Environment, ExerciseFilters, ExerciseType, Laterality } from '@/types/exercise';
import { bodyPartLabels, difficultyLabels, environmentLabels, equipmentLabel, exerciseTypeLabels, lateralityLabels, targetLabel } from '@/utils/labels';

const { layout, radii, spacing, touchTargets, typography } = appearanceTokens;

interface FilterModalProps {
  visible: boolean;
  filters: ExerciseFilters;
  onChange: (filters: ExerciseFilters) => void;
  onClose: () => void;
  onClear?: () => void;
  showQuickFilters?: boolean;
}

type ArrayFilterKey = 'bodyParts' | 'targets' | 'secondaryMuscles' | 'equipment' | 'difficulties' | 'exerciseTypes' | 'lateralities' | 'movementPatterns' | 'environments';

const options = {
  bodyParts: ['chest', 'back', 'shoulders', 'upper arms', 'lower arms', 'waist', 'upper legs', 'lower legs', 'cardio'],
  targets: ['pectorals', 'lats', 'upper back', 'delts', 'biceps', 'triceps', 'abs', 'glutes', 'quads', 'hamstrings', 'calves'],
  secondaryMuscles: ['pectorals', 'lats', 'upper back', 'delts', 'biceps', 'triceps', 'abs', 'glutes', 'quads', 'hamstrings', 'calves', 'forearms'],
  equipment: ['body weight', 'dumbbell', 'barbell', 'cable', 'leverage machine', 'band', 'kettlebell', 'smith machine'],
  difficulties: ['beginner', 'intermediate', 'advanced'] as Difficulty[],
  exerciseTypes: ['compound', 'isolation', 'cardio', 'mobility'] as ExerciseType[],
  lateralities: ['bilateral', 'unilateral', 'alternating'] as Laterality[],
  movementPatterns: ['水平推', '垂直推', '水平拉', '垂直拉', '蹲', '髋铰链', '核心', '旋转', '携重', '移动'],
  environments: ['home', 'gym', 'outdoor'] as Environment[],
};

const sections: { key: ArrayFilterKey; title: string; values: readonly string[]; label: (value: string) => string }[] = [
  { key: 'targets', title: '目标肌肉', values: options.targets, label: targetLabel },
  { key: 'equipment', title: '器械', values: options.equipment, label: equipmentLabel },
  { key: 'difficulties', title: '难度', values: options.difficulties, label: (value) => difficultyLabels[value as Difficulty] },
  { key: 'bodyParts', title: '身体部位', values: options.bodyParts, label: (value) => bodyPartLabels[value] ?? value },
  { key: 'secondaryMuscles', title: '辅助肌肉', values: options.secondaryMuscles, label: targetLabel },
  { key: 'exerciseTypes', title: '动作类型', values: options.exerciseTypes, label: (value) => exerciseTypeLabels[value as ExerciseType] },
  { key: 'lateralities', title: '侧别', values: options.lateralities, label: (value) => lateralityLabels[value as Laterality] },
  { key: 'movementPatterns', title: '动作模式', values: options.movementPatterns, label: (value) => value },
  { key: 'environments', title: '训练地点', values: options.environments, label: (value) => environmentLabels[value as Environment] },
];
const primaryKeys: readonly ArrayFilterKey[] = ['targets', 'equipment', 'difficulties'];
const primarySections = sections.filter(({ key }) => primaryKeys.includes(key));
const advancedSections = sections.filter(({ key }) => !primaryKeys.includes(key));

export function FilterModal({ visible, filters, onChange, onClose, onClear, showQuickFilters = false }: FilterModalProps) {
  const { colors } = useScreenTheme();
  const { width } = useWindowDimensions();
  const gutter = width <= layout.compactWidth ? spacing.lg : spacing.page;
  const [showAdvanced, setShowAdvanced] = useState(false);
  const advancedCount = advancedSections.reduce((count, { key }) => count + filters[key].length, 0);
  const divider = { borderBottomColor: colors.divider };
  const toggle = (key: ArrayFilterKey, value: string) => {
    const current = filters[key] as string[];
    const next = current.includes(value) ? current.filter((item) => item !== value) : [...current, value];
    onChange({ ...filters, [key]: next });
  };

  return (
    <Modal animationType="slide" onRequestClose={onClose} presentationStyle="pageSheet" visible={visible}>
      <Screen
        modal
        scroll
        layout="standard"
        header={(
          <View style={[styles.header, { paddingHorizontal: gutter }]}>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>筛选动作</Text>
            <Pressable accessibilityLabel="关闭筛选" accessibilityRole="button" onPress={onClose} style={styles.close}><X color={colors.textPrimary} size={22} accessible={false} /></Pressable>
          </View>
        )}
        footer={(
          <View style={[styles.footer, { paddingHorizontal: gutter, borderTopColor: colors.divider }]}>
            <ActionButton onPress={onClear ?? (() => onChange({ ...emptyFilters }))}>清空</ActionButton>
            <ActionButton style={styles.done} tone="primary" onPress={onClose}>查看结果</ActionButton>
          </View>
        )}
      >
        <View style={[styles.quickRow, divider]}>
          {showQuickFilters ? libraryQuickFilters.map(({ label, params }) => {
            const selected = 'equipment' in params ? filters.equipment.includes(params.equipment)
              : 'type' in params ? filters.exerciseTypes.includes(params.type) : filters.beginnerOnly;
            const apply = () => {
              if ('equipment' in params) toggle('equipment', params.equipment);
              else if ('type' in params) toggle('exerciseTypes', params.type);
              else onChange({ ...filters, beginnerOnly: !filters.beginnerOnly });
            };
            return <Chip key={label} label={label} onPress={apply} selected={selected} />;
          }) : <Chip label="仅新手友好" onPress={() => onChange({ ...filters, beginnerOnly: !filters.beginnerOnly })} selected={filters.beginnerOnly} />}
          <Chip label="仅徒手" onPress={() => onChange({ ...filters, bodyweightOnly: !filters.bodyweightOnly })} selected={filters.bodyweightOnly} />
        </View>
        {primarySections.map(renderSection)}
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: showAdvanced }} aria-expanded={showAdvanced}
          onPress={() => setShowAdvanced(!showAdvanced)} style={[styles.more, divider]}>
          <Text style={[styles.moreLabel, { color: colors.textPrimary }]}>更多条件</Text>
          {advancedCount > 0 && <Text style={[typography.supporting, { color: colors.textSecondary }]}>已选 {advancedCount} 项</Text>}
          {showAdvanced ? <ChevronDown color={colors.textSecondary} size={18} /> : <ChevronRight color={colors.textSecondary} size={18} />}
        </Pressable>
        {showAdvanced && advancedSections.map(renderSection)}
      </Screen>
    </Modal>
  );

  function renderSection(section: (typeof sections)[number]) {
    return (
      <View key={section.key} style={[styles.section, divider]}>
        <Text accessibilityRole="header" style={[typography.section, styles.sectionTitle, { color: colors.textPrimary }]}>{section.title}</Text>
        <View style={styles.chips}>
          {section.values.map((value) => (
            <Chip key={value} label={section.label(value)} onPress={() => toggle(section.key, value)} selected={(filters[section.key] as string[]).includes(value)} />
          ))}
        </View>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  header: { width: '100%', maxWidth: layout.contentWidth, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingTop: spacing.lg },
  title: { ...typography.title, fontWeight: '800', flex: 1, minWidth: 0 },
  close: { width: touchTargets.android, height: touchTargets.android, borderRadius: radii.control, alignItems: 'center', justifyContent: 'center' },
  sectionTitle: { marginBottom: spacing.sm },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingBottom: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth },
  section: { paddingVertical: spacing.lg, borderBottomWidth: StyleSheet.hairlineWidth },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  footer: { width: '100%', maxWidth: layout.contentWidth, alignSelf: 'center', flexDirection: 'row', gap: spacing.md, paddingVertical: spacing.md, borderTopWidth: StyleSheet.hairlineWidth },
  done: { flex: 1 },
  more: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  moreLabel: { ...typography.body, flex: 1, minWidth: 0 },
});
