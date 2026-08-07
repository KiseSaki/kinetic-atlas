import { Check, RotateCcw, X } from 'lucide-react-native';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Chip } from './Chip';
import { emptyFilters } from '@/services/filter-service';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import type { Difficulty, Environment, ExerciseFilters, ExerciseType, Laterality } from '@/types/exercise';
import { bodyPartLabels, difficultyLabels, environmentLabels, equipmentLabel, exerciseTypeLabels, lateralityLabels, targetLabel } from '@/utils/labels';

interface FilterModalProps {
  visible: boolean;
  filters: ExerciseFilters;
  onChange: (filters: ExerciseFilters) => void;
  onClose: () => void;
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
  { key: 'bodyParts', title: '身体部位', values: options.bodyParts, label: (value) => bodyPartLabels[value] ?? value },
  { key: 'targets', title: '目标肌肉', values: options.targets, label: targetLabel },
  { key: 'secondaryMuscles', title: '辅助肌肉', values: options.secondaryMuscles, label: targetLabel },
  { key: 'equipment', title: '器械', values: options.equipment, label: equipmentLabel },
  { key: 'difficulties', title: '难度', values: options.difficulties, label: (value) => difficultyLabels[value as Difficulty] },
  { key: 'exerciseTypes', title: '动作类型', values: options.exerciseTypes, label: (value) => exerciseTypeLabels[value as ExerciseType] },
  { key: 'lateralities', title: '侧别', values: options.lateralities, label: (value) => lateralityLabels[value as Laterality] },
  { key: 'movementPatterns', title: '动作模式', values: options.movementPatterns, label: (value) => value },
  { key: 'environments', title: '训练地点', values: options.environments, label: (value) => environmentLabels[value as Environment] },
];

export function FilterModal({ visible, filters, onChange, onClose }: FilterModalProps) {
  const toggle = (key: ArrayFilterKey, value: string) => {
    const current = filters[key] as string[];
    const next = current.includes(value) ? current.filter((item) => item !== value) : [...current, value];
    onChange({ ...filters, [key]: next });
  };

  return (
    <Modal animationType="slide" onRequestClose={onClose} presentationStyle="pageSheet" visible={visible}>
      <SafeAreaView style={styles.safe}>
        <View style={styles.header}>
          <View>
            <Text style={styles.eyebrow}>组合筛选</Text>
            <Text style={styles.title}>缩小动作范围</Text>
          </View>
          <Pressable accessibilityLabel="关闭筛选" accessibilityRole="button" onPress={onClose} style={styles.close}><X color={colors.text} size={22} /></Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <View style={styles.quickRow}>
            <Chip label="仅新手友好" onPress={() => onChange({ ...filters, beginnerOnly: !filters.beginnerOnly })} selected={filters.beginnerOnly} />
            <Chip label="仅徒手" onPress={() => onChange({ ...filters, bodyweightOnly: !filters.bodyweightOnly })} selected={filters.bodyweightOnly} />
          </View>
          {sections.map((section) => (
            <View key={section.key} style={styles.section}>
              <Text style={styles.sectionTitle}>{section.title}</Text>
              <View style={styles.chips}>
                {section.values.map((value) => (
                  <Chip key={value} label={section.label(value)} onPress={() => toggle(section.key, value)} selected={(filters[section.key] as string[]).includes(value)} />
                ))}
              </View>
            </View>
          ))}
        </ScrollView>
        <View style={styles.footer}>
          <Pressable accessibilityRole="button" onPress={() => onChange({ ...emptyFilters })} style={styles.clear}>
            <RotateCcw color={colors.textMuted} size={17} /><Text style={styles.clearText}>清空</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={onClose} style={styles.done}>
            <Check color={colors.ink} size={18} /><Text style={styles.doneText}>查看结果</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.ink },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.xl, paddingVertical: spacing.lg, borderBottomWidth: 1, borderBottomColor: colors.border },
  eyebrow: { ...typography.data, color: colors.signal, fontSize: 10 },
  title: { ...typography.title, color: colors.text, fontSize: 24, marginTop: 3 },
  close: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.surfaceRaised, alignItems: 'center', justifyContent: 'center' },
  content: { padding: spacing.xl, paddingBottom: 120 },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingBottom: spacing.lg, borderBottomWidth: 1, borderBottomColor: colors.border },
  section: { paddingVertical: spacing.lg, borderBottomWidth: 1, borderBottomColor: colors.border },
  sectionTitle: { ...typography.label, color: colors.text, fontSize: 15, marginBottom: spacing.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', gap: spacing.md, padding: spacing.lg, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border },
  clear: { height: 50, paddingHorizontal: spacing.lg, flexDirection: 'row', gap: spacing.sm, alignItems: 'center', justifyContent: 'center', borderRadius: radii.md, backgroundColor: colors.surfaceMuted },
  clearText: { ...typography.label, color: colors.textMuted, fontSize: 14 },
  done: { flex: 1, height: 50, flexDirection: 'row', gap: spacing.sm, alignItems: 'center', justifyContent: 'center', borderRadius: radii.md, backgroundColor: colors.signal },
  doneText: { ...typography.label, color: colors.ink, fontSize: 14 },
});
