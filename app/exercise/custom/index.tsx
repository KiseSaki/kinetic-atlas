import { useRouter } from 'expo-router';
import { Archive, ChevronDown, ChevronRight, Plus } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ExerciseLibraryRow } from '@/components/ExerciseLibraryRow';
import { useReducedMotionPreference } from '@/components/navigation/use-pill-motion';
import { ActionButton } from '@/components/shared/ActionButton';
import { PageHeader } from '@/components/PageHeader';
import { Screen } from '@/components/Screen';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { spacing, touchTargets, typography } = appearanceTokens;

export default function CustomExerciseLibraryScreen() {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const reduced = useReducedMotionPreference();
  const { all } = useExerciseCatalog();
  const custom = all.filter((exercise) => 'source' in exercise);
  const visible = custom.filter(({ archivedAt }) => !archivedAt);
  const archived = custom.filter(({ archivedAt }) => Boolean(archivedAt));
  const [showArchived, setShowArchived] = useState(false);

  return (
    <Screen scroll layout="standard" contentStyle={styles.content}>
      <PageHeader title="自定义动作" onBack={() => router.canGoBack() ? router.back() : router.replace('/library')} style={styles.header} />
      <ActionButton tone="primary" icon={Plus} onPress={() => router.push('/exercise/custom/edit')}>新增动作</ActionButton>
      {visible.length ? <View>
        {visible.map((exercise, index) => <ExerciseLibraryRow key={exercise.id} exercise={exercise}
          first={index === 0} last={index === visible.length - 1} reducedMotion={reduced} />)}
      </View> : <Text style={[typography.supporting, { color: colors.textSecondary }]}>暂无自定义动作</Text>}
      {archived.length > 0 && <View>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: showArchived }} aria-expanded={showArchived} onPress={() => setShowArchived(!showArchived)}
          style={[styles.archive, { borderColor: colors.divider }]}>
          <Archive color={colors.actionPrimary} size={18} />
          <Text style={[styles.archiveTitle, { color: colors.textPrimary }]}>已归档 · {archived.length}</Text>
          {showArchived ? <ChevronDown color={colors.textSecondary} size={18} /> : <ChevronRight color={colors.textSecondary} size={18} />}
        </Pressable>
        {showArchived && archived.map((exercise, index) => <ExerciseLibraryRow key={exercise.id} exercise={exercise}
          first={index === 0} last={index === archived.length - 1} reducedMotion={reduced} />)}
      </View>}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  header: { marginBottom: 0 },
  archive: { minHeight: touchTargets.android, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  archiveTitle: { ...typography.section, flex: 1, minWidth: 0 },
});
